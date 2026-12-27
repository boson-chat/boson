import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { SessionStore, withLocalCursor, type SavedSession, type SavedServer } from './session.store';

function makeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
    _map: map,
  };
}

const srvA: SavedServer = { id: 'srv-a', name: 'Boson HQ', hostname: 'irc.boson.dev', port: 6697, tls: true };
const srvB: SavedServer = { id: 'srv-b', name: 'Libera',   hostname: 'irc.libera.chat', port: 6697, tls: true };

const sampleSession: SavedSession = {
  servers: [
    { server: srvA, channels: ['#general', '#dev'], activeChannel: '#general' },
    { server: srvB, channels: ['#chat'],           activeChannel: '#chat' },
  ],
  activeServerId: 'srv-a',
};

describe('SessionStore (v2 multi-server)', () => {
  let storage: ReturnType<typeof makeStorage>;
  let store: SessionStore;

  beforeEach(() => {
    storage = makeStorage();
    store = new SessionStore(storage);
  });

  it('returns null when no session is saved', () => {
    expect(store.load()).toBeNull();
  });

  it('saves and loads round-trip', () => {
    store.save(sampleSession);
    expect(store.load()).toEqual(sampleSession);
  });

  it('clear() removes the saved session', () => {
    store.save(sampleSession);
    store.clear();
    expect(store.load()).toBeNull();
  });

  it('returns null when the stored value is corrupted JSON', () => {
    storage.setItem('boson:session:v2', '{not json');
    expect(store.load()).toBeNull();
  });

  it('returns null when the stored payload has the wrong shape', () => {
    storage.setItem('boson:session:v2', JSON.stringify({ foo: 'bar' }));
    expect(store.load()).toBeNull();
  });

  it('migrates a legacy v1 single-server payload on load', () => {
    storage.setItem('boson:session:v1', JSON.stringify({
      server: srvA,
      channels: ['#general'],
      activeChannel: '#general',
    }));
    const loaded = store.load();
    expect(loaded).toEqual({
      servers: [{ server: srvA, channels: ['#general'], activeChannel: '#general' }],
      activeServerId: 'srv-a',
    });
    // v1 record should have been removed, v2 record written through.
    expect(storage._map.get('boson:session:v1')).toBeUndefined();
    expect(storage._map.get('boson:session:v2')).toBeTruthy();
  });

  it('upsertServer appends a new server and promotes it active if none was', () => {
    store.upsertServer(srvA);
    const loaded = store.load();
    expect(loaded?.servers).toHaveLength(1);
    expect(loaded?.servers[0]?.server).toEqual(srvA);
    expect(loaded?.activeServerId).toBe('srv-a');
  });

  it('upsertServer refreshes an existing record without clobbering channels', () => {
    store.save({ ...sampleSession });
    const refreshed = { ...srvA, name: 'Renamed', hostname: 'irc.new.host' };
    store.upsertServer(refreshed);
    const loaded = store.load();
    expect(loaded?.servers.find((s) => s.server.id === 'srv-a')?.server).toEqual(refreshed);
    expect(loaded?.servers.find((s) => s.server.id === 'srv-a')?.channels).toEqual(['#general', '#dev']);
  });

  it('removeServer drops the entry and rolls activeServerId forward', () => {
    store.save(sampleSession);
    store.removeServer('srv-a');
    const loaded = store.load();
    expect(loaded?.servers.map((s) => s.server.id)).toEqual(['srv-b']);
    expect(loaded?.activeServerId).toBe('srv-b');
  });

  it('removeServer keeps activeServerId when removing a non-active server', () => {
    store.save(sampleSession);
    store.removeServer('srv-b');
    expect(store.load()?.activeServerId).toBe('srv-a');
  });

  it('parkServer keeps the row (and its bouncer route) but moves the active server on', () => {
    store.save(sampleSession);
    store.setServerBouncer('srv-a', { route: true, network: 'libera', upstreamOff: true });
    store.parkServer('srv-a');
    const loaded = new SessionStore(storage).load();
    const a = loaded?.servers.find((s) => s.server.id === 'srv-a')?.server;
    expect(a?.parked).toBe(true);
    expect(a?.bouncer).toEqual({ route: true, network: 'libera', upstreamOff: true });
    expect(loaded?.activeServerId).toBe('srv-b');
  });

  it('connecting a parked server again (upsertServer) un-parks it and keeps its route', () => {
    store.save(sampleSession);
    store.setServerBouncer('srv-a', { route: true, network: 'libera' });
    store.parkServer('srv-a');
    const { id, name, hostname, port, tls } = sampleSession.servers[0]!.server;
    store.upsertServer({ id, name, hostname, port, tls });
    const a = store.load()?.servers.find((s) => s.server.id === 'srv-a')?.server;
    expect(a?.parked).toBeUndefined();
    expect(a?.bouncer).toEqual({ route: true, network: 'libera' });
  });

  it('rejects a payload whose parked flag is not a boolean', () => {
    storage.setItem('boson:session:v2', JSON.stringify({
      servers: [{ server: { ...sampleSession.servers[0]!.server, parked: 'yes' }, channels: [], activeChannel: null }],
      activeServerId: null,
    }));
    expect(store.load()).toBeNull();
  });

  it('setChannels targets a specific server', () => {
    store.save(sampleSession);
    store.setChannels('srv-b', ['#new', '#chat']);
    const loaded = store.load();
    expect(loaded?.servers.find((s) => s.server.id === 'srv-b')?.channels).toEqual(['#new', '#chat']);
    // Other server untouched.
    expect(loaded?.servers.find((s) => s.server.id === 'srv-a')?.channels).toEqual(['#general', '#dev']);
  });

  it('setActiveChannel targets a specific server', () => {
    store.save(sampleSession);
    store.setActiveChannel('srv-a', '#dev');
    expect(store.load()?.servers.find((s) => s.server.id === 'srv-a')?.activeChannel).toBe('#dev');
  });

  it('setActiveServer updates the rail anchor', () => {
    store.save(sampleSession);
    store.setActiveServer('srv-b');
    expect(store.load()?.activeServerId).toBe('srv-b');
  });

  it('mutators are no-ops when no session exists yet', () => {
    store.removeServer('srv-x');
    store.setChannels('srv-x', ['#x']);
    store.setActiveChannel('srv-x', '#x');
    store.setActiveServer('srv-x');
    expect(store.load()).toBeNull();
  });

  describe('per-server bouncer routing', () => {
    it('setServerBouncer persists and survives reload', () => {
      store.upsertServer(srvA);
      store.setServerBouncer('srv-a', { route: true, network: 'libera' });
      const reloaded = new SessionStore(storage).load();
      const got = reloaded!.servers.find((s) => s.server.id === 'srv-a')!.server;
      expect(got.bouncer).toEqual({ route: true, network: 'libera' });
    });

    it('upsertServer preserves bouncer across a host/name refresh', () => {
      store.upsertServer(srvA);
      store.setServerBouncer('srv-a', { route: true, network: 'libera' });
      // A directory refresh re-upserts without the bouncer field.
      store.upsertServer({ ...srvA, name: 'Renamed', hostname: 'irc.new.host' });
      const got = store.load()!.servers.find((s) => s.server.id === 'srv-a')!.server;
      expect(got.name).toBe('Renamed');
      expect(got.bouncer).toEqual({ route: true, network: 'libera' });
    });

    it('accepts saved payloads with and without bouncer; rejects malformed', () => {
      store.save({
        servers: [{ server: { ...srvA, bouncer: { route: false, network: '' } }, channels: [], activeChannel: null }],
        activeServerId: 'srv-a',
      });
      expect(store.load()!.servers[0]!.server.bouncer).toEqual({ route: false, network: '' });

      // Malformed bouncer → whole payload rejected (load returns null).
      const bad = makeStorage();
      bad.setItem('boson:session:v2', JSON.stringify({
        servers: [{ server: { ...srvA, bouncer: { route: 'yes' } }, channels: [], activeChannel: null }],
        activeServerId: 'srv-a',
      }));
      expect(new SessionStore(bad).load()).toBeNull();
    });

    it('persists bouncer.autoConnect and accepts it on load', () => {
      store.upsertServer(srvA);
      store.setServerBouncer('srv-a', { route: true, network: 'libera', autoConnect: false });
      const got = new SessionStore(storage).load()!.servers[0]!.server;
      expect(got.bouncer).toEqual({ route: true, network: 'libera', autoConnect: false });
    });

    it('accepts a bouncer without autoConnect (older payloads); rejects a non-boolean autoConnect', () => {
      const old = makeStorage();
      old.setItem('boson:session:v2', JSON.stringify({
        servers: [{ server: { ...srvA, bouncer: { route: true, network: 'libera' } }, channels: [], activeChannel: null }],
        activeServerId: 'srv-a',
      }));
      expect(new SessionStore(old).load()!.servers[0]!.server.bouncer?.autoConnect).toBeUndefined();

      const bad = makeStorage();
      bad.setItem('boson:session:v2', JSON.stringify({
        servers: [{ server: { ...srvA, bouncer: { route: true, network: 'libera', autoConnect: 'yes' } }, channels: [], activeChannel: null }],
        activeServerId: 'srv-a',
      }));
      expect(new SessionStore(bad).load()).toBeNull();
    });
  });
});

