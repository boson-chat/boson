import { useEffect, useRef, useState } from 'preact/hooks';
import { Badge, Button, ListRow } from '@boson/shared';
import { LeaveGuestConfirm } from '../../components/LeaveGuestConfirm';
import type { DirectoryService } from '../../modules/directory';
import type { IdentityService } from '../../modules/identity';
import {
  AuthError, SSO_CANCELLED, describeAuthError, identityPasswordResets, listNames, ssoBridge, startPasswordReset,
  type AuthService, type LinkedIdentities, type PasswordReset, type SSOBridge, type SSOProvider,
} from '../../modules/auth';
import { RecoveryCodeReveal } from '../../components/RecoveryCodeReveal';
import { SectionFrame, SettingRow, SettingsGroup } from './SettingsFrame';
import { useHomeNetwork } from '../../modules/netauth/home-network';
import { requestIdentityKey } from '../../modules/identity/key-request';
import { MoveAccountSettings } from './MoveAccount';

// Settings → Account & security: how you sign in (email, recovery code,
// linked "Sign in with …" identities) and signing out of this device. As a
// guest, the way to a boson.chat account instead.
export function AccountSection({ mode, authedEmail, onSignOut, onClose, directory, identity, auth, open, ssoBridge: bridge }: {
  mode: 'guest' | 'account';
  authedEmail: string | null;
  onSignOut: () => void;
  onClose: () => void;
  directory: DirectoryService;
  identity: IdentityService;
  auth: AuthService;
  open: boolean;
  // The provider sign-in bridge (default window.bosonSSO).
  ssoBridge?: SSOBridge | null;
}) {
  if (mode === 'guest') return <GuestAccountSection onClose={onClose} />;
  // A federated account (alice@boson.chat): its home server signs it in.
  const session = typeof auth.getState === 'function' ? auth.getState().session : null;
  const fed = session?.federated ?? null;
  // Signed in through an identity provider: no password typed (the
  // account may have none), so the key is asked for when it's needed.
  const sso = !fed ? session?.sso ?? null : null;
  return (
    <SectionFrame title="Account & security" description="How you sign in to your Boson account.">
      <SettingsGroup title="Sign-in">
        {fed && (
          <SettingRow
            class="user-settings-federated"
            title="Signed in with"
            description={(
              <>
                <span class="user-settings-mono-value">{fed.identity}</span>
                <span class="user-settings-federated-note"> · {fed.homeDomain} vouches for you; your password stays there.</span>
              </>
            )}
          />
        )}
        {(!fed || authedEmail) && (
          <SettingRow
            class="user-settings-email"
            title="Email"
            description={<span class="user-settings-mono-value">{authedEmail ?? '—'}</span>}
          />
        )}
        <RecoveryCodeSettings directory={directory} identity={identity} open={open} federated={!!fed || !!sso} sso={!!sso} />
      </SettingsGroup>
      <LinkedSignIns auth={auth} open={open} sso={bridge === undefined ? ssoBridge() : bridge} />
      {/* Moves need an account of this server's own (not a federated one). */}
      {!fed && <MoveAccountSettings auth={auth} directory={directory} open={open} />}
      <SettingsGroup title="This device">
        <SettingRow title="Sign out" description="Clears your Boson data from this device and returns to the login screen.">
          <Button variant="secondary" size="sm" onClick={() => { onSignOut(); onClose(); }}>Sign out</Button>
        </SettingRow>
      </SettingsGroup>
    </SectionFrame>
  );
}

// Guest mode's Account section: "Switch to an account" asks first, since
// leaving guest mode erases the guest's data on this device.
function GuestAccountSection({ onClose }: { onClose: () => void }) {
  const home = useHomeNetwork();
  const [confirm, setConfirm] = useState(false);
  return (
    <SectionFrame
      title="Account"
      description={`You're using Boson without a ${home.name} account (accounts on other networks are under Network accounts).`}
    >
      <SettingsGroup>
        <SettingRow
          title="Boson account"
          description="Register servers, keep an identity key and sync your settings across devices."
        >
          <Button variant="primary" size="sm" onClick={() => setConfirm(true)}>Switch to an account</Button>
        </SettingRow>
      </SettingsGroup>
      <LeaveGuestConfirm open={confirm} onCancel={() => setConfirm(false)} onLeave={() => { setConfirm(false); onClose(); }} />
    </SectionFrame>
  );
}

