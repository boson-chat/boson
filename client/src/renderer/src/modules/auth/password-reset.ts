// "Reset your password at <provider>": accounts made through an identity
// provider (OIDC / SAML) have the provider's password, not a Boson one, so
// a reset goes there. The auth service says where (password_reset_url, on
// GET /v1/config's sso_providers and on GET /v1/me/identities), one of:
//
//   external  the provider's own reset page (set by the network's admins):
//             opened in the browser. Nothing comes back to the app; the
//             user signs in again afterwards.
//   sso       <start_url>?reset=1, for an OIDC provider without such a
//             page: the same "Sign in with …" flow as the buttons, with
//             reset=1. The auth service sends the user to the provider's
//             reset screen; after resetting they sign in there and land
//             back in the app signed in, like any provider sign-in.
//
// SAML providers without a page of their own have no password_reset_url.

import type { LinkedIdentities, SSOProvider } from './auth.service';
import { signInWithProvider, type SSOBridge, type SSOFlowHandle } from './sso';
import type { AuthService } from './auth.service';

export type PasswordReset =
  | { kind: 'external'; slug: string; name: string; url: string }
  // provider: the provider, with start_url its reset start (…?reset=1).
  | { kind: 'sso'; slug: string; name: string; provider: SSOProvider };

function parse(u: string | null | undefined): URL | null {
  if (!u) return null;
  try {
    const url = new URL(u);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

function withReset(url: URL): string {
  const u = new URL(url.toString());
  if (!u.searchParams.has('reset')) u.searchParams.set('reset', '1');
  return u.toString();
}

/**
 * Where a password reset for `provider` goes, or null when there's none (or
 * the URL isn't a web address). resetUrl defaults to the provider's own
 * password_reset_url; an identity's (GET /v1/me/identities) can be given
 * instead, with `provider` the /v1/config entry of the same slug, if any.
 */
export function passwordResetFor(
  provider: SSOProvider | undefined,
  resetUrl: string | null | undefined = provider?.password_reset_url,
  fallback?: { slug: string; kind?: string; name?: string },
): PasswordReset | null {
  const reset = parse(resetUrl);
  if (!reset) return null;
  const slug = provider?.slug ?? fallback?.slug ?? '';
  const name = provider?.display_name || fallback?.name || slug;
  const start = parse(provider?.start_url);
  if (provider && start) {
    if (reset.origin === start.origin && reset.pathname === start.pathname) {
      return { kind: 'sso', slug, name, provider: { ...provider, start_url: withReset(reset) } };
    }
    return { kind: 'external', slug, name, url: reset.toString() };
  }
  // No provider to compare with (an identity whose provider /v1/config no
  // longer lists): the auth service's own reset start carries reset=1.
  if (reset.searchParams.get('reset') === '1' && fallback?.slug) {
    return {
      kind: 'sso', slug, name,
      provider: { slug, kind: fallback.kind ?? 'oidc', display_name: name, start_url: reset.toString() },
    };
  }
  return { kind: 'external', slug, name, url: reset.toString() };
}

/**
 * The resets this app can start for the network's providers: an external
 * page always; the provider flow only where the app can run a provider
 * sign-in (`bridge`: the desktop app, the web; not phones).
 */
export function providerPasswordResets(providers: readonly SSOProvider[], bridge: SSOBridge | null): PasswordReset[] {
  return providers
    .map((p) => passwordResetFor(p))
    .filter((r): r is PasswordReset => !!r && (r.kind === 'external' || !!bridge));
}

/**
 * For a signed-in account with no password: the providers it signs in
 * with that say where to change the password. Empty when the account has a
 * password (it's Boson's to change) or none says.
 */
export function identityPasswordResets(
  data: LinkedIdentities | null,
  providers: readonly SSOProvider[],
  bridge: SSOBridge | null,
): PasswordReset[] {
  if (!data || data.has_password) return [];
  const out: PasswordReset[] = [];
  for (const i of data.identities) {
    if (out.some((r) => r.slug === i.provider_slug)) continue;
    const provider = providers.find((p) => p.slug === i.provider_slug);
    const r = passwordResetFor(provider, i.password_reset_url, {
      slug: i.provider_slug, kind: i.provider_kind, name: i.provider_display_name,
    });
    if (r && (r.kind === 'external' || bridge)) out.push(r);
  }
  return out;
}

// Opens a web page outside the app: a new tab on the web; the system
// browser in the desktop and phone apps (platform/wails.ts sends
// window.open there).
export function openExternally(url: string): void {
  window.open(url, '_blank', 'noopener,noreferrer');
}

/**
 * Starts a reset: an external page opens (null: nothing to wait for); the
 * provider flow returns its handle, which ends with a new session like
 * signInWithProvider's (the provider's name is the session's provider).
 */
export function startPasswordReset(
  reset: PasswordReset,
  deps: { auth: AuthService; bridge: SSOBridge | null; open?: (url: string) => void },
): SSOFlowHandle | null {
  if (reset.kind === 'external') {
    (deps.open ?? openExternally)(reset.url);
    return null;
  }
  if (!deps.bridge) return null;
  return signInWithProvider(deps.auth, deps.bridge, reset.provider);
}

// "A, B or C".
export function listNames(names: readonly string[], conjunction = 'or'): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} ${conjunction} ${names[names.length - 1]}`;
}

function article(word: string): string {
  return /^[aeiou]/i.test(word) ? 'an' : 'a';
}

/**
 * After a password sign-in was refused: people of a network that signs in
 * through its identity provider type the provider's username and password
 * into the form. `button` is the buttons' wording ("Continue with").
 */
export function providerAccountHint(providers: readonly SSOProvider[], button: string): string | null {
  const names = [...new Set(providers.map((p) => p.display_name || p.slug).filter(Boolean))];
  if (names.length === 0) return null;
  if (names.length === 1) {
    const n = names[0]!;
    return `Have ${article(n)} ${n} account? Use the “${button} ${n}” button instead.`;
  }
  return `Have ${article(names[0]!)} ${listNames(names)} account? Use its “${button} …” button instead.`;
}