describe('SessionStore.reorderServers', () => {
  const srvC: SavedServer = { id: 'srv-c', name: 'Rizon', hostname: 'irc.rizon.net', port: 6697, tls: true };
  const ids = (st: SessionStore): string[] => st.load()!.servers.map((s) => s.server.id);

  it('puts the named servers in the given order and saves it', () => {
    const storage = makeStorage();
    const store = new SessionStore(storage);
    store.upsertServer(srvA);
    store.upsertServer(srvB);
    store.upsertServer(srvC);
    let changes = 0;
    store.onChange(() => { changes++; });
    store.reorderServers(['srv-c', 'srv-a', 'srv-b']);
    expect(ids(new SessionStore(storage))).toEqual(['srv-c', 'srv-a', 'srv-b']);
    expect(changes).toBe(1);
    // Same order again: nothing to save, no sync.
    store.reorderServers(['srv-c', 'srv-a', 'srv-b']);
    expect(changes).toBe(1);
  });

  it('leaves rows it does not name (parked servers) in their slots', () => {
    const store = new SessionStore(makeStorage());
    store.upsertServer(srvA);
    store.upsertServer(srvB);
    store.upsertServer(srvC);
    store.parkServer('srv-b');
    store.reorderServers(['srv-c', 'srv-a']);
    expect(ids(store)).toEqual(['srv-c', 'srv-b', 'srv-a']);
  });
});

