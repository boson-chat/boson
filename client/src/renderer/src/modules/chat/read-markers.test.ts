import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  READ_MARKERS_PREFIX,
  READ_MARKERS_SAVE_DELAY_MS,
  ReadMarkerStore,
  clearReadMarkers,
  flushReadMarkers,
  readMarkerStoreFor,
  type ReadMarkerBackend,
} from './read-markers';

// A backend that counts saves.
function countingBackend() {
  const data = new Map<string, Record<string, number>>();
  const saves: Array<{ ns: string; data: Record<string, number> }> = [];
  const backend: ReadMarkerBackend = {
    load: (ns) => ({ ...(data.get(ns) ?? {}) }),
    save: (ns, d) => { saves.push({ ns, data: d }); data.set(ns, { ...d }); },
    clear: (prefix) => { for (const k of Array.from(data.keys())) if (k.startsWith(prefix)) data.delete(k); },
  };
  return { backend, saves, data };
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
afterEach(() => { flushReadMarkers(); vi.useRealTimers(); });

describe('ReadMarkerStore saving', () => {
  it('reads from memory and saves once, shortly after a run of changes', () => {
    const { backend, saves } = countingBackend();
    const s = new ReadMarkerStore('u::a', backend);
    for (let i = 1; i <= 200; i++) s.advance('#lobby', i); // a line at a time
    expect(s.get('#lobby')).toBe(200);
    expect(saves).toHaveLength(0);
    vi.advanceTimersByTime(READ_MARKERS_SAVE_DELAY_MS - 1);
    expect(saves).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(saves).toEqual([{ ns: 'u::a', data: { '#lobby': 200 } }]);
    // Nothing more to save.
    vi.advanceTimersByTime(READ_MARKERS_SAVE_DELAY_MS * 4);
    expect(saves).toHaveLength(1);
  });

  it('saves what is pending right away when the page is hidden or closed', () => {
    const { backend, saves } = countingBackend();
    const s = new ReadMarkerStore('u::b', backend);
    s.advance('#x', 10);
    window.dispatchEvent(new Event('pagehide'));
    expect(saves).toEqual([{ ns: 'u::b', data: { '#x': 10 } }]);

    s.advance('#x', 11);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
    } finally {
      delete (document as unknown as Record<string, unknown>).visibilityState;
    }
    expect(saves.at(-1)).toEqual({ ns: 'u::b', data: { '#x': 11 } });

    s.advance('#x', 12);
    window.dispatchEvent(new Event('beforeunload'));
    expect(saves.at(-1)).toEqual({ ns: 'u::b', data: { '#x': 12 } });
    // The timer that was pending doesn't save it again.
    vi.advanceTimersByTime(READ_MARKERS_SAVE_DELAY_MS);
    expect(saves).toHaveLength(3);
  });

  it('a store re-created for the namespace sees changes not yet saved', () => {
    const { backend } = countingBackend();
    new ReadMarkerStore('u::c', backend).advance('#x', 5);
    expect(new ReadMarkerStore('u::c', backend).get('#x')).toBe(5);
  });

  it('sign-out: pending changes are dropped, not written back after the wipe', () => {
    const key = (ns: string) => `${READ_MARKERS_PREFIX}${ns}`;
    const s = readMarkerStoreFor('usr_1::srv');
    s.advance('#x', 1);
    clearReadMarkers('usr_1::');
    vi.advanceTimersByTime(READ_MARKERS_SAVE_DELAY_MS);
    flushReadMarkers();
    expect(localStorage.getItem(key('usr_1::srv'))).toBeNull();
    // (Without the wipe it would have been written.)
    readMarkerStoreFor('usr_2::srv').advance('#x', 1);
    vi.advanceTimersByTime(READ_MARKERS_SAVE_DELAY_MS);
    expect(localStorage.getItem(key('usr_2::srv'))).toBe('{"#x":1}');
    clearReadMarkers('usr_2::');
  });
});
