/* eslint-disable @typescript-eslint/no-explicit-any */
// idb-chat-history.store.ts — IndexedDB-backed ChatHistoryStore.
//
// ============================================================================
// CHANGELOG / SCHEMA
// ============================================================================
// DB name:    "boson-chat-history"
// Version:    2
// Object store: "messages"
//   keyPath:    "_pk" (string)
//     Format: `${userId}::${serverId}::${channel}::${paddedTs}::${id}`
//     The padded timestamp (16-digit, zero-prefixed) sorts lexicographically
//     in the same order as numerically, so an index range over
//     `[userId, serverId, channel]` returns rows in chronological order
//     without an extra sort step.
//   indexes:
//     "byScope" on ['userId', 'serverId', 'channel'] — used by load() to
//     range-scan a single channel's messages.
//
// v1 -> v2: drop Ergo's HistServ stand-ins for history events ("X joined
//   the channel", "X quit (…)", …) stored in channel conversations, from
//   before the engine asked for event-playback. See chat/histserv.ts.
//
// Future migrations: bump the version, add an onupgradeneeded branch that
// runs in version order (v1 -> v2, v2 -> v3, …). Never assume the user is
// upgrading from the latest predecessor — IDB may call the upgrade handler
// at any prior version.
// ============================================================================

import type { ChatHistoryStore, ChatMessage, HistoryScope } from './chat-history.types';
import { HISTORY_CAP } from './chat-history.types';
import { isHistServReplay } from '../chat/histserv';

const DB_NAME = 'boson-chat-history';
const DB_VERSION = 2;
const STORE = 'messages';

export interface StoredRow extends ChatMessage {
  _pk: string;
  userId: string;
  serverId: string;
  channel: string;
}

// Appends are written in batches: one readwrite transaction (and one count
// per conversation) for everything appended within APPEND_BATCH_MS, instead
// of a transaction + index count per line, which kept the main thread busy
// on a busy channel. Order is kept (rows are put in the order appended), as
// is the cap (each conversation touched is trimmed to its newest HISTORY_CAP
// rows once the batch is in). load / clear / wipeAllForUser write out what's
// pending first, so they see (or remove) it as before; so do pagehide,
// beforeunload and the page being hidden, so closing the page drops nothing.
export const APPEND_BATCH_MS = 100;

interface PendingAppend {
  row: StoredRow;
  resolve: () => void;
  reject: (e: unknown) => void;
}

export class IDBChatHistoryStore implements ChatHistoryStore {
  // Lazy-open the DB on first method call so constructing the store is cheap
  // and doesn't block the renderer on app startup.
  private dbPromise: Promise<IDBDatabase> | null = null;
  private pending: PendingAppend[] = [];
  private batchTimer: ReturnType<typeof setTimeout> | null = null;
  private lifecycleHooked = false;
  // The batches being written, one after another (settles, never rejects).
  private writing: Promise<void> = Promise.resolve();

  // idb: the IndexedDB to use (tests pass a fake one); the global by default.
  constructor(private readonly idb?: IDBFactory) {}