describe('SessionStore channel order', () => {
  const order = (st: SessionStore, id = 'srv-a'): string[] | undefined =>
    st.load()!.servers.find((s) => s.server.id === id)!.channelOrder;

  it('saves a server\'s channel order, syncs it once, and resets it', () => {
    const storage = makeStorage();
    const store = new SessionStore(storage);
    store.save(sampleSession);
    let changes = 0;
    store.onChange(() => { changes++; });
    store.setChannelOrder('srv-a', ['#dev', '#general']);
    expect(order(new SessionStore(storage))).toEqual(['#dev', '#general']);
    expect(order(store, 'srv-b')).toBeUndefined();
    expect(changes).toBe(1);
    store.setChannelOrder('srv-a', ['#dev', '#general']);
    expect(changes).toBe(1);
    store.setChannelOrder('srv-a', null);
    expect(order(store)).toBeUndefined();
    expect(changes).toBe(2);
  });

  it('drops a parted channel from the order', () => {
    const store = new SessionStore(makeStorage());
    store.save(sampleSession);
    store.setChannelOrder('srv-a', ['#dev', '#general']);
    store.removeChannel('srv-a', '#dev');
    expect(order(store)).toEqual(['#general']);
  });

  it('removes and adds saved channels case-insensitively', () => {
    const store = new SessionStore(makeStorage());
    store.save({ ...sampleSession, servers: [{ ...sampleSession.servers[0]!, channels: ['#Boson', '#dev'] }] });
    store.addChannel('srv-a', '#boson');
    store.removeChannel('srv-a', '#boson');
    expect(store.load()!.servers[0]!.channels).toEqual(['#dev']);
  });

  it('flags a newly routed bouncer network for its first attach, until seeded', () => {
    const store = new SessionStore(makeStorage());
    store.save(sampleSession);
    const row = () => store.load()!.servers.find((s) => s.server.id === 'srv-a')!;
    expect(row().bouncerUnseeded).toBeUndefined();
    store.setServerBouncer('srv-a', { route: true, network: 'libera' });
    expect(row().bouncerUnseeded).toBe(true);
    store.setBouncerSeeded('srv-a');
    expect(row().bouncerUnseeded).toBeUndefined();
    // the same network (e.g. auto-connect toggled): stays seeded
    store.setServerBouncer('srv-a', { route: true, network: 'libera', autoConnect: false });
    expect(row().bouncerUnseeded).toBeUndefined();
    // another network: seeded again on its first attach; no route: no flag
    store.setServerBouncer('srv-a', { route: true, network: 'oftc' });
    expect(row().bouncerUnseeded).toBe(true);
    store.setServerBouncer('srv-a', { route: false, network: 'oftc' });
    expect(row().bouncerUnseeded).toBeUndefined();
  });

  it('keeps the order across server refreshes (reconnects)', () => {
    const store = new SessionStore(makeStorage());
    store.save(sampleSession);
    store.setChannelOrder('srv-a', ['#dev', '#general']);
    store.upsertServer({ ...srvA, name: 'Boson HQ (renamed)' });
    store.addChannel('srv-a', '#new');
    expect(order(store)).toEqual(['#dev', '#general']);
  });

  it('accepts sessions without an order and rejects a malformed one', () => {
    const storage = makeStorage();
    storage.setItem('boson:session:v2', JSON.stringify(sampleSession));
    expect(new SessionStore(storage).load()).not.toBeNull();
    const bad = { ...sampleSession, servers: [{ ...sampleSession.servers[0], channelOrder: [1, 2] }] };
    storage.setItem('boson:session:v2', JSON.stringify(bad));
    expect(new SessionStore(storage).load()).toBeNull();
  });
});

