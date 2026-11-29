import { useEffect, useRef, useState } from 'preact/hooks';
import { Badge, Button, Field, Input, Modal, Segmented } from '@boson/shared';
import type { AuthService } from '../../modules/auth';
import type { DirectoryService } from '../../modules/directory';
import { getNetworkAccounts, type NetworkAccounts } from '../../modules/netauth/network-accounts';
import {
  describeMoveError, getMoveState, setOldAccount, undoMove, toMoveError,
  type ApplyReport, type MoveFile, type MoveState, type OldAccountChoice,
} from '../../modules/netauth/account-move';
import { createMoveFlow, exportMoveFile, type MoveFlow, type MoveResult, type OldAccount } from '../../modules/netauth/move-flow';
import { normalizeServerAddress } from '../../modules/netauth/other-server';
import { SettingRow, SettingsGroup } from './SettingsFrame';
import './MoveAccount.css';

// Settings → Account & security → Move your account.
//
// This account is the new one: "Bring my account from another server"
// (the old server sends it here) or a move file from it. This account is
// the old one: a move file for another server, or, once it moved, the
// "Moved to …" pointer and what happens to it.
export function MoveAccountSettings({ auth, directory, open, accounts = getNetworkAccounts(), makeFlow }: {
  auth: AuthService;
  directory: DirectoryService;
  open: boolean;
  accounts?: NetworkAccounts | null;
  // Tests and screenshots hand in their own flow.
  makeFlow?: () => MoveFlow;
}) {
  const [state, setState] = useState<MoveState | null>(null);
  const [dialog, setDialog] = useState<'in' | 'export' | null>(null);
  const [flow, setFlow] = useState<MoveFlow | null>(null);

  useEffect(() => {
    if (!open || typeof auth.request !== 'function') return;
    let cancelled = false;
    void getMoveState(auth).then((s) => { if (!cancelled) setState(s); }).catch(() => { if (!cancelled) setState(null); });
    return () => { cancelled = true; };
  }, [open, auth]);

  const canFlow = !!makeFlow || !!accounts;
  const openIn = (): void => {
    const f = makeFlow ? makeFlow() : accounts ? createMoveFlow({ auth, directory, accounts }) : null;
    if (!f) return;
    setFlow(f);
    setDialog('in');
  };

  if (state?.moved) return <MovedSettings auth={auth} state={state} onChange={setState} />;

  return (
    <SettingsGroup
      title="Move your account"
      description="Your profile, settings, saved servers and networks can move between Boson servers. Chat history doesn't move, and your password never leaves its server."
      class="move-account"
    >
      {state?.moved_from && (
        <SettingRow
          title="Moved here from"
          description={<span class="user-settings-mono-value">{state.moved_from}</span>}
        />
      )}
      <SettingRow
        title="Bring my account from another server"
        description="Sign in to your old server, say yes there, and what you had comes into this account."
      >
        <Button variant="secondary" size="sm" disabled={!canFlow} onClick={openIn}>Move your account here</Button>
      </SettingRow>
      <SettingRow
        title="Download a move file"
        description="For moving this account to a server that doesn't work with this one directly. Upload it on the new server."
      >
        <Button variant="ghost" size="sm" disabled={!accounts && !makeFlow} onClick={() => setDialog('export')}>Download…</Button>
      </SettingRow>
      {flow && <MoveAccountDialog open={dialog === 'in'} flow={flow} onClose={() => { setDialog(null); setFlow(null); }} />}
      <ExportDialog
        open={dialog === 'export'}
        onClose={() => setDialog(null)}
        exportTo={(to) => (accounts ? exportMoveFile({ auth, directory, accounts }, to) : Promise.reject(new Error('unavailable')))}
      />
    </SettingsGroup>
  );
}