  private getDB(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = openDB(this.idb);
    }
    return this.dbPromise;
  }

  async load(scope: HistoryScope): Promise<ChatMessage[]> {
    await this.flush().catch(() => {});
    const db = await this.getDB();
    return new Promise<ChatMessage[]>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const store = tx.objectStore(STORE);
      const index = store.index('byScope');
      const range = IDBKeyRange.only([scope.userId, scope.serverId, scope.channel]);
      // One request for the whole conversation (append keeps it to the cap),
      // not a callback per row. The index orders equal keys by primary key,
      // which encodes the timestamp, so rows come back oldest first.
      const req = index.getAll(range);
      req.onsuccess = () => {
        const rows = req.result as StoredRow[];
        // If somehow we exceeded the cap (shouldn't happen — append enforces
        // it), keep the newest.
        const kept = rows.length > HISTORY_CAP ? rows.slice(rows.length - HISTORY_CAP) : rows;
        resolve(kept.map(rowToMessage));
      };
      req.onerror = () => reject(req.error);
      tx.onerror = () => reject(tx.error);
    });
  }

  append(scope: HistoryScope, msg: ChatMessage): Promise<void> {
    const row: StoredRow = {
      _pk: makePk(scope, msg),
      userId: scope.userId,
      serverId: scope.serverId,
      channel: scope.channel,
      ...msg,
    };
    return new Promise<void>((resolve, reject) => {
      this.pending.push({ row, resolve, reject });
      this.hookLifecycle();
      if (this.batchTimer === null) {
        this.batchTimer = setTimeout(() => { void this.flush().catch(() => {}); }, APPEND_BATCH_MS);
      }
    });
  }

  /**
   * Write out the appends waiting for their batch now. Resolves once every
   * append made so far is committed (each append's own promise settles with
   * its batch).
   */
  flush(): Promise<void> {
    if (this.batchTimer !== null) clearTimeout(this.batchTimer);
    this.batchTimer = null;
    const batch = this.pending;
    if (batch.length === 0) return this.writing;
    this.pending = [];
    const done = this.writing.then(() => this.writeBatch(batch.map((p) => p.row))).then(
      () => { for (const p of batch) p.resolve(); },
      (e: unknown) => { for (const p of batch) p.reject(e); throw e; },
    );
    this.writing = done.catch(() => {});
    return done;
  }

  private async writeBatch(rows: StoredRow[]): Promise<void> {
    const db = await this.getDB();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const index = store.index('byScope');
      const scopes = new Map<string, [string, string, string]>();
      for (const row of rows) {
        store.put(row);
        scopes.set(`${row.userId}::${row.serverId}::${row.channel}`, [row.userId, row.serverId, row.channel]);
      }
      // Requests in a transaction run in order, so the counts see the puts.
      // Each conversation touched keeps its newest HISTORY_CAP rows: the
      // oldest primary keys (which encode the timestamp) go.
      for (const key of scopes.values()) {
        const range = IDBKeyRange.only(key);
        const countReq = index.count(range);
        countReq.onsuccess = () => {
          const excess = countReq.result - HISTORY_CAP;
          if (excess <= 0) return; // commit naturally
          const keysReq = index.getAllKeys(range, excess);
          keysReq.onsuccess = () => {
            for (const pk of keysReq.result) store.delete(pk);
          };
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
    });
  }

  // Write out pending appends when the page is hidden or goes away: the
  // batch timer may never fire.
  private hookLifecycle(): void {
    if (this.lifecycleHooked || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    this.lifecycleHooked = true;
    const flushNow = (): void => { void this.flush().catch(() => {}); };
    window.addEventListener('pagehide', flushNow);
    window.addEventListener('beforeunload', flushNow);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flushNow();
      });
    }
  }

  async clear(scope: HistoryScope): Promise<void> {
    await this.flush().catch(() => {});
    const db = await this.getDB();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const index = store.index('byScope');
      const range = IDBKeyRange.only([scope.userId, scope.serverId, scope.channel]);
      const cursorReq = index.openCursor(range);
      cursorReq.onerror = () => reject(cursorReq.error);
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) return;
        cursor.delete();
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
    });
  }

  async wipeAllForUser(userId: string): Promise<void> {
    await this.flush().catch(() => {});
    const db = await this.getDB();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      // _pk starts with `${userId}::` — a lexical range "userId::" .. "userId::￿"
      // captures every row for this user across all servers + channels.
      const lower = `${userId}::`;
      // ￿ is the highest BMP code point — anything starting with the
      // prefix sorts below this upper bound.
      const upper = `${userId}::￿`;
      const range = IDBKeyRange.bound(lower, upper, false, false);
      const cursorReq = store.openCursor(range);
      cursorReq.onerror = () => reject(cursorReq.error);
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) return;
        cursor.delete();
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
    });
  }
}

// ---------- Helpers ----------

function openDB(factory?: IDBFactory): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    // Guard for environments without IDB (some Node runners, etc.). The
    // caller of buildApp should fall back to MemoryChatHistoryStore when
    // indexedDB isn't present, but we still defend here.
    const idb: IDBFactory | undefined = factory ?? (globalThis as any).indexedDB;
    if (!idb) {
      reject(new Error('IndexedDB is not available in this environment'));
      return;
    }
    const req = idb.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (ev) => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: '_pk' });
        store.createIndex('byScope', ['userId', 'serverId', 'channel'], { unique: false });
        return; // a new database: nothing to migrate
      }
      if (ev.oldVersion < 2 && req.transaction) dropHistServReplays(req.transaction.objectStore(STORE));
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('IndexedDB open blocked'));
  });
}

// v1 -> v2 (runs inside the upgrade transaction): delete stored HistServ
// event-replay lines in channel conversations.
function dropHistServReplays(store: IDBObjectStore): void {
  const cursorReq = store.openCursor();
  cursorReq.onsuccess = () => {
    const cursor = cursorReq.result;
    if (!cursor) return;
    const row = cursor.value as StoredRow;
    if (isHistServReplay(row.from ?? '', row.channel ?? '', row.text ?? '')) cursor.delete();
    cursor.continue();
  };
}

// Pad timestamp to 16 digits so lexical ordering matches numeric ordering. JS
// timestamps in ms have ~13 digits today; 16 keeps headroom into the year ~33000.
function padTimestamp(ts: number): string {
  const safe = Math.max(0, Math.floor(ts));
  return safe.toString().padStart(16, '0');
}

function makePk(scope: HistoryScope, msg: ChatMessage): string {
  return `${scope.userId}::${scope.serverId}::${scope.channel}::${padTimestamp(msg.timestamp)}::${msg.id}`;
}

export function rowToMessage(row: StoredRow): ChatMessage {
  return {
    id: row.id,
    kind: row.kind,
    from: row.from,
    text: row.text,
    timestamp: row.timestamp,
    ...(row.msgid ? { msgid: row.msgid } : {}),
    ...(row.replyTo ? { replyTo: row.replyTo } : {}),
    ...(row.replyToId ? { replyToId: row.replyToId } : {}),
    ...(row.replyGuess ? { replyGuess: true as const } : {}),
    ...(row.reactions?.length ? { reactions: row.reactions } : {}),
    ...(row.redacted ? { redacted: true as const } : {}),
    ...(row.serverTime !== undefined ? { serverTime: row.serverTime } : {}),
    ...(row.user ? { user: row.user } : {}),
    ...(row.host ? { host: row.host } : {}),
    ...(row.account ? { account: row.account } : {}),
    ...(row.realname ? { realname: row.realname } : {}),
  };
}
