import { describe, expect, it, vi } from 'vitest';
import { AuthError } from '../auth/auth.service';
import type { SavedSession } from '../session/session.store';
import type { LocalServer } from '../directory/local-servers';
import {
  applyMoveData, buildMoveData, collectMoveData, describeMoveError, exportMove, getMoveImport, getMoveState, importMove,
  mergeServers, mergeSettings, MoveError, moveFileName, parseMoveFile, requestMove, sendMove, setOldAccount, summarize,
  toMoveError, undoMove, type ApplyTarget, type MoveData, type MoveFile,
} from './account-move';
import type { MovesInfo } from './federation';

const MOVES: MovesInfo = {
  in: true, out: true,
  requests_endpoint: 'https://auth.new.test/v1/federation/move-requests',
  inbox: 'https://auth.new.test/v1/federation/moves/inbox',
  import_endpoint: 'https://auth.new.test/v1/federation/moves/import',
  move_endpoint: 'https://auth.old.test/v1/federation/moves',
  export_endpoint: 'https://auth.old.test/v1/federation/moves/export',
};

const SAVED = {
  activeServerId: 's1',
  servers: [
    { server: { id: 's1', name: 'Old', hostname: 'irc.old.test', port: 6697, tls: true, bouncer: { route: true, network: 'x' } },
      channels: ['#lobby', '#dev'], activeChannel: '#dev', channelOrder: ['#dev', '#lobby'] },
    { server: { id: 's2', name: 'Parked', hostname: 'irc.parked.test', port: 6697, tls: true, parked: true }, channels: ['#x'], activeChannel: null },
    { server: { id: 's3', name: '', hostname: 'irc.lan', port: 6667, tls: false }, channels: [], activeChannel: null },
    { bogus: true },
  ],
  prefs: { updatedAt: 42.5, values: { 'boson:notifications:v1': '{"sound":false}', 'boson:voice:v1': '{"device":"x"}' } },
};

const LOCAL: LocalServer[] = [{ id: 'local-1', name: 'LAN', hostname: '192.168.1.5', port: 6697, tls: true, tlsInsecure: true }];

function file(over: Partial<MoveFile> = {}): MoveFile {
  return {
    format: 'boson-move', version: 1, from: 'alice@old.test', to: 'new.test', audience: 'https://auth.new.test',
    expires_at: new Date(Date.now() + 3600_000).toISOString(), bundle: 'a.b.c', ...over,
  };
}

describe('buildMoveData', () => {
  it('takes the profile, active servers, synced settings and hand-added networks', () => {
    const d = buildMoveData({ me: { display_name: ' Alice ', avatar_url: 'https://cdn.old.test/a.png' }, saved: SAVED, networks: LOCAL });
    expect(d).toEqual({
      profile: { display_name: 'Alice', avatar_url: 'https://cdn.old.test/a.png' },
      servers: {
        active_server_id: 's1',
        servers: [
          { id: 's1', name: 'Old', hostname: 'irc.old.test', port: 6697, tls: true, channels: ['#lobby', '#dev'], active_channel: '#dev', channel_order: ['#dev', '#lobby'] },
          { id: 's3', name: 'irc.lan', hostname: 'irc.lan', port: 6667, tls: false, channels: [] },
        ],
      },
      settings: { updated_at: 42, values: { 'boson:notifications:v1': '{"sound":false}' } },
      networks: [{ name: 'LAN', hostname: '192.168.1.5', port: 6697, tls: true, tls_insecure: true }],
    });
    expect(summarize(d)).toEqual({ displayName: 'Alice', picture: true, servers: 2, channels: 2, networks: 1, settings: true });
  });

  it('leaves out what is missing or unusable', () => {
    const d = buildMoveData({ me: { display_name: '', avatar_url: 'http://insecure/a.png' }, saved: { servers: 'x', prefs: { values: { 'boson:voice:v1': '{}' } } }, networks: [] });
    expect(d).toEqual({ profile: {} });
    expect(buildMoveData({ me: null, saved: null, networks: [] })).toEqual({ profile: {} });
    expect(summarize({ profile: {} })).toEqual({ displayName: '', picture: false, servers: 0, channels: 0, networks: 0, settings: false });
  });

  it('collects through the old API, failures read as nothing', async () => {
    const d = await collectMoveData({ getMe: async () => { throw new Error('down'); }, getSavedSession: async () => SAVED }, []);
    expect(d.profile).toEqual({});
    expect(d.servers?.servers).toHaveLength(2);
  });
});