// This account moved: the pointer, what happens to this account, undo.
function MovedSettings({ auth, state, onChange }: { auth: AuthService; state: MoveState; onChange: (s: MoveState) => void }) {
  const moved = state.moved!;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<MoveState>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      onChange(await fn());
    } catch (err) {
      setError(describeMoveError(err));
    } finally {
      setBusy(false);
    }
  };
  const deleteOn = moved.delete_after ? new Date(moved.delete_after).toLocaleDateString(undefined, { dateStyle: 'long' }) : '';
  return (
    <SettingsGroup
      title="Move your account"
      description="Registered nicks and channel ownership on this server's IRC stay here; they can't move."
      class="move-account"
    >
      <SettingRow
        class="move-account-moved"
        title={<>Moved to <span class="user-settings-mono-value">{moved.moved_to}</span></>}
        meta={<Badge tone="verified">Moved</Badge>}
        description={`People who look this account up see where it went. Sign in on ${moved.domain} to use your new account.`}
      >
        <Button variant="secondary" size="sm" onClick={() => { window.open(`https://${moved.domain}`, '_blank', 'noopener'); }}>
          Switch to {moved.moved_to}
        </Button>
      </SettingRow>
      <div class="user-settings-choice">
        <div class="move-account-choice-title">This account</div>
        <Segmented<OldAccountChoice>
          label="What happens to this account"
          value={moved.old_account}
          options={[
            { id: 'pointer', label: 'Pointer only' },
            { id: 'keep', label: 'Keep as it is' },
            { id: 'delete', label: 'Delete later' },
          ]}
          onChange={(v) => { if (!busy && v !== moved.old_account) void run(async () => ({ ...state, moved: await setOldAccount(auth, v) })); }}
        />
        <p class="move-account-hint">{oldAccountHint(moved.old_account, moved.moved_to, deleteOn)}</p>
      </div>
      <SettingRow title="Undo the move" description="This account becomes an ordinary one again. Your new account keeps what it received.">
        <Button variant="ghost" size="sm" loading={busy} onClick={() => { void run(async () => { await undoMove(auth); return { ...state, moved: null }; }); }}>
          Undo
        </Button>
      </SettingRow>
      {error && <div class="user-settings-error" role="alert">{error}</div>}
    </SettingsGroup>
  );
}

function oldAccountHint(choice: OldAccountChoice, to: string, deleteOn = ''): string {
  switch (choice) {
    case 'keep':
      return `It works as before and still says it moved to ${to}.`;
    case 'delete':
      return `It's deleted ${deleteOn ? `on ${deleteOn}` : 'in 30 days'}. Nicks and channels registered to it are released then.`;
    default:
      return `It only points to ${to}: you can still sign in, but its profile can't change and it can't sign in to other servers.`;
  }
}

type Step =
  | { kind: 'from' }
  | { kind: 'working'; text: string }
  | { kind: 'consent'; old: OldAccount }
  | { kind: 'file'; file: MoveFile }
  | { kind: 'done'; result: MoveResult; via: 'transfer' | 'file'; from: string };