// The account's synced copy brings the servers and channels; where this
// device was (server open, channel on each) stays this device's.
describe('withLocalCursor', () => {
  const remote: SavedSession = {
    servers: [
      { server: srvA, channels: ['#general', '#dev'], activeChannel: '#general' },
      { server: srvB, channels: ['#chat', '#help'], activeChannel: '#help' },
    ],
    activeServerId: 'srv-a',
  };

  it('keeps this device\'s server and channels', () => {
    const local: SavedSession = {
      servers: [
        { server: srvA, channels: ['#general', '#dev'], activeChannel: '#Dev' },
        { server: srvB, channels: ['#chat'], activeChannel: '#chat' },
      ],
      activeServerId: 'srv-b',
    };
    const out = withLocalCursor(remote, local);
    expect(out.activeServerId).toBe('srv-b');
    expect(out.servers.map((s) => s.activeChannel)).toEqual(['#Dev', '#chat']);
    // Everything else is the synced copy's.
    expect(out.servers[1]!.channels).toEqual(['#chat', '#help']);
  });

  it('falls back to the synced cursor for what\'s gone from the synced set', () => {
    const local: SavedSession = {
      servers: [{ server: srvA, channels: ['#left'], activeChannel: '#left' }],
      activeServerId: 'srv-gone',
    };
    const out = withLocalCursor(remote, local);
    expect(out.activeServerId).toBe('srv-a');
    expect(out.servers[0]!.activeChannel).toBe('#general');
  });

  it('a DM stays; a parked server isn\'t restored as active', () => {
    const parked: SavedSession = {
      ...remote,
      servers: [remote.servers[0]!, { ...remote.servers[1]!, server: { ...srvB, parked: true } }],
    };
    const local: SavedSession = {
      servers: [{ server: srvA, channels: [], activeChannel: 'bob' }],
      activeServerId: 'srv-b',
    };
    const out = withLocalCursor(parked, local);
    expect(out.servers[0]!.activeChannel).toBe('bob');
    expect(out.activeServerId).toBe('srv-a');
  });

  it('nothing local, or a payload that isn\'t a session: the remote as is', () => {
    expect(withLocalCursor(remote, null)).toBe(remote);
    const empty = {} as SavedSession;
    expect(withLocalCursor(empty, remote)).toBe(empty);
  });
});

describe('SessionStore reads (cached)', () => {
  let storage: ReturnType<typeof makeStorage>;
  let store: SessionStore;
  beforeEach(() => {
    storage = makeStorage();
    store = new SessionStore(storage);
    store.save(sampleSession);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('parses the stored session once while it is unchanged', () => {
    store = new SessionStore(storage); // nothing read yet
    const parse = vi.spyOn(JSON, 'parse');
    const first = store.peek();
    for (let i = 0; i < 10; i++) expect(store.peek()).toBe(first);
    expect(store.load()).toEqual(sampleSession);
    expect(parse).toHaveBeenCalledTimes(1);
  });

  it('peek is read-only; load hands out a copy to change', () => {
    const view = store.peek()!;
    expect(Object.isFrozen(view.servers[0]!.channels)).toBe(true);
    const copy = store.load()!;
    copy.servers[0]!.channels.push('#mine');
    expect(store.peek()!.servers[0]!.channels).toEqual(['#general', '#dev']);
    expect(store.load()!.servers[0]!.channels).toEqual(['#general', '#dev']);
  });

  it('sees writes made behind its back (another tab, a storage wipe)', () => {
    const before = store.peek();
    storage.setItem('boson:session:v2', JSON.stringify({ ...sampleSession, activeServerId: 'srv-b' }));
    expect(store.peek()?.activeServerId).toBe('srv-b');
    expect(store.peek()).not.toBe(before);
    storage.removeItem('boson:session:v2');
    expect(store.peek()).toBeNull();
    expect(store.load()).toBeNull();
  });

  it('mutators still read the latest and write through', () => {
    store.peek();
    store.setActiveServer('srv-b');
    expect(store.peek()?.activeServerId).toBe('srv-b');
    store.addChannel('srv-a', '#new');
    expect(store.peek()?.servers[0]?.channels).toEqual(['#general', '#dev', '#new']);
  });
});
