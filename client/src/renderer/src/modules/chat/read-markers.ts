// read-markers.ts — how far the user has read each conversation on a server,
// kept between runs so unread badges survive closing the app.
//
// A marker is the stamp (server-time when the server sent one, else our own
// clock) of the newest line the user has seen in that conversation. On the
// next attach, the backlog the server or bouncer replays is compared against
// it: lines newer than the marker count as unread, older ones don't. Where
// the server offers IRCv3 `draft/read-marker`, ChatService also syncs markers
// with it (MARKREAD), so reading on one client clears the badge on the others.
//
// One store per (user, server) namespace, shared by that server's
// connections. Reads come from memory. Writes are saved shortly after they
// stop (SAVE_DELAY_MS) rather than on each one: markViewed moves a marker for
// every line arriving in the open conversation, and re-serialising up to
// READ_MARKERS_CAP entries into localStorage each time blocked the UI. What's
// pending is written right away when the page is hidden or closed
// (visibilitychange / pagehide / beforeunload), which is also when a phone
// app may be killed.

export const READ_MARKERS_PREFIX = 'boson:read-markers:v1:';
/** Conversations remembered per namespace; the longest-unread are dropped. */
export const READ_MARKERS_CAP = 2000;
/** How long after the last change a namespace's markers are saved. */
export const READ_MARKERS_SAVE_DELAY_MS = 500;

export interface ReadMarkerBackend {
  load(ns: string): Record<string, number>;
  save(ns: string, data: Record<string, number>): void;
  clear(prefix: string): void;
}

export class LocalStorageReadMarkerBackend implements ReadMarkerBackend {
  constructor(private readonly storage: Storage) {}

  load(ns: string): Record<string, number> {
    try {
      const raw = this.storage.getItem(READ_MARKERS_PREFIX + ns);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== 'object') return {};
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
      }
      return out;
    } catch {
      return {};
    }
  }

  save(ns: string, data: Record<string, number>): void {
    try {
      this.storage.setItem(READ_MARKERS_PREFIX + ns, JSON.stringify(data));
    } catch {
      // Storage full / blocked: markers stay in memory for this run.
    }
  }

  clear(prefix: string): void {
    try {
      const doomed: string[] = [];
      for (let i = 0; i < this.storage.length; i++) {
        const k = this.storage.key(i);
        if (k && k.startsWith(READ_MARKERS_PREFIX + prefix)) doomed.push(k);
      }
      for (const k of doomed) this.storage.removeItem(k);
    } catch {
      // ignore
    }
  }
}

export class ReadMarkerStore {
  private readonly markers: Map<string, number>;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    readonly ns: string,
    private readonly backend: ReadMarkerBackend | null = null,
  ) {
    // Another store for this namespace may still hold unsaved changes (the
    // app re-creating it): load what it has.
    if (backend) for (const s of dirty) if (s.ns === ns && s.backend === backend) s.flush();
    this.markers = new Map(Object.entries(backend?.load(ns) ?? {}));
  }

  get(key: string): number | undefined {
    return this.markers.get(key);
  }

  /** Move the marker forward to `stamp`. False (and no change) when it isn't newer. */
  advance(key: string, stamp: number): boolean {
    if (!Number.isFinite(stamp)) return false;
    const cur = this.markers.get(key);
    if (cur !== undefined && stamp <= cur) return false;
    this.write(key, stamp);
    return true;
  }

  /** Set the marker outright, even backwards (a server's word over a local guess). */
  set(key: string, stamp: number): void {
    if (!Number.isFinite(stamp) || this.markers.get(key) === stamp) return;
    this.write(key, stamp);
  }

  /** Save pending changes now (no-op when there are none). */
  flush(): void {
    if (this.saveTimer !== null) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (!dirty.delete(this)) return;
    this.backend?.save(this.ns, Object.fromEntries(this.markers));
  }

  /** Drop pending changes unsaved (the namespace was wiped). */
  discard(): void {
    if (this.saveTimer !== null) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    dirty.delete(this);
  }

  private write(key: string, stamp: number): void {
    // Re-insert so Map order is "least recently moved first" for eviction.
    this.markers.delete(key);
    this.markers.set(key, stamp);
    while (this.markers.size > READ_MARKERS_CAP) {
      const oldest = this.markers.keys().next().value as string;
      this.markers.delete(oldest);
    }
    if (!this.backend) return;
    dirty.add(this);
    watchPageLifecycle();
    if (this.saveTimer !== null) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flush(), READ_MARKERS_SAVE_DELAY_MS);
  }
}

// Stores with changes not yet saved.
const dirty = new Set<ReadMarkerStore>();

/** Save every store's pending changes now. */
export function flushReadMarkers(): void {
  for (const s of Array.from(dirty)) s.flush();
}

// Save what's pending when the page goes away or out of sight: a closing
// window or a backgrounded phone app may not get another chance.
let watching = false;
function watchPageLifecycle(): void {
  if (watching || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  watching = true;
  window.addEventListener('pagehide', flushReadMarkers);
  window.addEventListener('beforeunload', flushReadMarkers);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushReadMarkers();
    });
  }
}

const stores = new Map<string, ReadMarkerStore>();

function defaultBackend(): ReadMarkerBackend | null {
  return typeof localStorage !== 'undefined' ? new LocalStorageReadMarkerBackend(localStorage) : null;
}

/** The (one, shared) store for a namespace, persisted to localStorage. */
export function readMarkerStoreFor(ns: string): ReadMarkerStore {
  let s = stores.get(ns);
  if (!s) {
    s = new ReadMarkerStore(ns, defaultBackend());
    stores.set(ns, s);
  }
  return s;
}

/** Forget every namespace starting with `prefix` ('' = all), in memory and on disk. */
export function clearReadMarkers(prefix = ''): void {
  // Unsaved changes must not write the wiped markers back afterwards.
  for (const s of Array.from(dirty)) if (s.ns.startsWith(prefix)) s.discard();
  for (const ns of Array.from(stores.keys())) if (ns.startsWith(prefix)) stores.delete(ns);
  defaultBackend()?.clear(prefix);
}