// "Move your account here": the old server's domain, its consent, the
// result. Or a move file instead of the domain.
export function MoveAccountDialog({ open, onClose, flow }: { open: boolean; onClose: () => void; flow: MoveFlow }) {
  const [step, setStep] = useState<Step>({ kind: 'from' });
  const [from, setFrom] = useState('');
  const [choice, setChoice] = useState<OldAccountChoice>('pointer');
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const to = flow.domain || 'this server';

  useEffect(() => {
    if (open) return;
    setStep({ kind: 'from' });
    setError(null);
    setChoice('pointer');
  }, [open]);

  const start = async (): Promise<void> => {
    const domain = normalizeServerAddress(from);
    if (!domain) {
      setError('Enter your old server, like ircforever.org.');
      return;
    }
    setError(null);
    setStep({ kind: 'working', text: `Finding ${domain}…` });
    try {
      setStep({ kind: 'consent', old: await flow.start(domain) });
    } catch (err) {
      setError(describeMoveError(err, { from: domain, to }));
      setStep({ kind: 'from' });
    }
  };

  const send = async (old: OldAccount): Promise<void> => {
    setError(null);
    setStep({ kind: 'working', text: `${old.domain} is sending your account to ${to}…` });
    try {
      const result = await flow.send(choice);
      setStep({ kind: 'done', result, via: 'transfer', from: old.identity });
    } catch (err) {
      setError(describeMoveError(err, { from: old.domain, to }));
      setStep(toMoveError(err).code === 'bad_ticket' || toMoveError(err).code === 'expired' ? { kind: 'from' } : { kind: 'consent', old });
    }
  };

  const pickFile = async (f: File | undefined): Promise<void> => {
    if (!f) return;
    setError(null);
    try {
      setStep({ kind: 'file', file: flow.readFile(await f.text()) });
    } catch (err) {
      setError(describeMoveError(err, { to }));
    }
  };

  const importFile = async (file: MoveFile): Promise<void> => {
    setError(null);
    setStep({ kind: 'working', text: 'Bringing your account in…' });
    try {
      const result = await flow.importFile(file);
      setStep({ kind: 'done', result, via: 'file', from: result.identity });
    } catch (err) {
      setError(describeMoveError(err, { from: file.from.split('@')[1], to }));
      setStep({ kind: 'file', file });
    }
  };

  const title = step.kind === 'consent' ? `Move your account to ${to}` : step.kind === 'done' ? 'Your account moved' : 'Move your account here';
  return (
    <Modal open={open} onClose={onClose} title={title} size="compact" class="move-account-dialog">
      {step.kind === 'from' && (
        <form class="move-account-step" onSubmit={(e) => { e.preventDefault(); void start(); }}>
          <p class="move-account-lead">
            Bring your profile, settings, saved servers and networks from another Boson server into your {to} account.
          </p>
          <Field label="Your old server" hint="The address you used it at, like ircforever.org.">
            <Input
              value={from}
              placeholder="ircforever.org"
              autoFocus
              autoComplete="off"
              spellcheck={false}
              aria-label="Your old server"
              onInput={(e) => setFrom((e.target as HTMLInputElement).value)}
            />
          </Field>
          {error && <p class="user-settings-error" role="alert">{error}</p>}
          <div class="move-account-actions">
            <Button type="button" variant="ghost" size="sm" class="move-account-file" onClick={() => fileInput.current?.click()}>
              Use a move file instead
            </Button>
            <span class="move-account-spacer" />
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={!from.trim()}>Continue</Button>
          </div>
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            class="move-account-file-input"
            aria-label="Move file"
            onChange={(e) => { const input = e.target as HTMLInputElement; void pickFile(input.files?.[0]); input.value = ''; }}
          />
        </form>
      )}

      {step.kind === 'working' && (
        <div class="move-account-step move-account-working" role="status" aria-live="polite">
          <span class="move-account-spinner" aria-hidden="true" />
          <p>{step.text}</p>
        </div>
      )}

      {step.kind === 'consent' && (
        <div class="move-account-step">
          <p class="move-account-from">
            <span class="move-account-asks">{step.old.name || step.old.domain} asks</span>
            <strong>Send your profile, settings and networks to {to}?</strong>
          </p>
          <p class="move-account-who">
            From <span class="user-settings-mono-value">{step.old.identity}</span>
          </p>
          <div class="move-account-lists">
            <section>
              <h3>What moves</h3>
              <ul>{movesList(step.old).map((t) => <li key={t}>{t}</li>)}</ul>
            </section>
            <section>
              <h3>What stays on {step.old.domain}</h3>
              <ul>
                <li>Chat history</li>
                <li>Nicks and channels you registered on its IRC</li>
                <li>Your password ({to} keeps its own sign-in)</li>
              </ul>
            </section>
          </div>
          <fieldset class="move-account-old">
            <legend>Your old account</legend>
            {(['pointer', 'keep', 'delete'] as const).map((c) => (
              <label key={c} class={`move-account-option${choice === c ? ' is-selected' : ''}`}>
                <input type="radio" name="old-account" value={c} checked={choice === c} onChange={() => setChoice(c)} />
                <span>
                  <span class="move-account-option-title">{OPTION_TITLES[c]}</span>
                  <span class="move-account-option-hint">{optionHint(c, step.old.domain, to)}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {error && <p class="user-settings-error" role="alert">{error}</p>}
          <div class="move-account-actions">
            <span class="move-account-spacer" />
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="button" variant="primary" onClick={() => { void send(step.old); }}>Send to {to}</Button>
          </div>
        </div>
      )}

      {step.kind === 'file' && (
        <div class="move-account-step">
          <p class="move-account-from">
            <strong>Bring {step.file.from || 'this move file'}'s profile, settings and networks into your {to} account?</strong>
          </p>
          <p class="move-account-lead">Your old account isn't changed by a move file. Chat history, passwords, and nicks and channels on the old server's IRC don't move.</p>
          {step.file.to && step.file.to !== flow.domain && flow.domain && (
            <p class="user-settings-warning">This file was made for {step.file.to}, so {to} will probably refuse it.</p>
          )}
          {error && <p class="user-settings-error" role="alert">{error}</p>}
          <div class="move-account-actions">
            <span class="move-account-spacer" />
            <Button type="button" variant="ghost" onClick={() => { setError(null); setStep({ kind: 'from' }); }}>Back</Button>
            <Button type="button" variant="primary" onClick={() => { void importFile(step.file); }}>Bring it in</Button>
          </div>
        </div>
      )}

      {step.kind === 'done' && (
        <div class="move-account-step">
          <p class="move-account-from">
            <strong>{step.via === 'transfer' ? <>Moved to <span class="user-settings-mono-value">{step.result.identity}</span></> : <>Brought in from <span class="user-settings-mono-value">{step.from}</span></>}</strong>
          </p>
          {step.via === 'transfer' && <p class="move-account-lead">{step.from} now points here.</p>}
          <ul class="move-account-report">{reportLines(step.result.report).map((t) => <li key={t}>{t}</li>)}</ul>
          <div class="move-account-actions">
            <span class="move-account-spacer" />
            <Button type="button" variant="ghost" onClick={onClose}>Done</Button>
            {(step.result.report.serversAdded > 0 || step.result.report.networksAdded > 0 || step.result.report.settings) && (
              <Button type="button" variant="primary" onClick={() => { location.reload(); }}>Reload now</Button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

const OPTION_TITLES: Record<OldAccountChoice, string> = {
  pointer: 'Leave a pointer to the new account',
  keep: 'Keep it as it is',
  delete: 'Delete it in 30 days',
};

function optionHint(c: OldAccountChoice, from: string, to: string): string {
  switch (c) {
    case 'keep':
      return `It keeps working on ${from}, and shows it moved to ${to}.`;
    case 'delete':
      return 'A pointer until then. Nicks and channels registered to it are released when it goes.';
    default:
      return `Recommended. It shows "Moved to" your ${to} account and can't change its profile or sign in elsewhere.`;
  }
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function movesList(old: OldAccount): string[] {
  const s = old.summary;
  const out: string[] = [];
  const profile = [s.displayName ? `your name (${s.displayName})` : '', s.picture ? 'your picture' : ''].filter(Boolean);
  out.push(profile.length ? `Profile: ${profile.join(' and ')}` : 'Profile');
  if (s.settings) out.push('Settings: notifications, privacy, link previews, how conversations read');
  if (s.servers) out.push(`${plural(s.servers, 'saved server')}${s.channels ? `, with ${plural(s.channels, 'channel')}` : ''}`);
  if (s.networks) out.push(`${plural(s.networks, 'network')} you added`);
  return out;
}

function reportLines(r: ApplyReport): string[] {
  const out: string[] = [];
  if (r.serversAdded) out.push(`Added ${plural(r.serversAdded, 'server')}${r.channelsAdded ? ` and ${plural(r.channelsAdded, 'channel')}` : ''}.`);
  else if (r.channelsAdded) out.push(`Added ${plural(r.channelsAdded, 'channel')} to servers you already had.`);
  if (r.networksAdded) out.push(`Added ${plural(r.networksAdded, 'network')}.`);
  if (r.settings) out.push('Brought your settings.');
  if (r.picture === 'copied') out.push('Copied your picture.');
  if (r.picture === 'kept') out.push('Kept the picture this account already had.');
  if (r.picture === 'failed') out.push("Couldn't copy your picture. Set one in Profile.");
  if (!out.length) out.push('Your name came over. Everything else was already here.');
  return out;
}

// "Download a move file": the new server's domain, then the download.
function ExportDialog({ open, onClose, exportTo }: { open: boolean; onClose: () => void; exportTo: (to: string) => Promise<MoveFile> }) {
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<MoveFile | null>(null);
  useEffect(() => {
    if (open) return;
    setError(null);
    setDone(null);
    setBusy(false);
  }, [open]);
  const go = async (): Promise<void> => {
    const domain = normalizeServerAddress(to);
    if (!domain) {
      setError('Enter the new server, like boson.chat.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setDone(await exportTo(domain));
    } catch (err) {
      setError(describeMoveError(err, { to: domain }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="Download a move file" size="compact" class="move-account-dialog">
      {done ? (
        <div class="move-account-step">
          <p class="move-account-lead">
            Saved. On {done.to}, open Settings, Account & security, Move your account here, and choose "Use a move file instead".
            The file works once, until {new Date(done.expires_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.
          </p>
          <div class="move-account-actions">
            <span class="move-account-spacer" />
            <Button type="button" variant="primary" onClick={onClose}>Done</Button>
          </div>
        </div>
      ) : (
        <form class="move-account-step" onSubmit={(e) => { e.preventDefault(); void go(); }}>
          <p class="move-account-lead">
            The file holds your profile, settings, saved servers and networks, signed by this server. This account isn't changed.
          </p>
          <Field label="Your new server" hint="Only that server can use the file.">
            <Input value={to} placeholder="boson.chat" autoComplete="off" spellcheck={false} aria-label="Your new server"
              onInput={(e) => setTo((e.target as HTMLInputElement).value)} />
          </Field>
          {error && <p class="user-settings-error" role="alert">{error}</p>}
          <div class="move-account-actions">
            <span class="move-account-spacer" />
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="primary" loading={busy} disabled={!to.trim()}>Download</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