describe('merging into this account', () => {
  const here: SavedSession = {
    activeServerId: 'h1',
    servers: [
      { server: { id: 'h1', name: 'Same host', hostname: 'IRC.old.test', port: 6697, tls: true, parked: true }, channels: ['#Lobby'], activeChannel: null },
    ],
  };
  const incoming = buildMoveData({ me: null, saved: SAVED, networks: [] }).servers;

  it('adds new servers, unions channels on ones already here, keeps the active one', () => {
    const r = mergeServers(here, incoming);
    expect(r.added).toBe(1);
    expect(r.channels).toBe(1);
    expect(r.session.activeServerId).toBe('h1');
    expect(r.session.servers[0]!.channels).toEqual(['#Lobby', '#dev']);
    expect(r.session.servers[0]!.server.parked).toBe(false);
    expect(r.session.servers[1]!.server).toEqual({ id: 's3', name: 'irc.lan', hostname: 'irc.lan', port: 6667, tls: false });
    // The original isn't touched.
    expect(here.servers[0]!.channels).toEqual(['#Lobby']);
  });

  it('starts from nothing, follows renamed ids and takes the active server', () => {
    const r = mergeServers(null, incoming, new Map([['s1', 'local-9']]));
    expect(r.session.servers.map((s) => s.server.id)).toEqual(['local-9', 's3']);
    expect(r.session.activeServerId).toBe('local-9');
    expect(r.session.servers[0]!.channelOrder).toEqual(['#dev', '#lobby']);
    expect(mergeServers(null, undefined)).toEqual({ session: { servers: [], activeServerId: null }, added: 0, channels: 0 });
  });

  it('puts the moved settings over this device\'s, synced keys only', () => {
    const cur = { updatedAt: 1, values: { 'boson:privacy:v1': '{"a":1}', 'boson:embeds:v1': '{}' } };
    expect(mergeSettings(cur, { updated_at: 5, values: { 'boson:privacy:v1': '{"a":2}', 'boson:voice:v1': '{}' } }, 99)).toEqual({
      updatedAt: 99, values: { 'boson:privacy:v1': '{"a":2}', 'boson:embeds:v1': '{}' },
    });
    expect(mergeSettings(cur, { updated_at: 5, values: { 'boson:voice:v1': '{}' } }, 99)).toBeNull();
    expect(mergeSettings(cur, undefined, 99)).toBeNull();
  });
});

function target(over: Partial<ApplyTarget> = {}) {
  let session: SavedSession | null = null;
  let prefs = { updatedAt: 1, values: {} as Record<string, string> };
  const locals: LocalServer[] = [{ id: 'local-old', name: 'Kept', hostname: 'irc.kept.test', port: 6697, tls: true }];
  const t = {
    directory: {
      getMe: vi.fn(async () => ({ id: 'u', handle: 'bob', is_discoverable: false, encrypted_user_secret: '', created_at: '' })),
      uploadAvatar: vi.fn(async () => ({}) as never),
      putSavedSession: vi.fn(async () => {}),
    },
    loadSession: () => session,
    saveSession: (s: SavedSession) => { session = s; },
    collectPrefs: () => prefs,
    applyPrefs: vi.fn((p: typeof prefs) => { prefs = p; }),
    localServers: () => locals,
    addLocalServer: vi.fn((n: Omit<LocalServer, 'id'>) => { const l = { ...n, id: `local-${locals.length}` }; locals.push(l); return l; }),
    fetchImage: vi.fn(async () => new Blob(['img'], { type: 'image/png' })),
    now: () => 1000,
    ...over,
  };
  return { t, get session() { return session; }, get prefs() { return prefs; }, locals };
}

