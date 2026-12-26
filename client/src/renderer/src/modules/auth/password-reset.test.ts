import { describe, it, expect, vi } from 'vitest';
import { AuthService, type LinkedIdentities, type SSOProvider } from './auth.service';
import type { ApiRequest, ApiResponse } from '../../shared/http/transport';
import {
  identityPasswordResets, listNames, passwordResetFor, providerAccountHint, providerPasswordResets, startPasswordReset,
} from './password-reset';
import type { SSOBridge } from './sso';

const START = 'https://auth.example.com/v1/sso/dex/start';
const dex: SSOProvider = { slug: 'dex', kind: 'oidc', display_name: 'Dex', start_url: START, password_reset_url: `${START}?reset=1` };
const corp: SSOProvider = {
  slug: 'corp', kind: 'saml', display_name: 'Example Corp', start_url: 'https://auth.example.com/v1/sso/corp/start',
  password_reset_url: 'https://id.example/account/password',
};
const none: SSOProvider = { slug: 'plain', kind: 'saml', display_name: 'Plain', start_url: 'https://auth.example.com/v1/sso/plain/start' };

function bridge(): SSOBridge & { opened: string[] } {
  const opened: string[] = [];
  return {
    opened,
    begin: vi.fn(async () => ({ id: 'f', redirectUri: 'http://127.0.0.1:1/callback?s=1' })),
    wait: vi.fn(async () => ({ code: 'bsc_1' })),
    cancel: vi.fn(async () => {}),
    open: vi.fn(async (u: string) => { opened.push(u); }),
  };
}

function identity(slug: string, reset?: string): LinkedIdentities['identities'][number] {
  return {
    id: `uid_${slug}`, provider_id: `idp_${slug}`, provider_slug: slug, provider_kind: 'oidc', provider_display_name: slug.toUpperCase(),
    subject: 's', email: 'ada@example.com', created_at: '2026-01-01', last_login_at: null,
    ...(reset ? { password_reset_url: reset } : {}),
  };
}

describe('passwordResetFor', () => {
  it("is the provider's sign-in when the URL is its start_url with reset=1", () => {
    const r = passwordResetFor(dex);
    expect(r).toEqual({ kind: 'sso', slug: 'dex', name: 'Dex', provider: { ...dex, start_url: `${START}?reset=1` } });
  });

  it("is the provider's own page otherwise", () => {
    expect(passwordResetFor(corp)).toEqual({ kind: 'external', slug: 'corp', name: 'Example Corp', url: 'https://id.example/account/password' });
  });

  it('is nothing without a URL, or for one that is not a web address', () => {
    expect(passwordResetFor(none)).toBeNull();
    expect(passwordResetFor({ ...corp, password_reset_url: 'javascript:alert(1)' })).toBeNull();
    expect(passwordResetFor({ ...corp, password_reset_url: 'not a url' })).toBeNull();
  });

  it("takes an identity's URL, matched to its provider", () => {
    expect(passwordResetFor(dex, `${START}?reset=1`)?.kind).toBe('sso');
    expect(passwordResetFor(dex, 'https://id.example/reset')?.kind).toBe('external');
  });

  it("without the provider, a reset=1 URL is still the auth service's sign-in", () => {
    const r = passwordResetFor(undefined, `${START}?reset=1`, { slug: 'dex', kind: 'oidc', name: 'Dex' });
    expect(r).toMatchObject({ kind: 'sso', slug: 'dex', name: 'Dex', provider: { slug: 'dex', start_url: `${START}?reset=1` } });
    expect(passwordResetFor(undefined, 'https://id.example/reset', { slug: 'x' })?.kind).toBe('external');
  });
});

describe('providerPasswordResets', () => {
  it('offers the provider flow only where a sign-in can run', () => {
    expect(providerPasswordResets([dex, corp, none], bridge()).map((r) => r.slug)).toEqual(['dex', 'corp']);
    expect(providerPasswordResets([dex, corp, none], null).map((r) => r.slug)).toEqual(['corp']);
  });
});

describe('identityPasswordResets', () => {
  it("lists a passwordless account's providers that say where, once each", () => {
    const data: LinkedIdentities = {
      has_password: false,
      identities: [identity('dex', `${START}?reset=1`), identity('dex', `${START}?reset=1`), identity('corp', 'https://id.example/account/password'), identity('plain')],
    };
    const r = identityPasswordResets(data, [dex, corp, none], bridge());
    expect(r.map((x) => [x.slug, x.kind, x.name])).toEqual([['dex', 'sso', 'Dex'], ['corp', 'external', 'Example Corp']]);
    expect(identityPasswordResets(data, [dex, corp, none], null).map((x) => x.slug)).toEqual(['corp']);
  });

  it('is empty for an account with a password', () => {
    const data: LinkedIdentities = { has_password: true, identities: [identity('dex', `${START}?reset=1`)] };
    expect(identityPasswordResets(data, [dex], bridge())).toEqual([]);
    expect(identityPasswordResets(null, [dex], bridge())).toEqual([]);
  });
});

describe('startPasswordReset', () => {
  it('opens an external page and waits for nothing', () => {
    const open = vi.fn();
    const auth = new AuthService('https://auth.example.com');
    expect(startPasswordReset(passwordResetFor(corp)!, { auth, bridge: bridge(), open })).toBeNull();
    expect(open).toHaveBeenCalledWith('https://id.example/account/password');
  });

  it('runs the sign-in with reset=1, PKCE and the return address', async () => {
    const tokens = {
      access_token: 'at', expires_in: 900, refresh_token: 'rt', session_id: 's',
      user: { id: 'usr_1', username: 'ada', email: null, email_verified: true, role: 'user' },
    };
    const transport = vi.fn(async (req: ApiRequest): Promise<ApiResponse> => (
      new URL(req.url).pathname === '/v1/sso/exchange'
        ? { status: 200, ok: true, statusText: 'OK', text: JSON.stringify(tokens) }
        : { status: 404, ok: false, statusText: '', text: '{}' }
    ));
    const auth = new AuthService('https://auth.example.com', { transport });
    const b = bridge();
    const flow = startPasswordReset(passwordResetFor(dex)!, { auth, bridge: b });
    const s = await flow!.done;
    expect(s.user.id).toBe('usr_1');
    expect(s.sso).toEqual({ provider: 'Dex' });
    const u = new URL(b.opened[0]!);
    expect(u.origin + u.pathname).toBe(START);
    expect(u.searchParams.get('reset')).toBe('1');
    expect(u.searchParams.get('return_to')).toBe('http://127.0.0.1:1/callback?s=1');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
  });
});

describe('wording', () => {
  it('lists names', () => {
    expect(listNames(['A'])).toBe('A');
    expect(listNames(['A', 'B'])).toBe('A or B');
    expect(listNames(['A', 'B', 'C'])).toBe('A, B or C');
  });

  it('points at the provider buttons', () => {
    expect(providerAccountHint([], 'Continue with')).toBeNull();
    expect(providerAccountHint([dex], 'Continue with')).toBe('Have a Dex account? Use the “Continue with Dex” button instead.');
    expect(providerAccountHint([corp], 'Sign in with')).toBe('Have an Example Corp account? Use the “Sign in with Example Corp” button instead.');
    expect(providerAccountHint([dex, corp], 'Continue with')).toBe('Have a Dex or Example Corp account? Use its “Continue with …” button instead.');
  });
});
