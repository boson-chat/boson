import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiRequest, ApiResponse } from '../../shared/http/transport';
import type { AuthService, Session } from '../auth/auth.service';
import type { DirectoryService } from '../directory/directory.service';
import type { ApplyTarget } from './account-move';
import { createMoveFlow, exportMoveFile } from './move-flow';
import type { NetworkAccounts, NetworkLink } from './network-accounts';

const NEW = 'https://auth.new.test';
const OLD = 'https://auth.old.test';

function moves(base: string) {
  return {
    version: 1, in: true, out: true,
    requests_endpoint: `${base}/v1/federation/move-requests`, inbox: `${base}/v1/federation/moves/inbox`,
    import_endpoint: `${base}/v1/federation/moves/import`, move_endpoint: `${base}/v1/federation/moves`,
    export_endpoint: `${base}/v1/federation/moves/export`,
  };
}

function fedBlock(base: string, domain: string, over: Record<string, unknown> = {}) {
  return { version: 1, issuer: base, accepts: 'open', domain, moves: { ...moves(base), ...over } };
}

const session = (username: string, extra: Partial<Session> = {}): Session => ({
  access_token: 't', expires_at: Date.now() + 60_000, refresh_token: 'r', session_id: 's',
  user: { id: `usr_${username}`, username, email: null, email_verified: false, role: 'user', user_metadata: {} }, ...extra,
});

const json = (status: number, v: unknown): ApiResponse => ({ status, ok: status >= 200 && status < 300, statusText: String(status), text: JSON.stringify(v) });

function setup(o: { oldSession?: Session | null; signIn?: 'signed-in' | 'cancel'; oldFed?: Record<string, unknown>; main?: boolean; mainMoves?: Record<string, unknown> } = {}) {
  const newAuth = {
    request: vi.fn(async (method: string, path: string, body?: unknown) => {
      if (method === 'POST' && path.endsWith('/move-requests')) return { move: { id: 'mvi_1' }, ticket: 'bmt_t', from: body };
      if (method === 'GET' && path.endsWith('/move-requests/mvi_1')) {
        return { id: 'mvi_1', status: 'completed', identity: 'alice@old.test', data: { profile: { display_name: 'Alice' }, networks: [{ name: 'LAN', hostname: 'lan.test', port: 6697, tls: true }] } };
      }
      if (method === 'POST' && path.endsWith('/moves/import')) return { id: 'mvi_2', status: 'completed', identity: 'carol@old.test', data: { profile: {} } };
      throw new Error(`unexpected ${method} ${path}`);
    }),
  };
  const oldAuth = {
    request: vi.fn(async () => ({ moved: { moved_to: 'bob@new.test', domain: 'new.test', old_account: 'pointer', moved_at: 'now', delete_after: null } })),
    getToken: vi.fn(async () => 'old-token'),
    tokenRejected: vi.fn(async () => null),
  };
  let oldSession: Session | null = o.oldSession === undefined ? session('alice') : o.oldSession;
  const link: NetworkLink = { host: 'irc.old.test', authUrl: OLD, main: false };
  const accounts = {
    canResolve: true,
    mainNetworkLink: vi.fn(async () => ({
      host: 'irc.new.test', authUrl: NEW, main: true,
      federation: { version: 1, issuer: NEW, accepts: 'open', domain: 'new.test', moves: { ...moves(NEW), in: true, out: true, ...o.mainMoves } },
    })),
    resolve: vi.fn(async (address: string) => ({
      host: address, domain: 'old.test', irc: { host: 'irc.old.test', port: 6697, tls: true }, authUrl: OLD, main: !!o.main,
      federation: fedBlock(OLD, 'old.test', o.oldFed),
    })),
    nameFor: vi.fn((_u: string, fallback: string) => `Old (${fallback})`),
    discover: vi.fn(async () => link),
    sessionFor: vi.fn(() => oldSession),
    promptSignIn: vi.fn(async () => {
      if (o.signIn === 'signed-in') oldSession = session('alice');
      return o.signIn ?? 'cancel';
    }),
    service: vi.fn(() => oldAuth),
  } as unknown as NetworkAccounts;
  const applied: unknown[] = [];
  const target = {
    directory: { getMe: async () => null, uploadAvatar: async () => ({}) as never, putSavedSession: async () => {} },
    loadSession: () => null, saveSession: () => {}, collectPrefs: () => ({ updatedAt: 0, values: {} }), applyPrefs: () => {},
    localServers: () => [], addLocalServer: (n: { name: string }) => { applied.push(n); return { ...n, id: 'local-1' }; },
    fetchImage: async () => new Blob(), now: () => 1,
  } as unknown as ApplyTarget;
  const flow = createMoveFlow({ auth: newAuth as unknown as AuthService, directory: {} as DirectoryService, accounts, target });
  return { flow, newAuth, oldAuth, accounts, applied };
}

