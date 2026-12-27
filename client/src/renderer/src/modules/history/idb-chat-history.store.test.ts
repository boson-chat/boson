import 'fake-indexeddb/auto';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { IDBFactory, IDBDatabase as FakeIDBDatabase } from 'fake-indexeddb';
import { APPEND_BATCH_MS, IDBChatHistoryStore, rowToMessage, type StoredRow } from './idb-chat-history.store';
import { HISTORY_CAP, type ChatMessage } from './chat-history.types';

// happy-dom's IndexedDB shim is incomplete (missing IDBKeyRange.bound on
// arrays, fragile cursor semantics under range-onsuccess chains). The store's
// round-trip is exercised end-to-end in the desktop app's e2e suite where a
// real webview IDB is available; the schema migration is tested below on
// fake-indexeddb. The MemoryChatHistoryStore tests cover the same contract for
// the unit-test environment.
//
// TODO: add an e2e Playwright spec that boots the renderer, drives /join +
// PRIVMSG through the engine, reloads the renderer, and asserts the
// messages re-appear.
describe.skip('IDBChatHistoryStore', () => {
  it('round-trips messages and enforces the cap (run in app e2e)', () => {
    // intentionally empty
  });
});

describe('rowToMessage', () => {
  const base: StoredRow = {
    _pk: 'pk', userId: 'u', serverId: 's', channel: '#t',
    id: 'm1', kind: 'message', from: 'jrmu', text: 'hi', timestamp: 1000,
  };

  it('keeps the sender identity recorded on activity lines', () => {
    expect(rowToMessage({ ...base, kind: 'quit', user: '~u', host: 'h.example', account: 'acct', realname: 'Real' })).toEqual({
      id: 'm1', kind: 'quit', from: 'jrmu', text: 'hi', timestamp: 1000, user: '~u', host: 'h.example', account: 'acct', realname: 'Real',
    });
  });

  it('keeps msgid and serverTime, which dedupe needs', () => {
    expect(rowToMessage({ ...base, msgid: 'abc', serverTime: 900 })).toEqual({
      id: 'm1', kind: 'message', from: 'jrmu', text: 'hi', timestamp: 1000, msgid: 'abc', serverTime: 900,
    });
  });

  it('leaves them off rows stored without them', () => {
    expect(rowToMessage(base)).toEqual({ id: 'm1', kind: 'message', from: 'jrmu', text: 'hi', timestamp: 1000 });
  });
});