// "Sign in with …" identities linked to the account, each with Unlink.
// Hidden while there are none (and when the auth service can't list them).
// Unlinking the last way in (no password, no other link) is refused (409
// last_login_method); that row's button is disabled up front.
// An account without a password of its own: "Your password is managed by
// <provider>", with a way to change it there, above the list.
function LinkedSignIns({ auth, open, sso }: { auth: AuthService; open: boolean; sso: SSOBridge | null }) {
  const [data, setData] = useState<LinkedIdentities | null>(null);
  const [providers, setProviders] = useState<SSOProvider[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || typeof auth.identities !== 'function') return;
    let cancelled = false;
    void auth.identities()
      .then((d) => { if (!cancelled) setData(d); })
      .catch(() => { if (!cancelled) setData(null); });
    return () => { cancelled = true; };
  }, [open, auth]);

  // The network's providers: whether a reset URL is the provider's own
  // page or its sign-in with the reset screen (password-reset.ts).
  useEffect(() => {
    if (!open || typeof auth.config !== 'function') return;
    let cancelled = false;
    auth.config().then((c) => { if (!cancelled) setProviders(c.sso_providers); }, () => {});
    return () => { cancelled = true; };
  }, [open, auth]);

  if (!data || data.identities.length === 0) return null;
  const resets = identityPasswordResets(data, providers, sso);
  const only = !data.has_password && data.identities.length === 1;

  const unlink = async (id: string): Promise<void> => {
    setBusy(id);
    setError(null);
    try {
      await auth.unlinkIdentity(id);
      setData(await auth.identities());
    } catch (err) {
      setError(describeAuthError(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      {resets.length > 0 && <ProviderPassword auth={auth} sso={sso} resets={resets} />}
      <SettingsGroup
        title="Linked sign-ins"
        description={data.has_password ? 'You can also sign in with your password.' : 'This account has no password: these are the ways in.'}
        class="user-settings-identities"
      >
        <ul class="settings-rows" aria-label="Linked sign-ins">
          {data.identities.map((i) => (
            <ListRow
              key={i.id}
              as="li"
              title={i.provider_display_name || i.provider_slug}
              subtitle={<>
                {i.email ?? i.subject}
                {i.last_login_at ? `, last used ${new Date(i.last_login_at).toLocaleDateString()}` : ''}
              </>}
              trailing={
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy !== null || only}
                  loading={busy === i.id}
                  title={only ? "It's the only way to sign in to this account" : undefined}
                  onClick={() => { void unlink(i.id); }}
                >
                  Unlink
                </Button>
              }
            />
          ))}
        </ul>
        {error && <div class="user-settings-error" role="alert">{error}</div>}
      </SettingsGroup>
    </>
  );
}

// "Your password is managed by <provider>": "Change it at <provider>" opens
// its reset page in the browser, or runs its sign-in with the reset screen
// first, which signs this account in again when it's done.
function ProviderPassword({ auth, sso, resets }: { auth: AuthService; sso: SSOBridge | null; resets: PasswordReset[] }) {
  const [pending, setPending] = useState<PasswordReset | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const flow = useRef<{ cancel(): void } | null>(null);
  useEffect(() => () => flow.current?.cancel(), []);

  const change = (r: PasswordReset): void => {
    setError(null);
    setNotice(null);
    const f = startPasswordReset(r, { auth, bridge: sso });
    if (!f) {
      setNotice(`Change your password on ${r.name}'s page in your browser.`);
      return;
    }
    flow.current = f;
    setPending(r);
    f.done.then(() => {
      if (flow.current !== f) return;
      flow.current = null;
      setPending(null);
      setNotice(`Done: you're signed in again with ${r.name}.`);
    }, (err) => {
      if (flow.current !== f) return;
      flow.current = null;
      setPending(null);
      if (!(err instanceof AuthError && err.code === SSO_CANCELLED)) setError(describeAuthError(err));
    });
  };

  return (
    <SettingsGroup class="user-settings-provider-password">
      <SettingRow
        title="Password"
        description={`Your password is managed by ${listNames(resets.map((r) => r.name))}.`}
      >
        {pending ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => { flow.current?.cancel(); }}>Cancel</Button>
        ) : resets.map((r) => (
          <Button key={r.slug} type="button" variant="secondary" size="sm" onClick={() => change(r)}>
            Change it at {r.name}
          </Button>
        ))}
      </SettingRow>
      {pending && (
        <p class="user-settings-hint" role="status">
          Change your password at {pending.name} in your browser, then sign in there to come back.
        </p>
      )}
      {notice && <p class="user-settings-hint" role="status">{notice}</p>}
      {error && <div class="user-settings-error" role="alert">{error}</div>}
    </SettingsGroup>
  );
}

