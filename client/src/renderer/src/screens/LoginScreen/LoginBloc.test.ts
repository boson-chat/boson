import { describe, it, expect, vi, beforeEach } from 'vitest';
import { LoginBloc, type LoginState } from './LoginBloc';
import { AuthError, type AuthService, type SSOBridge } from '../../modules/auth';
import type { DirectoryService } from '../../modules/directory';
import type { IdentityService } from '../../modules/identity';
import { HttpError } from '../../shared/http/http.client';

// Test doubles: fake services with mocked-out methods that the bloc exercises.
// We deliberately type them as the public service interfaces so the bloc sees
// the same shape it would in production.

function buildFakeAuth(overrides: Partial<AuthService> = {}): AuthService {
  const base = {
    signIn: vi.fn(async () => {}),
    signUp: vi.fn(async () => ({ verificationRequired: true })),
    resendVerification: vi.fn(async () => {}),
    requestPasswordReset: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    getToken: vi.fn(async () => 'jwt'),
    getState: vi.fn(() => ({ session: null, loading: false, error: null })),
    subscribe: vi.fn(() => () => {}),
    init: vi.fn(async () => {}),
    markFatal: vi.fn(),
  };
  return { ...base, ...overrides } as unknown as AuthService;
}

function buildFakeDirectory(overrides: Partial<DirectoryService> = {}): DirectoryService {
  const base = {
    listServers: vi.fn(async () => []),
    getMe: vi.fn(async () => null),
    setupMe: vi.fn(async () => ({ id: 'u', handle: 'x', is_discoverable: true, encrypted_user_secret: '', created_at: '' })),
    deleteMe: vi.fn(async () => {}),
  } as unknown as DirectoryService;
  return { ...base, ...overrides } as DirectoryService;
}

function buildFakeIdentity(overrides: Partial<IdentityService> = {}): IdentityService {
  const base = {
    isUnlocked: vi.fn(() => false),
    getState: vi.fn(() => ({ status: 'locked' as const })),
    subscribe: vi.fn(() => () => {}),
    initializeForNewUser: vi.fn(async () => 'pending-blob-b64'),
    unlock: vi.fn(async () => {}),
    saslPasswordForServer: vi.fn(async () => 'pw'),
    lock: vi.fn(),
    getPendingEncrypted: vi.fn(() => null),
    clearPendingEncrypted: vi.fn(),
    persist: vi.fn(async () => true),
    restoreFromStorage: vi.fn(async () => false),
    clearStorage: vi.fn(async () => {}),
  } as unknown as IdentityService;
  return { ...base, ...overrides } as IdentityService;
}

interface Harness {
  auth: AuthService;
  directory: DirectoryService;
  identity: IdentityService;
  bloc: LoginBloc;
}

function buildBloc(opts: {
  auth?: Partial<AuthService>;
  directory?: Partial<DirectoryService>;
  identity?: Partial<IdentityService>;
  sso?: SSOBridge | null;
} = {}): Harness {
  const auth = buildFakeAuth(opts.auth);
  const directory = buildFakeDirectory(opts.directory);
  const identity = buildFakeIdentity(opts.identity);
  const bloc = new LoginBloc({ auth, directory, identity, sso: opts.sso ?? null });
  return { auth, directory, identity, bloc };
}