describe('applyMoveData', () => {
  const data: MoveData = {
    profile: { display_name: 'Alice', avatar_url: 'https://cdn.old.test/a.png' },
    settings: { updated_at: 5, values: { 'boson:privacy:v1': '{"typing":false}' } },
    servers: { servers: [
      { id: 'local-x', name: 'LAN', hostname: '192.168.1.5', port: 6697, tls: true, channels: ['#home'] },
      { id: 's1', name: 'Old', hostname: 'irc.old.test', port: 6697, tls: true, channels: ['#lobby'] },
    ] },
    networks: [
      { name: 'LAN', hostname: '192.168.1.5', port: 6697, tls: true, tls_insecure: true },
      { name: 'Kept', hostname: 'irc.kept.test', port: 6697, tls: true },
    ],
  };

  it('writes servers, settings, networks and the picture, and syncs them', async () => {
    const h = target();
    const r = await applyMoveData(data, h.t);
    expect(r).toEqual({ serversAdded: 2, channelsAdded: 2, networksAdded: 1, settings: true, picture: 'copied' });
    expect(h.t.addLocalServer).toHaveBeenCalledWith({ name: 'LAN', hostname: '192.168.1.5', port: 6697, tls: true, tlsInsecure: true });
    // The saved server for the network follows its new id here.
    expect(h.session!.servers.map((s) => s.server.id)).toEqual(['local-1', 's1']);
    expect(h.prefs).toEqual({ updatedAt: 1000, values: { 'boson:privacy:v1': '{"typing":false}' } });
    expect(h.t.directory.putSavedSession).toHaveBeenCalledWith({ ...h.session, prefs: h.prefs });
    expect(h.t.fetchImage).toHaveBeenCalledWith('https://cdn.old.test/a.png');
    expect(h.t.directory.uploadAvatar).toHaveBeenCalled();
  });

  it('keeps a picture this account has, and survives a picture that fails', async () => {
    const h = target();
    (h.t.directory.getMe as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ id: 'u', handle: 'bob', is_discoverable: false, encrypted_user_secret: '', created_at: '', avatar_url: 'https://x/y.png' } as never);
    expect((await applyMoveData({ profile: { avatar_url: 'https://a/b.png' } }, h.t)).picture).toBe('kept');
    const bad = target({ fetchImage: async () => new Blob(['<html>'], { type: 'text/html' }) });
    const r = await applyMoveData({ profile: { avatar_url: 'https://a/b.png' } }, bad.t);
    expect(r).toEqual({ serversAdded: 0, channelsAdded: 0, networksAdded: 0, settings: false, picture: 'failed' });
    expect(bad.t.directory.putSavedSession).not.toHaveBeenCalled();
    expect((await applyMoveData({ profile: {} }, target().t)).picture).toBe('none');
  });
});

function requester(answer: unknown = {}) {
  return { request: vi.fn(async () => answer) } as unknown as { request: ReturnType<typeof vi.fn> } & Parameters<typeof requestMove>[0];
}

describe('the calls', () => {
  it('asks the new server for a move', async () => {
    const a = requester({ move: { id: 'mvi_1' }, ticket: 'bmt_x' });
    expect(await requestMove(a, MOVES, 'old.test')).toEqual({ id: 'mvi_1', ticket: 'bmt_x' });
    expect(a.request).toHaveBeenCalledWith('POST', MOVES.requests_endpoint, { from: 'old.test' });
    await expect(requestMove(requester({}), MOVES, 'old.test')).rejects.toMatchObject({ code: 'unknown' });
    await expect(requestMove(a, { ...MOVES, in: false }, 'old.test')).rejects.toMatchObject({ code: 'moves_off' });
    await expect(requestMove(a, { in: true, out: true }, 'old.test')).rejects.toMatchObject({ code: 'unsupported' });
  });

  it('sends from the old server with the ticket and the choice', async () => {
    const moved = { moved_to: 'bob@new.test', domain: 'new.test', old_account: 'delete', moved_at: 'x', delete_after: 'y' };
    const a = requester({ moved });
    const data: MoveData = { profile: {} };
    expect(await sendMove(a, MOVES, { to: 'new.test', ticket: 'bmt_x', oldAccount: 'delete', data })).toEqual(moved);
    expect(a.request).toHaveBeenCalledWith('POST', MOVES.move_endpoint, { to: 'new.test', ticket: 'bmt_x', old_account: 'delete', data });
    await expect(sendMove(requester({}), MOVES, { to: 'n', ticket: 't', oldAccount: 'pointer', data })).rejects.toMatchObject({ code: 'unknown' });
    await expect(sendMove(a, { ...MOVES, out: false }, { to: 'n', ticket: 't', oldAccount: 'pointer', data, fromName: 'old.test' }))
      .rejects.toThrow("old.test doesn't let accounts move");
    const refused = { request: vi.fn(async () => { throw new AuthError('move_refused', 'new.test refused the move: nope', 502); }) };
    await expect(sendMove(refused, MOVES, { to: 'n', ticket: 't', oldAccount: 'pointer', data })).rejects.toMatchObject({ code: 'refused', status: 502 });
  });

  it('reads the import, exports and imports files', async () => {
    const a = requester({ id: 'mvi_1', status: 'completed' });
    await getMoveImport(a, MOVES, 'mvi 1');
    expect(a.request).toHaveBeenCalledWith('GET', `${MOVES.requests_endpoint}/mvi%201`);
    const e = requester(file());
    expect((await exportMove(e, MOVES, 'new.test', { profile: {} })).bundle).toBe('a.b.c');
    expect(e.request).toHaveBeenCalledWith('POST', MOVES.export_endpoint, { to: 'new.test', data: { profile: {} } });
    await expect(exportMove(requester({ nope: 1 }), MOVES, 'new.test', { profile: {} })).rejects.toMatchObject({ code: 'bad_file' });
    await expect(exportMove(e, { ...MOVES, out: false }, 'new.test', { profile: {} })).rejects.toMatchObject({ code: 'moves_off' });
    const i = requester({ id: 'mvi_2' });
    await importMove(i, MOVES, file());
    expect(i.request).toHaveBeenCalledWith('POST', MOVES.import_endpoint, { bundle: 'a.b.c' });
    await expect(importMove(i, undefined, file())).rejects.toMatchObject({ code: 'moves_off' });
  });

  it('reads and changes the pointer', async () => {
    const a = requester({ moved: { moved_to: 'bob@new.test' }, moved_from: null });
    expect(await getMoveState(a)).toEqual({ moved: { moved_to: 'bob@new.test' }, moved_from: null });
    const old = { request: vi.fn(async () => { throw new AuthError('http_404', 'Not Found', 404); }) };
    expect(await getMoveState(old)).toEqual({ moved: null, moved_from: null });
    const down = { request: vi.fn(async () => { throw new AuthError('network', 'offline', 0); }) };
    await expect(getMoveState(down)).rejects.toMatchObject({ code: 'network' });
    const p = requester({ moved: { old_account: 'keep' } });
    expect(await setOldAccount(p, 'keep')).toEqual({ old_account: 'keep' });
    expect(p.request).toHaveBeenCalledWith('PATCH', '/v1/me/move', { old_account: 'keep' });
    await undoMove(p);
    expect(p.request).toHaveBeenLastCalledWith('DELETE', '/v1/me/move');
    await expect(setOldAccount(down, 'keep')).rejects.toBeInstanceOf(MoveError);
    await expect(undoMove(down)).rejects.toBeInstanceOf(MoveError);
  });
});