// Recovery-code enroll / regenerate for signed-in users. Reads /me on open to
// learn whether a recovery wrap already exists (→ "Regenerate" vs "Set up").
// Enrolling wraps the in-memory user_secret under a fresh code and persists
// the wrap via PUT /me/secret-wraps; the one-time code is then shown once.
function RecoveryCodeSettings({ directory, identity, open, federated = false, sso = false }: {
  directory: DirectoryService;
  identity: IdentityService;
  open: boolean;
  // A passwordless session (federated: the home account's key; SSO: this
  // account's own): the key is asked for here when it isn't unlocked yet
  // (modules/identity/key-request.ts).
  federated?: boolean;
  // Signed in through an identity provider: the key may be protected by a
  // passphrase rather than a password.
  sso?: boolean;
}) {
  const [hasRecovery, setHasRecovery] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revealCode, setRevealCode] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void directory.getMe()
      .then((me) => { if (!cancelled) setHasRecovery(Boolean(me?.encrypted_user_secret_recovery)); })
      .catch(() => { if (!cancelled) setHasRecovery(null); });
    return () => { cancelled = true; };
  }, [open, directory]);

  const enroll = async (): Promise<void> => {
    setError(null);
    if (!identity.isUnlocked() && federated) {
      const had = hasRecovery;
      if (!(await requestIdentityKey(identity, 'recovery', { force: true }))) return;
      // Setting the key up just now showed its recovery code already.
      const me = await directory.getMe().catch(() => null);
      if (!had && me?.encrypted_user_secret_recovery) { setHasRecovery(true); return; }
    }
    if (!identity.isUnlocked()) {
      setError('Your identity is locked. Sign in again, then set up a recovery code.');
      return;
    }
    setBusy(true);
    try {
      const { recoveryBlob, recoveryCode } = await identity.enrollRecoveryCode();
      await directory.updateSecretWraps({ recoveryBlob });
      setHasRecovery(true);
      setRevealCode(recoveryCode);
    } catch {
      setError('Could not set up a recovery code — try again.');
    } finally {
      setBusy(false);
    }
  };

  if (revealCode) {
    return (
      <div class="user-settings-recovery">
        <RecoveryCodeReveal
          code={revealCode}
          intro={sso
            ? "This replaces any previous recovery code. It's the only way back into your synced passwords if you forget the password or passphrase that protects your identity key — save it now."
            : "This replaces any previous recovery code. It's the only way back into your synced passwords if you forget your login password — save it now."}
          continueLabel="Done"
          onContinue={() => setRevealCode(null)}
        />
      </div>
    );
  }

  const action = hasRecovery ? 'Regenerate' : 'Set up';
  return (
    <div class="user-settings-recovery">
      <SettingRow
        title="Recovery code"
        meta={hasRecovery === null
          ? null
          : hasRecovery
            ? <Badge tone="verified">Enabled</Badge>
            : <Badge tone="warn">Not set up</Badge>}
        description={sso
          ? 'Your identity key protects the passwords Boson syncs. It unlocks with your Boson password or the passphrase you set for it; if you lose that, this code unlocks it once.'
          : 'Your password unlocks your identity key, which signs you in to IRC servers and protects the passwords Boson syncs. After a password reset, this code unlocks it once.'}
      >
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={busy}
          aria-label={`${action} recovery code`}
          onClick={() => { void enroll(); }}
        >
          {busy ? 'Working…' : action}
        </Button>
      </SettingRow>
      {error && <div class="user-settings-error">{error}</div>}
    </div>
  );
}