describe('LoginBloc', () => {
  describe('initial state', () => {
    it('starts in login mode with empty fields and no errors', () => {
      const { bloc } = buildBloc();
      const s = bloc.getState();
      expect(s).toEqual<LoginState>({
        mode: 'login',
        login: '',
        username: '',
        email: '',
        password: '',
        confirmPassword: '',
        inviteCode: '',
        inviteRequired: false,
        busy: false,
        error: null,
        unrecoverable: null,
        recoverable: null,
        awaitingConfirmation: null,
        forgotOpen: false,
        notice: null,
        ssoProviders: [],
        ssoPending: null,
        ssoResetting: false,
        passwordResets: [],
        ssoHint: null,
        identityPrompt: null,
        fieldErrors: {},
      });
    });

    it('subscribe fires immediately with the current state', () => {
      const { bloc } = buildBloc();
      const seen: LoginState[] = [];
      bloc.subscribe((s) => seen.push(s));
      expect(seen).toHaveLength(1);
      expect(seen[0]?.mode).toBe('login');
    });

    it('subscribe returns an unsubscriber that stops further callbacks', () => {
      const { bloc } = buildBloc();
      const fn = vi.fn();
      const off = bloc.subscribe(fn);
      fn.mockClear();
      off();
      bloc.setEmail('a@b');
      expect(fn).not.toHaveBeenCalled();
    });
  });

  describe('field setters', () => {
    it('setEmail updates state and notifies', () => {
      const { bloc } = buildBloc();
      const fn = vi.fn();
      bloc.subscribe(fn);
      fn.mockClear();
      bloc.setEmail('alice@test.dev');
      expect(bloc.getState().email).toBe('alice@test.dev');
      expect(fn).toHaveBeenCalledOnce();
    });

    it('setPassword updates state', () => {
      const { bloc } = buildBloc();
      bloc.setPassword('secret');
      expect(bloc.getState().password).toBe('secret');
    });

    it('setConfirmPassword updates state', () => {
      const { bloc } = buildBloc();
      bloc.setConfirmPassword('secret');
      expect(bloc.getState().confirmPassword).toBe('secret');
    });

    it('setMode switches mode and clears any prior error', () => {
      const { bloc } = buildBloc();
      // Seed an error via a failed signIn so we can verify setMode wipes it.
      (bloc as unknown as { state: LoginState }).state = {
        ...bloc.getState(),
        error: 'stale error',
      };
      bloc.setMode('signup');
      expect(bloc.getState().mode).toBe('signup');
      expect(bloc.getState().error).toBeNull();
    });

    it('repeated setEmail with the same value is a no-op (no notification)', () => {
      const { bloc } = buildBloc();
      bloc.setEmail('a@b');
      const fn = vi.fn();
      bloc.subscribe(fn);
      fn.mockClear();
      bloc.setEmail('a@b');
      expect(fn).not.toHaveBeenCalled();
    });
  });

  describe('signIn', () => {
    it('success path with no /me row initializes a new identity', async () => {
      const { bloc, auth, directory, identity } = buildBloc({
        directory: { getMe: vi.fn(async () => null) } as Partial<DirectoryService>,
      });
      bloc.setLogin('alice@test.dev');
      bloc.setPassword('secret123');
      await bloc.signIn();

      expect(auth.signIn).toHaveBeenCalledWith('alice@test.dev', 'secret123');
      expect(directory.getMe).toHaveBeenCalled();
      expect(identity.initializeForNewUser).toHaveBeenCalledWith('secret123');
      const s = bloc.getState();
      expect(s.busy).toBe(false);
      expect(s.error).toBeNull();
    });

    it('success path with an existing /me row unlocks the identity', async () => {
      const me = { id: 'u', handle: 'alice', is_discoverable: true, encrypted_user_secret: 'stored-b64', created_at: '' };
      const { bloc, identity } = buildBloc({
        directory: { getMe: vi.fn(async () => me) } as Partial<DirectoryService>,
      });
      bloc.setLogin('alice@test.dev');
      bloc.setPassword('secret123');
      await bloc.signIn();

      expect(identity.unlock).toHaveBeenCalledWith('secret123', 'stored-b64');
      expect(identity.initializeForNewUser).not.toHaveBeenCalled();
      expect(bloc.getState().busy).toBe(false);
      expect(bloc.getState().error).toBeNull();
    });

    it('treats getMe 404 (HttpError) as needs-setup and initializes a new identity', async () => {
      const getMe = vi.fn(async () => { throw new HttpError(404, 'needs_setup'); });
      const { bloc, identity } = buildBloc({
        directory: { getMe } as Partial<DirectoryService>,
      });
      bloc.setLogin('alice@test.dev');
      bloc.setPassword('pw');
      await bloc.signIn();

      expect(identity.initializeForNewUser).toHaveBeenCalledWith('pw');
      expect(bloc.getState().error).toBeNull();
    });

    it('a non-404 HttpError from getMe propagates to the error field', async () => {
      const getMe = vi.fn(async () => { throw new HttpError(500, 'internal'); });
      const { bloc, identity } = buildBloc({
        directory: { getMe } as Partial<DirectoryService>,
      });
      bloc.setLogin('alice@test.dev');
      bloc.setPassword('pw');
      await bloc.signIn();

      expect(identity.initializeForNewUser).not.toHaveBeenCalled();
      expect(bloc.getState().error).toBe('internal');
      expect(bloc.getState().busy).toBe(false);
    });

    it('"blob too short" unlock error surfaces the unrecoverable + Start-fresh state', async () => {
      const me = { id: 'u', handle: 'alice', is_discoverable: true, encrypted_user_secret: 'YWJjZA==', created_at: '' };
      const unlock = vi.fn(async () => { throw new Error('encrypted_user_secret: blob too short'); });
      const { bloc } = buildBloc({
        directory: { getMe: vi.fn(async () => me) } as Partial<DirectoryService>,
        identity: { unlock } as Partial<IdentityService>,
      });
      bloc.setLogin('alice@test.dev');
      bloc.setPassword('pw');
      await bloc.signIn();

      const s = bloc.getState();
      expect(s.unrecoverable).toContain('blob too short');
      expect(s.error).toMatch(/Start fresh to recreate it/);
      expect(s.busy).toBe(false);
    });

    it('non-blob-too-short unlock error sets a friendly error WITHOUT unrecoverable', async () => {
      const me = { id: 'u', handle: 'alice', is_discoverable: true, encrypted_user_secret: 'longblob', created_at: '' };
      const unlock = vi.fn(async () => { throw new Error('OperationError: decrypt failed'); });
      const { bloc } = buildBloc({
        directory: { getMe: vi.fn(async () => me) } as Partial<DirectoryService>,
        identity: { unlock } as Partial<IdentityService>,
      });
      bloc.setLogin('alice@test.dev');
      bloc.setPassword('wrong');
      await bloc.signIn();

      const s = bloc.getState();
      expect(s.unrecoverable).toBeNull();
      expect(s.error).toMatch(/Couldn't decrypt your identity key/);
      expect(s.busy).toBe(false);
    });

    it('auth.signIn rejection surfaces the error and clears busy', async () => {
      const { bloc } = buildBloc({
        auth: { signIn: vi.fn(async () => { throw new Error('Invalid login credentials'); }) } as Partial<AuthService>,
      });
      bloc.setLogin('a@b');
      bloc.setPassword('wrong');
      await bloc.signIn();

      const s = bloc.getState();
      expect(s.error).toBe('Invalid login credentials');
      expect(s.busy).toBe(false);
    });

    it('flips busy=true mid-flight and back to false on completion', async () => {
      let resolveSignIn: () => void = () => {};
      const signIn = vi.fn(() => new Promise<void>((res) => { resolveSignIn = res; }));
      const { bloc } = buildBloc({ auth: { signIn } as Partial<AuthService> });

      bloc.setLogin('a@b');
      bloc.setPassword('pw');
      const p = bloc.signIn();
      // busy should be true while signIn is pending.
      expect(bloc.getState().busy).toBe(true);
      resolveSignIn();
      await p;
      expect(bloc.getState().busy).toBe(false);
    });
  });

  describe('signUp', () => {
    const fill = (bloc: LoginBloc, pw = 'secret456789'): void => {
      bloc.setMode('signup');
      bloc.setUsername('bob');
      bloc.setEmail('bob@test.dev');
      bloc.setPassword(pw);
      bloc.setConfirmPassword(pw);
    };

    it('happy path calls auth.signUp and parks in awaitingConfirmation', async () => {
      const { bloc, auth, identity } = buildBloc();
      fill(bloc);
      await bloc.signUp();

      expect(auth.signUp).toHaveBeenCalledWith({ username: 'bob', email: 'bob@test.dev', password: 'secret456789' });
      // Identity is intentionally NOT initialized here — there's no
      // session until the email is verified and the user signs in. That
      // first sign-in mints the identity.
      expect(identity.initializeForNewUser).not.toHaveBeenCalled();
      expect(bloc.getState().busy).toBe(false);
      expect(bloc.getState().error).toBeNull();
      expect(bloc.getState().fieldErrors).toEqual({});
      expect(bloc.getState().awaitingConfirmation).toBe('bob@test.dev');
      // Continue will sign in by username.
      expect(bloc.getState().login).toBe('bob');
    });

    it('rejects an invalid username before calling the service, next to the field', async () => {
      const { bloc, auth } = buildBloc();
      fill(bloc);
      bloc.setUsername('9 lives');
      expect(bloc.usernameProblem()).toMatch(/letter/);
      await bloc.signUp();
      expect(auth.signUp).not.toHaveBeenCalled();
      expect(bloc.getState().fieldErrors.username).toMatch(/letter/);
      expect(bloc.getState().error).toBeNull();
    });

    it('checks each field when it is left, and clears the problem as it is fixed', () => {
      const { bloc } = buildBloc();
      bloc.setMode('signup');
      bloc.setEmail('bob@');
      bloc.blurField('email');
      expect(bloc.getState().fieldErrors.email).toMatch(/name@example.com/);
      bloc.setPassword('short');
      bloc.blurField('password');
      expect(bloc.getState().fieldErrors.password).toBe('Use at least 10 characters.');
      bloc.setPassword('long enough now');
      expect(bloc.getState().fieldErrors.password).toBeUndefined();
      bloc.setEmail('bob@test.dev');
      expect(bloc.getState().fieldErrors).toEqual({});
      // An empty field isn't flagged on blur.
      bloc.blurField('username');
      expect(bloc.getState().fieldErrors.username).toBeUndefined();
    });

    it('without verification (signUp signed in), creates the identity right away', async () => {
      const { bloc, identity } = buildBloc({
        auth: { signUp: vi.fn(async () => ({ verificationRequired: false })) } as Partial<AuthService>,
      });
      fill(bloc);
      await bloc.signUp();
      expect(identity.initializeForNewUser).toHaveBeenCalledWith('secret456789');
      expect(bloc.getState().awaitingConfirmation).toBeNull();
    });

    it('cancelAwaitingConfirmation clears the parked state without losing email', () => {
      const { bloc } = buildBloc();
      bloc.setUsername('bob');
      bloc.setEmail('bob@test.dev');
      // Manually seed the awaiting state — we want this test to
      // exercise cancel without depending on the signUp call shape.
      void bloc.signUp();
      bloc.cancelAwaitingConfirmation();
      expect(bloc.getState().awaitingConfirmation).toBeNull();
      expect(bloc.getState().email).toBe('bob@test.dev');
    });

    it("says Passwords don't match next to the confirm field", async () => {
      const { bloc, auth } = buildBloc();
      fill(bloc);
      bloc.setConfirmPassword('something else');
      await bloc.signUp();

      expect(auth.signUp).not.toHaveBeenCalled();
      expect(bloc.getState().fieldErrors.confirmPassword).toBe("Passwords don't match.");
    });

    it("puts the service's field refusals next to their fields, in the app's words", async () => {
      const cases: Array<[AuthError, string, RegExp]> = [
        [new AuthError('email_taken', 'email taken', 409), 'email', /already an account/],
        [new AuthError('username_taken', 'username taken', 409), 'username', /taken/],
        [new AuthError('weak_password', 'password must be at least 12 characters', 400), 'password', /^Use at least 12 characters\.$/],
      ];
      for (const [err, field, re] of cases) {
        const { bloc } = buildBloc({
          auth: { signUp: vi.fn(async () => { throw err; }) } as Partial<AuthService>,
        });
        fill(bloc);
        await bloc.signUp();
        expect(bloc.getState().fieldErrors[field as 'email']).toMatch(re);
        expect(bloc.getState().error).toBeNull();
        expect(bloc.getState().busy).toBe(false);
      }
    });

    it('other refusals show above the buttons', async () => {
      const { bloc } = buildBloc({
        auth: { signUp: vi.fn(async () => { throw new AuthError('registration_closed', 'closed', 403); }) } as Partial<AuthService>,
      });
      fill(bloc);
      await bloc.signUp();
      expect(bloc.getState().error).toMatch(/closed/);
    });
  });

  describe('startFresh', () => {
    it('calls directory.deleteMe and identity.initializeForNewUser with the held password', async () => {
      const deleteMe = vi.fn(async () => {});
      const initializeForNewUser = vi.fn(async () => 'new-blob');
      const { bloc } = buildBloc({
        directory: { deleteMe } as Partial<DirectoryService>,
        identity: { initializeForNewUser } as Partial<IdentityService>,
      });
      bloc.setPassword('pw');
      await bloc.startFresh();

      expect(deleteMe).toHaveBeenCalledOnce();
      expect(initializeForNewUser).toHaveBeenCalledWith('pw');
      expect(bloc.getState().busy).toBe(false);
      expect(bloc.getState().error).toBeNull();
    });

    it('keeps the unrecoverable flag visible on failure so the user can retry', async () => {
      const deleteMe = vi.fn(async () => { throw new Error('network down'); });
      const { bloc } = buildBloc({
        directory: { deleteMe } as Partial<DirectoryService>,
      });
      // Seed unrecoverable as if a prior unlock failed with "blob too short".
      (bloc as unknown as { state: LoginState }).state = {
        ...bloc.getState(),
        password: 'pw',
        unrecoverable: 'blob too short',
        error: 'prior message',
      };

      await bloc.startFresh();

      const s = bloc.getState();
      expect(s.error).toBe('network down');
      expect(s.unrecoverable).toBe('blob too short');
      expect(s.busy).toBe(false);
    });
  });

  describe('setMode resets errors', () => {
    beforeEach(() => { /* fresh bloc per-test via buildBloc() */ });

    it('clears error when switching from login to signup', async () => {
      const { bloc } = buildBloc({
        auth: { signIn: vi.fn(async () => { throw new Error('boom'); }) } as Partial<AuthService>,
      });
      bloc.setPassword('x');
      await bloc.signIn();
      expect(bloc.getState().error).toBe('boom');
      bloc.setMode('signup');
      expect(bloc.getState().error).toBeNull();
      expect(bloc.getState().mode).toBe('signup');
    });
  });
});

describe('LoginBloc — recovery code', () => {
  const meWithRecovery = {
    id: 'u', handle: 'alice', is_discoverable: true,
    encrypted_user_secret: 'pw-wrap', encrypted_user_secret_recovery: 'rec-wrap', created_at: '',
  };

  it('signIn surfaces the recovery path when the password wrap won\'t decrypt but a recovery wrap exists', async () => {
    const { bloc } = buildBloc({
      directory: { getMe: vi.fn(async () => meWithRecovery) } as Partial<DirectoryService>,
      identity: { unlock: vi.fn(async () => { throw new Error('wrong password'); }) } as Partial<IdentityService>,
    });
    bloc.setLogin('a@b.com');
    bloc.setPassword('new-pw');
    await bloc.signIn();
    expect(bloc.getState().recoverable).toBe('rec-wrap');
    expect(bloc.getState().error).toMatch(/recovery code/i);
  });

  it('recoverWithCode unlocks, re-wraps under the current password, and clears the recovery state', async () => {
    const unlockWithRecoveryCode = vi.fn(async () => {});
    const rewrapForNewPassword = vi.fn(async () => 'new-pw-wrap');
    const updateSecretWraps = vi.fn(async () => meWithRecovery);
    const { bloc } = buildBloc({
      directory: {
        getMe: vi.fn(async () => meWithRecovery),
        updateSecretWraps,
      } as Partial<DirectoryService>,
      identity: {
        unlock: vi.fn(async () => { throw new Error('wrong password'); }),
        unlockWithRecoveryCode,
        rewrapForNewPassword,
      } as Partial<IdentityService>,
    });
    bloc.setPassword('new-pw');
    await bloc.signIn();          // → recoverable set
    await bloc.recoverWithCode('abcd-ef5h');

    expect(unlockWithRecoveryCode).toHaveBeenCalledWith('abcd-ef5h', 'rec-wrap');
    expect(rewrapForNewPassword).toHaveBeenCalledWith('new-pw');
    expect(updateSecretWraps).toHaveBeenCalledWith({ passwordBlob: 'new-pw-wrap' });
    expect(bloc.getState().recoverable).toBeNull();
    expect(bloc.getState().error).toBeNull();
  });

  it('recoverWithCode surfaces an error and keeps the recovery prompt on a bad code', async () => {
    const { bloc } = buildBloc({
      directory: { getMe: vi.fn(async () => meWithRecovery) } as Partial<DirectoryService>,
      identity: {
        unlock: vi.fn(async () => { throw new Error('wrong password'); }),
        unlockWithRecoveryCode: vi.fn(async () => { throw new Error('tag mismatch'); }),
      } as Partial<IdentityService>,
    });
    await bloc.signIn();
    await bloc.recoverWithCode('wrong-code');
    expect(bloc.getState().error).toMatch(/rejected/i);
    expect(bloc.getState().recoverable).toBe('rec-wrap'); // prompt stays
  });
});

describe('LoginBloc — sign in with a provider', () => {
  const provider = { slug: 'dex', kind: 'oidc', display_name: 'Dex', start_url: 'https://auth.example/v1/sso/dex/start' };
  const session = { access_token: 'a', expires_at: 0, refresh_token: 'r', session_id: 's', user: { id: 'usr_1', username: 'ada', email: null, email_verified: false, role: 'user', user_metadata: {} } };

  function fakeSSO(result: { code?: string; error?: string; errorDescription?: string }): SSOBridge & { opened: string[] } {
    const opened: string[] = [];
    return {
      opened,
      begin: vi.fn(async () => ({ id: 'f1', redirectUri: 'http://127.0.0.1:5555/callback?s=xyz' })),
      wait: vi.fn(async () => result),
      cancel: vi.fn(async () => {}),
      open: vi.fn(async (u: string) => { opened.push(u); }),
    };
  }

  it('shows no providers where the app has no sign-in bridge (phones)', async () => {
    const config = vi.fn(async () => ({ sso_providers: [provider] }));
    const { bloc } = buildBloc({ auth: { config } as never, sso: null });
    await bloc.loadProviders();
    expect(bloc.getState().ssoProviders).toEqual([]);
    expect(bloc.getState().passwordResets).toEqual([]);
  });

  it('opens the browser with PKCE, exchanges the code and goes straight in: no passphrase for an existing key', async () => {
    const sso = fakeSSO({ code: 'bsc_1' });
    const exchangeSSOCode = vi.fn(async () => session);
    const getMe = vi.fn(async () => ({ encrypted_user_secret: 'blob' }));
    const { bloc, identity } = buildBloc({
      auth: { config: vi.fn(async () => ({ sso_providers: [provider] })), exchangeSSOCode, getState: () => ({ session, loading: false, error: null }) } as never,
      directory: { getMe } as never,
      sso,
    });
    await bloc.loadProviders();
    expect(bloc.getState().ssoProviders).toHaveLength(1);
    await bloc.signInWith('dex');
    const url = new URL(sso.opened[0]!);
    expect(url.origin + url.pathname).toBe(provider.start_url);
    expect(url.searchParams.get('return_to')).toBe('http://127.0.0.1:5555/callback?s=xyz');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    const challenge = url.searchParams.get('code_challenge')!;
    const [code, verifier, providerName] = (exchangeSSOCode.mock.calls[0] as unknown as [string, string, string]);
    expect(code).toBe('bsc_1');
    // The session is marked as an SSO one (AuthService keeps it).
    expect(providerName).toBe(provider.display_name);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    expect(btoa(String.fromCharCode(...digest)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')).toBe(challenge);
    // No "Unlock your identity key" gate: the key is tried from the
    // keychain, and otherwise asked for later, when something needs it.
    expect(identity.restoreFromStorage).toHaveBeenCalledWith('usr_1');
    expect(bloc.getState().identityPrompt).toBeNull();
    expect(bloc.getState().busy).toBe(false);
    expect(bloc.getState().ssoPending).toBeNull();
    expect(identity.unlock).not.toHaveBeenCalled();
    expect(getMe).not.toHaveBeenCalled();
  });

  it('skips the passphrase when the keychain has the key', async () => {
    const { bloc } = buildBloc({
      auth: { config: vi.fn(async () => ({ sso_providers: [provider] })), exchangeSSOCode: vi.fn(async () => session) } as never,
      identity: { restoreFromStorage: vi.fn(async () => true) } as never,
      sso: fakeSSO({ code: 'bsc_1' }),
    });
    await bloc.loadProviders();
    await bloc.signInWith('dex');
    expect(bloc.getState().identityPrompt).toBeNull();
    expect(bloc.getState().error).toBeNull();
  });

  it('a new account goes straight in too: no passphrase to pick', async () => {
    const { bloc, identity } = buildBloc({
      auth: { config: vi.fn(async () => ({ sso_providers: [provider] })), exchangeSSOCode: vi.fn(async () => session) } as never,
      sso: fakeSSO({ code: 'bsc_1' }),
    });
    await bloc.loadProviders();
    await bloc.signInWith('dex');
    expect(bloc.getState().identityPrompt).toBeNull();
    expect(bloc.getState().error).toBeNull();
    expect(identity.initializeForNewUser).not.toHaveBeenCalled();
  });

  it('a password sign-in to an account made without a key gives it one, stored with the account', async () => {
    const updateSecretWraps = vi.fn(async () => ({}));
    const { bloc, identity } = buildBloc({
      directory: { getMe: vi.fn(async () => ({ handle: 'ada', encrypted_user_secret: '' })), updateSecretWraps } as never,
    });
    bloc.setLogin('ada');
    bloc.setPassword('correct horse battery');
    await bloc.signIn();
    expect(identity.initializeForNewUser).toHaveBeenCalledWith('correct horse battery');
    expect(updateSecretWraps).toHaveBeenCalledWith({ passwordBlob: expect.any(String) });
    expect(bloc.getState().error).toBeNull();
  });

  it("shows the provider's error and nothing for a cancel", async () => {
    const h = buildBloc({
      auth: { config: vi.fn(async () => ({ sso_providers: [provider] })), exchangeSSOCode: vi.fn() } as never,
      sso: fakeSSO({ error: 'no_linked_account', errorDescription: 'x' }),
    });
    await h.bloc.loadProviders();
    await h.bloc.signInWith('dex');
    expect(h.bloc.getState().error).toMatch(/No Boson account is linked to that Dex account/);
    expect(h.bloc.getState().busy).toBe(false);

    const c = buildBloc({
      auth: { config: vi.fn(async () => ({ sso_providers: [provider] })) } as never,
      sso: fakeSSO({ error: 'cancelled' }),
    });
    await c.bloc.loadProviders();
    await c.bloc.signInWith('dex');
    expect(c.bloc.getState().error).toBeNull();
  });

  it('backing out of the passphrase signs out', async () => {
    const { bloc, auth } = buildBloc({
      auth: { getState: () => ({ session, loading: false, error: null }) } as never,
    });
    await bloc.resumeSignedIn();
    expect(bloc.getState().identityPrompt).toBe('create');
    await bloc.abandonIdentityPrompt();
    expect(auth.signOut).toHaveBeenCalled();
    expect(bloc.getState().identityPrompt).toBeNull();
  });
});

describe('LoginBloc — SSO accounts and passwords', () => {
  const session = { access_token: 'a', expires_at: 0, refresh_token: 'r', session_id: 's', user: { id: 'usr_1', username: 'ada', email: null, email_verified: false, role: 'user', user_metadata: {} } };
  // An OIDC provider whose reset is its own sign-in with reset=1, and one
  // with its own reset page.
  const oidc = {
    slug: 'dex', kind: 'oidc', display_name: 'Dex', start_url: 'https://auth.example.com/v1/sso/dex/start',
    password_reset_url: 'https://auth.example.com/v1/sso/dex/start?reset=1',
  };
  const saml = {
    slug: 'corp', kind: 'saml', display_name: 'Example Corp', start_url: 'https://auth.example.com/v1/sso/corp/start',
    password_reset_url: 'https://id.example/reset-password',
  };
  const plain = { slug: 'other', kind: 'saml', display_name: 'Other', start_url: 'https://auth.example.com/v1/sso/other/start' };

  function fakeSSO(result: { code?: string; error?: string }): SSOBridge & { opened: string[] } {
    const opened: string[] = [];
    return {
      opened,
      begin: vi.fn(async () => ({ id: 'f1', redirectUri: 'http://127.0.0.1:5555/callback?s=xyz' })),
      wait: vi.fn(async () => result),
      cancel: vi.fn(async () => {}),
      open: vi.fn(async (u: string) => { opened.push(u); }),
    };
  }

  it('lists the providers that say where to reset a password', async () => {
    const { bloc } = buildBloc({
      auth: { config: vi.fn(async () => ({ sso_providers: [oidc, saml, plain] })) } as never,
      sso: fakeSSO({}),
    });
    await bloc.loadProviders();
    const r = bloc.getState().passwordResets;
    expect(r.map((x) => [x.slug, x.kind])).toEqual([['dex', 'sso'], ['corp', 'external']]);
  });

  it('without a sign-in bridge (phones) offers only the external reset pages', async () => {
    const { bloc } = buildBloc({
      auth: { config: vi.fn(async () => ({ sso_providers: [oidc, saml] })) } as never,
      sso: null,
    });
    await bloc.loadProviders();
    expect(bloc.getState().passwordResets.map((x) => x.slug)).toEqual(['corp']);
  });

  it("opens the provider's own reset page in the browser and says what's next", async () => {
    const opened: string[] = [];
    const auth = buildFakeAuth({ config: vi.fn(async () => ({ sso_providers: [saml] })) } as never);
    const bloc = new LoginBloc({
      auth, directory: buildFakeDirectory(), identity: buildFakeIdentity(), sso: fakeSSO({}), openExternal: (u) => opened.push(u),
    });
    await bloc.loadProviders();
    bloc.openForgot();
    await bloc.resetPasswordAt('corp');
    expect(opened).toEqual(['https://id.example/reset-password']);
    expect(bloc.getState().forgotOpen).toBe(false);
    expect(bloc.getState().notice).toMatch(/Example Corp's page in your browser, then come back and use “Continue with Example Corp”/);
    expect(bloc.getState().busy).toBe(false);
  });

  it('runs the provider sign-in with reset=1 and ends signed in', async () => {
    const sso = fakeSSO({ code: 'bsc_1' });
    const exchangeSSOCode = vi.fn(async () => session);
    const { bloc, identity } = buildBloc({
      auth: { config: vi.fn(async () => ({ sso_providers: [oidc] })), exchangeSSOCode } as never,
      sso,
    });
    await bloc.loadProviders();
    bloc.openForgot();
    const p = bloc.resetPasswordAt('dex');
    expect(bloc.getState().ssoPending).toBe('dex');
    expect(bloc.getState().ssoResetting).toBe(true);
    expect(bloc.getState().forgotOpen).toBe(false);
    await p;
    const url = new URL(sso.opened[0]!);
    // The same start as "Continue with Dex", plus reset=1.
    expect(url.origin + url.pathname).toBe(oidc.start_url);
    expect(url.searchParams.get('reset')).toBe('1');
    expect(url.searchParams.get('return_to')).toBe('http://127.0.0.1:5555/callback?s=xyz');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(exchangeSSOCode).toHaveBeenCalledWith('bsc_1', expect.any(String), 'Dex');
    expect(identity.restoreFromStorage).toHaveBeenCalledWith('usr_1');
    expect(bloc.getState()).toMatchObject({ busy: false, ssoPending: null, ssoResetting: false, error: null });
  });

  it('a cancelled reset flow says nothing', async () => {
    const { bloc } = buildBloc({
      auth: { config: vi.fn(async () => ({ sso_providers: [oidc] })) } as never,
      sso: fakeSSO({ error: 'cancelled' }),
    });
    await bloc.loadProviders();
    await bloc.resetPasswordAt('dex');
    expect(bloc.getState()).toMatchObject({ busy: false, ssoPending: null, ssoResetting: false, error: null });
  });

  it('points a refused password sign-in at the provider buttons', async () => {
    const { bloc } = buildBloc({
      auth: {
        config: vi.fn(async () => ({ sso_providers: [oidc] })),
        signIn: vi.fn(async () => { throw new AuthError('invalid_credentials', 'nope', 401); }),
      } as never,
      sso: fakeSSO({}),
    });
    await bloc.loadProviders();
    bloc.setLogin('ada');
    bloc.setPassword('provider-password');
    await bloc.signIn();
    expect(bloc.getState().error).toBe('Wrong username, email or password.');
    expect(bloc.getState().ssoHint).toBe('Have a Dex account? Use the “Continue with Dex” button instead.');
    // Gone with the next try and on the other tab.
    bloc.setMode('signup');
    expect(bloc.getState().ssoHint).toBeNull();
  });

  it('lists several providers in one hint', async () => {
    const { bloc } = buildBloc({
      auth: {
        config: vi.fn(async () => ({ sso_providers: [saml, oidc, plain] })),
        signIn: vi.fn(async () => { throw new AuthError('invalid_credentials', 'nope', 401); }),
      } as never,
      sso: fakeSSO({}),
    });
    await bloc.loadProviders();
    await bloc.signIn();
    expect(bloc.getState().ssoHint).toBe('Have an Example Corp, Dex or Other account? Use its “Continue with …” button instead.');
  });

  it('gives no hint without provider buttons, or for other errors', async () => {
    const none = buildBloc({
      auth: { config: vi.fn(async () => ({ sso_providers: [] })), signIn: vi.fn(async () => { throw new AuthError('invalid_credentials', 'nope', 401); }) } as never,
      sso: fakeSSO({}),
    });
    await none.bloc.loadProviders();
    await none.bloc.signIn();
    expect(none.bloc.getState().ssoHint).toBeNull();

    const limited = buildBloc({
      auth: { config: vi.fn(async () => ({ sso_providers: [oidc] })), signIn: vi.fn(async () => { throw new AuthError('rate_limited', 'slow', 429); }) } as never,
      sso: fakeSSO({}),
    });
    await limited.bloc.loadProviders();
    await limited.bloc.signIn();
    expect(limited.bloc.getState().ssoHint).toBeNull();
  });
});