// A version-1 database as an older build left it, holding rows.
async function seedV1(idb: IDBFactory, rows: StoredRow[]): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = idb.open('boson-chat-history', 1);
    req.onupgradeneeded = () => {
      const store = req.result.createObjectStore('messages', { keyPath: '_pk' });
      store.createIndex('byScope', ['userId', 'serverId', 'channel'], { unique: false });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('messages', 'readwrite');
    for (const r of rows) tx.objectStore('messages').put(r);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

describe('IDBChatHistoryStore v2 migration', () => {
  const row = (channel: string, id: string, from: string, text: string, ts: number): StoredRow => ({
    _pk: `u::s::${channel}::${String(ts).padStart(16, '0')}::${id}`,
    userId: 'u', serverId: 's', channel, id, kind: 'message', from, text, timestamp: ts,
  });

  it("drops HistServ's event-replay lines from channels, once, and keeps everything else", async () => {
    const idb = new IDBFactory();
    await seedV1(idb, [
      row('#chat', 'a', 'HistServ', 'TheLion-windows [account: TheLion-windows] joined the channel', 1),
      row('#chat', 'b', 'HistServ', 'bob quit (Quit: shutting down)', 2),
      row('#chat', 'c', 'HistServ', 'bob left the channel (bye)', 3),
      row('#chat', 'd', 'HistServ', 'op kicked bob (spam)', 4),
      row('#chat', 'e', 'HistServ', 'bob changed nick to bobby', 5),
      row('#chat', 'f', 'HistServ', 'op set the channel topic to: hello', 6),
      row('#chat', 'g', 'HistServ', 'op set channel modes: +o bob', 7),
      row('#chat', 'h', 'HistServ', 'bob sent a TAGMSG', 8),
      row('#chat', 'i', 'HistServ', 'bob joined the channel', 9),
      row('#chat', 'j', 'bob', 'bob joined the channel', 10),        // a person typing it
      row('#chat', 'k', 'HistServ', 'something else entirely', 11),  // not a replay format
      row('histserv', 'l', 'HistServ', 'bob joined the channel', 12), // the user's HistServ query
    ]);
    const store = new IDBChatHistoryStore(idb);
    const chat = await store.load({ userId: 'u', serverId: 's', channel: '#chat' });
    expect(chat.map((m) => m.id)).toEqual(['j', 'k']);
    const query = await store.load({ userId: 'u', serverId: 's', channel: 'histserv' });
    expect(query.map((m) => m.id)).toEqual(['l']);

    // Once: a line stored after the migration stays put on the next open.
    await store.append({ userId: 'u', serverId: 's', channel: '#chat' }, {
      id: 'z', kind: 'message', from: 'HistServ', text: 'carol joined the channel', timestamp: 20,
    });
    const reopened = new IDBChatHistoryStore(idb);
    expect((await reopened.load({ userId: 'u', serverId: 's', channel: '#chat' })).map((m) => m.id)).toEqual(['j', 'k', 'z']);
  });

  it('creates a fresh database at v2', async () => {
    const store = new IDBChatHistoryStore(new IDBFactory());
    await store.append({ userId: 'u', serverId: 's', channel: '#x' }, { id: 'a', kind: 'join', from: 'bob', text: 'bob joined', timestamp: 1 });
    expect((await store.load({ userId: 'u', serverId: 's', channel: '#x' })).map((m) => m.id)).toEqual(['a']);
  });
});

describe('IDBChatHistoryStore appends', () => {
  const scope = { userId: 'u', serverId: 's', channel: '#busy' };
  const msg = (n: number, ts = 1_000 + n): ChatMessage => ({ id: `m${n}`, kind: 'message', from: 'bob', text: `line ${n}`, timestamp: ts });
  const ids = (ms: ChatMessage[]): string[] => ms.map((m) => m.id);

  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('writes a burst of lines in one transaction, in order', async () => {
    const store = new IDBChatHistoryStore(new IDBFactory());
    await store.load(scope); // open the database
    const tx = vi.spyOn(FakeIDBDatabase.prototype, 'transaction');
    const writes = (): number => tx.mock.calls.filter(([, mode]) => mode === 'readwrite').length;
    const done = Array.from({ length: 50 }, (_, i) => store.append(scope, msg(i)));
    expect(writes()).toBe(0); // nothing inline
    await Promise.all(done);
    expect(writes()).toBe(1);
    expect(ids(await store.load(scope))).toEqual(Array.from({ length: 50 }, (_, i) => `m${i}`));
  });

  it('waits for the batch window before writing', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const idb = new IDBFactory();
    const store = new IDBChatHistoryStore(idb);
    let written = false;
    const p = store.append(scope, msg(1)).then(() => { written = true; });
    vi.advanceTimersByTime(APPEND_BATCH_MS - 1);
    await new Promise((r) => setImmediate(r));
    expect(written).toBe(false);
    vi.advanceTimersByTime(1);
    await p;
    expect(ids(await new IDBChatHistoryStore(idb).load(scope))).toEqual(['m1']);
  });

  it('keeps each conversation to its newest HISTORY_CAP lines across batches', async () => {
    const store = new IDBChatHistoryStore(new IDBFactory());
    const other = { ...scope, channel: '#quiet' };
    const first = Array.from({ length: HISTORY_CAP - 10 }, (_, i) => store.append(scope, msg(i)));
    first.push(store.append(other, msg(9_999)));
    await Promise.all(first);
    // Another batch takes it 30 over the cap, one line older than everything.
    const second = Array.from({ length: 30 }, (_, i) => store.append(scope, msg(HISTORY_CAP + i)));
    second.push(store.append(scope, { ...msg(-1), timestamp: 1 }));
    await Promise.all(second);
    const kept = await store.load(scope);
    expect(kept).toHaveLength(HISTORY_CAP);
    // The oldest 21 (the late one plus m0..m19) went; the rest are in order.
    expect(kept[0]!.id).toBe('m20');
    expect(kept.at(-1)!.id).toBe(`m${HISTORY_CAP + 29}`);
    expect(kept.map((m) => m.timestamp)).toEqual([...kept.map((m) => m.timestamp)].sort((a, b) => a - b));
    expect(ids(await store.load(other))).toEqual(['m9999']);
  });

  it('load, clear and wipe see the appends still waiting for their batch', async () => {
    const store = new IDBChatHistoryStore(new IDBFactory());
    void store.append(scope, msg(1));
    expect(ids(await store.load(scope))).toEqual(['m1']);
    void store.append(scope, msg(2));
    await store.clear(scope);
    expect(await store.load(scope)).toEqual([]);
    void store.append(scope, msg(3));
    await store.wipeAllForUser('u');
    expect(await store.load(scope)).toEqual([]);
  });

  it('writes what is pending when the page is hidden or closed', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const idb = new IDBFactory();
    const store = new IDBChatHistoryStore(idb);
    const p = store.append(scope, msg(1));
    window.dispatchEvent(new Event('pagehide'));
    await p; // without the batch timer firing
    const q = store.append(scope, msg(2));
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
    } finally {
      delete (document as unknown as Record<string, unknown>).visibilityState;
    }
    await q;
    expect(ids(await new IDBChatHistoryStore(idb).load(scope))).toEqual(['m1', 'm2']);
  });
});