let api: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('boson:local-servers:v1', JSON.stringify([{ id: 'local-z', name: 'Z', hostname: 'z.test', port: 6697, tls: true }]));
  // The old server's API (api.old.test), through the shell's proxy.
  api = vi.fn(async (req: ApiRequest): Promise<ApiResponse> => {
    expect(req.headers?.Authorization).toBe('Bearer old-token');
    if (req.url === 'https://api.old.test/me') return json(200, { id: 'u', handle: 'alice', display_name: 'Alice Old', avatar_url: 'https://cdn.old.test/a.png' });
    if (req.url === 'https://api.old.test/me/session') {
      return json(200, { payload: { servers: [{ server: { id: 's1', name: 'Old', hostname: 'irc.old.test', port: 6697, tls: true }, channels: ['#a', '#b'], activeChannel: '#a' }], activeServerId: 's1' } });
    }
    return json(404, {});
  });
  (window as { bosonApi?: unknown }).bosonApi = { fetch: api };
});
afterEach(() => { delete (window as { bosonApi?: unknown }).bosonApi; localStorage.clear(); });

describe('createMoveFlow', () => {
  it('moves an account in: request here, consent there, apply here', async () => {
    const s = setup();
    expect(await s.flow.ready).toBe(true);
    expect(s.flow.domain).toBe('new.test');
    const old = await s.flow.start('Old.test');
    expect(old).toEqual({
      domain: 'old.test', name: 'Old (old.test)', identity: 'alice@old.test',
      summary: { displayName: 'Alice Old', picture: true, servers: 1, channels: 2, networks: 1, settings: false },
    });
    expect(s.newAuth.request).toHaveBeenCalledWith('POST', `${NEW}/v1/federation/move-requests`, { from: 'old.test' });
    expect(s.accounts.promptSignIn).not.toHaveBeenCalled();
    const r = await s.flow.send('keep');
    const sent = s.oldAuth.request.mock.calls[0] as unknown as [string, string, { to: string; ticket: string; old_account: string; data: { networks: unknown[] } }];
    expect(sent[0]).toBe('POST');
    expect(sent[1]).toBe(`${OLD}/v1/federation/moves`);
    expect(sent[2]).toMatchObject({ to: 'new.test', ticket: 'bmt_t', old_account: 'keep' });
    expect(sent[2].data.networks).toEqual([{ name: 'Z', hostname: 'z.test', port: 6697, tls: true }]);
    expect(r.identity).toBe('bob@new.test');
    // What this server validated is what gets applied.
    expect(r.report.networksAdded).toBe(1);
    expect(s.applied).toEqual([{ name: 'LAN', hostname: 'lan.test', port: 6697, tls: true }]);
    // Sent once: a second send needs a new start.
    await expect(s.flow.send('keep')).rejects.toMatchObject({ code: 'expired' });
  });

  it('signs in to the old server when needed, and stops when the user cancels', async () => {
    const s = setup({ oldSession: null, signIn: 'signed-in' });
    await s.flow.start('old.test');
    expect(s.accounts.promptSignIn).toHaveBeenCalledWith(expect.objectContaining({ reason: 'manage', allowGuest: false }));
    const c = setup({ oldSession: null, signIn: 'cancel' });
    await expect(c.flow.start('old.test')).rejects.toMatchObject({ code: 'signed_out' });
  });

  it('refuses what can not move', async () => {
    await expect(setup({ main: true }).flow.start('new.test')).rejects.toMatchObject({ code: 'same_server' });
    await expect(setup({ oldFed: { out: false } }).flow.start('old.test')).rejects.toMatchObject({ code: 'unsupported' });
    await expect(setup({ oldSession: session('alice', { federated: { identity: 'a@b.c', handle: 'a', homeAuthUrl: 'x', homeDomain: 'b.c' } }) })
      .flow.start('old.test')).rejects.toMatchObject({ code: 'federated_account' });
    await expect(setup({ mainMoves: { in: false } }).flow.start('old.test')).rejects.toMatchObject({ code: 'moves_off' });
    const bad = setup();
    (bad.accounts.resolve as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ host: 'x', error: 'no-boson-json' });
    await expect(bad.flow.start('x.test')).rejects.toMatchObject({ code: 'unsupported' });
  });

  it('imports a move file', async () => {
    const s = setup();
    const f = s.flow.readFile(JSON.stringify({ format: 'boson-move', version: 1, from: 'carol@old.test', to: 'new.test', bundle: 'a.b.c' }));
    const r = await s.flow.importFile(f);
    expect(r.identity).toBe('carol@old.test');
    expect(s.newAuth.request).toHaveBeenCalledWith('POST', `${NEW}/v1/federation/moves/import`, { bundle: 'a.b.c' });
  });
});

describe('exportMoveFile', () => {
  it('collects this account, asks for the file and saves it', async () => {
    const auth = { request: vi.fn(async () => ({ format: 'boson-move', version: 1, from: 'bob@new.test', to: 'other.test', bundle: 'x.y.z', expires_at: '' })) };
    const directory = { getMe: async () => ({ display_name: 'Bob' }), getSavedSession: async () => null } as unknown as DirectoryService;
    const accounts = { mainNetworkLink: async () => ({ federation: { version: 1, issuer: NEW, accepts: 'open', moves: moves(NEW) } }) } as unknown as NetworkAccounts;
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    URL.createObjectURL ??= () => 'blob:x';
    URL.revokeObjectURL ??= () => {};
    const f = await exportMoveFile({ auth: auth as unknown as AuthService, directory, accounts }, 'other.test');
    expect(f.bundle).toBe('x.y.z');
    expect(auth.request).toHaveBeenCalledWith('POST', `${NEW}/v1/federation/moves/export`, expect.objectContaining({ to: 'other.test' }));
    expect(click).toHaveBeenCalled();
    click.mockRestore();
  });
});