describe('errors', () => {
  it('maps server codes and says what happened', () => {
    expect(toMoveError(new AuthError('domain_not_trusted', 'this server only works with verified servers', 403)).code).toBe('not_trusted');
    expect(toMoveError(new AuthError('weird', 'x', 401)).code).toBe('signed_out');
    expect(toMoveError(new AuthError('weird', 'x', 405)).code).toBe('unsupported');
    expect(toMoveError(new AuthError('weird', 'x', 500)).code).toBe('unknown');
    expect(toMoveError('boom').message).toBe('boom');
    const c = { from: 'old.test', to: 'new.test' };
    expect(describeMoveError(new AuthError('domain_not_trusted', 'this server only works with verified servers', 403), c))
      .toBe('This server only works with verified servers.');
    expect(describeMoveError(new MoveError('refused', ''), c)).toBe("old.test and new.test can't move accounts between them.");
    for (const [code, text] of [
      ['already_moved', 'already moved'], ['account_moved', 'already moved to another server'], ['bad_ticket', 'expired'],
      ['expired', 'expired'], ['bad_bundle', "new.test couldn't verify"], ['replayed', 'already used'], ['unsupported', "old.test can't move"],
      ['same_server', "That's new.test"], ['federated_account', 'account of the server itself'], ['signed_out', 'Sign in again'],
      ['rate_limited', 'Too many'], ['bad_file', "isn't a Boson move file"], ['network', "Couldn't reach"], ['unknown', "didn't work"],
    ] as const) {
      expect(describeMoveError(new MoveError(code, ''), c)).toContain(text);
    }
    expect(describeMoveError(new MoveError('unknown', 'boom.'))).toBe("The move didn't work: boom.");
  });
});

describe('move files', () => {
  it('checks the file', () => {
    expect(parseMoveFile(JSON.stringify(file()))).toMatchObject({ from: 'alice@old.test', bundle: 'a.b.c' });
    expect(parseMoveFile(JSON.stringify({ format: 'boson-move', version: 1, bundle: 'a.b.c' }))).toMatchObject({ from: '', to: '' });
    for (const bad of ['nope', '{}', JSON.stringify(file({ bundle: 'xyz' })), JSON.stringify({ ...file(), version: 2 }), 'x'.repeat(700_000)]) {
      expect(() => parseMoveFile(bad)).toThrow(MoveError);
    }
    expect(() => parseMoveFile(JSON.stringify(file({ expires_at: '2020-01-01T00:00:00Z' })))).toThrow('expired');
    expect(moveFileName(file())).toBe('alice@old.test.boson-move.json');
    expect(moveFileName(file({ from: '' }))).toBe('account.boson-move.json');
  });
});
