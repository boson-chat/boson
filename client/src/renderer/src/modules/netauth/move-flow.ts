// The "Move your account" flow, wired to the app: this app's account is
// the new server's (the main account, bob@boson.chat); the old server is
// found from the domain the user types and signed in to with the network
// sign-in dialog (NetworkAccounts), like any other network. account-move.ts
// has the protocol; this keeps the state between the steps.

import type { AuthService } from '../auth/auth.service';
import { DirectoryService } from '../directory/directory.service';
import { addLocalServer, loadLocalServers } from '../directory/local-servers';
import { applyPrefs, collectPrefs } from '../prefs-sync/prefs-sync';
import { SessionStore } from '../session/session.store';
import { HttpClient } from '../../shared/http/http.client';
import {
  applyMoveData, collectMoveData, downloadMoveFile, exportMove, getMoveImport, importMove, MoveError, parseMoveFile,
  requestMove, sendMove, summarize,
  type ApplyReport, type ApplyTarget, type MoveData, type MoveFile, type MoveSummary, type OldAccountChoice,
} from './account-move';
import type { FederationInfo } from './federation';
import { homeApiUrlFor } from './home-account';
import type { NetworkAccounts, NetworkLink } from './network-accounts';
import { resolveOtherServer } from './other-server';

// The old account, ready for the consent screen.
export interface OldAccount {
  domain: string;
  // The server's display name.
  name: string;
  // alice@ircforever.org
  identity: string;
  summary: MoveSummary;
}

export interface MoveResult {
  // bob@boson.chat (moves in), or the identity a file came from.
  identity: string;
  report: ApplyReport;
}

// What the dialog drives (a fake in tests and screenshots).
export interface MoveFlow {
  // This server's domain (where the account goes).
  readonly domain: string;
  // Finds the old server, asks this one for a move from it, signs in there
  // when needed and gathers what would move.
  start(from: string): Promise<OldAccount>;
  // The user said yes: the old server sends it; this account takes it.
  send(oldAccount: OldAccountChoice): Promise<MoveResult>;
  // An export file: checked here, verified and taken by this server.
  readFile(text: string): MoveFile;
  importFile(file: MoveFile): Promise<MoveResult>;
}

export interface MoveFlowDeps {
  // The app's own account and API (the new server).
  auth: AuthService;
  directory: DirectoryService;
  accounts: NetworkAccounts;
  // Where a completed move is written (default: this app's stores).
  target?: ApplyTarget;
}

/** This app's stores and API as the place a move is applied. */
export function appApplyTarget(directory: DirectoryService): ApplyTarget {
  const sessions = new SessionStore();
  return {
    directory,
    loadSession: () => sessions.load(),
    saveSession: (s) => sessions.save(s),
    collectPrefs,
    applyPrefs,
    localServers: loadLocalServers,
    addLocalServer,
    fetchImage: async (url) => {
      const r = await fetch(url, { credentials: 'omit' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.blob();
    },
    now: () => Date.now(),
  };
}

/** The app's own server's federation block (with its moves). */
export async function mainFederation(accounts: NetworkAccounts): Promise<FederationInfo | null> {
  return (await accounts.mainNetworkLink().catch(() => null))?.federation ?? null;
}

export function createMoveFlow(deps: MoveFlowDeps): MoveFlow & { readonly ready: Promise<boolean> } {
  const { auth, accounts } = deps;
  const target = deps.target ?? appApplyTarget(deps.directory);
  let fed: FederationInfo | null = null;
  let domain = '';
  const ready = mainFederation(accounts).then((f) => {
    fed = f;
    domain = f?.domain ?? '';
    return !!f?.moves?.in;
  });
  let pending: {
    link: NetworkLink; from: string; name: string; id: string; ticket: string; oldAuth: AuthService; data: MoveData;
  } | null = null;

  const moves = async () => {
    await ready;
    if (!fed?.moves?.in) throw new MoveError('moves_off', "This server doesn't accept accounts moved from other servers.");
    return fed.moves;
  };

  const flow = {
    get domain() { return domain; },
    ready,

    async start(from: string): Promise<OldAccount> {
      pending = null;
      const m = await moves();
      const r = await resolveOtherServer(accounts, from);
      if (r.kind === 'main') throw new MoveError('same_server', `That's ${domain || 'this server'}, the server you're on.`);
      if (r.kind !== 'ok') throw new MoveError('unsupported', r.message);
      const link = r.link;
      const name = accounts.nameFor(link.authUrl, r.domain);
      if (!link.federation?.moves?.out || !link.federation.moves.move_endpoint) {
        throw new MoveError('unsupported', `${r.domain} can't move accounts to other servers yet.`);
      }
      // This server says whether it takes the move before anything else.
      const req = await requestMove(auth, m, r.domain);
      // The old account: signed in already, or now.
      await accounts.discover(link.host).catch(() => null);
      let session = accounts.sessionFor(link);
      if (!session) {
        const outcome = await accounts.promptSignIn({ link, serverName: name, reason: 'manage', allowGuest: false });
        if (outcome !== 'signed-in') throw new MoveError('signed_out', `Sign in to ${r.domain} to move your account from there.`);
        session = accounts.sessionFor(link);
      }
      if (!session) throw new MoveError('signed_out', `Sign in to ${r.domain} to move your account from there.`);
      if (session.federated) {
        throw new MoveError('federated_account',
          `Your ${r.domain} account is signed in with ${session.federated.homeDomain}, so there's nothing of its own to move.`);
      }
      const oldAuth = accounts.service(link.authUrl);
      const api = homeApiUrlFor(link.authUrl);
      const data = api
        ? await collectMoveData(new DirectoryService(new HttpClient(api, {
          getToken: () => oldAuth.getToken(),
          tokenRejected: (t) => oldAuth.tokenRejected(t),
        })), loadLocalServers())
        : await collectMoveData({ getMe: async () => null, getSavedSession: async () => null }, loadLocalServers());
      pending = { link, from: r.domain, name, id: req.id, ticket: req.ticket, oldAuth, data };
      return { domain: r.domain, name, identity: `${session.user.username}@${r.domain}`, summary: summarize(data) };
    },

    async send(oldAccount: OldAccountChoice): Promise<MoveResult> {
      const p = pending;
      if (!p) throw new MoveError('expired', 'Start the move again.');
      const m = await moves();
      const moved = await sendMove(p.oldAuth, p.link.federation?.moves, {
        to: domain, ticket: p.ticket, oldAccount, data: p.data, fromName: p.from,
      });
      pending = null;
      const imp = await getMoveImport(auth, m, p.id);
      if (imp.status !== 'completed') throw new MoveError('unknown', `${domain} didn't receive the move. Start again.`);
      const report = await applyMoveData(imp.data ?? p.data, target);
      return { identity: moved.moved_to, report };
    },

    readFile: parseMoveFile,

    async importFile(file: MoveFile): Promise<MoveResult> {
      const imp = await importMove(auth, await moves(), file);
      const report = await applyMoveData(imp.data ?? { profile: {} }, target);
      return { identity: imp.identity ?? file.from, report };
    },
  };
  return flow;
}

/**
 * "Download a move file" (this app's account is the old one): the account's
 * data, signed by this server for `to`, saved as a file.
 */
export async function exportMoveFile(deps: { auth: AuthService; directory: DirectoryService; accounts: NetworkAccounts }, to: string): Promise<MoveFile> {
  const fed = await mainFederation(deps.accounts);
  const data = await collectMoveData(deps.directory, loadLocalServers());
  const file = await exportMove(deps.auth, fed?.moves, to, data);
  downloadMoveFile(file);
  return file;
}
