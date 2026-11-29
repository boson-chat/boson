// Account moves (auth docs/federation.md#account-moves): bring an account
// from one Boson server (the old one, e.g. alice@ircforever.org) into the
// account on this one (bob@boson.chat).
//
//   new  POST moves.requests_endpoint {from}         (new token) → {move: {id}, ticket}
//   old  POST moves.move_endpoint {to, ticket, data}  (old token) → {moved: {moved_to}}
//          (the old server signs the bundle and sends it to the new one
//           itself, only if it trusts it)
//   new  GET  moves.requests_endpoint/{id}           (new token) → {status: completed, data}
//   app  applies data to this account: saved servers, settings, networks,
//        picture (the new server's auth already took the display name)
//
// The export file is the same bundle, downloaded from the old server and
// uploaded here (moves.import_endpoint) when the servers don't work with
// each other directly.
//
// What moves: profile, synced settings, saved servers (and their
// channels), networks added by hand. Never chat history, passwords, the
// identity key or saved NickServ / bouncer passwords. Registered nicks and
// channel ownership stay on the old server's IRC.

import { AuthError, type AuthService } from '../auth/auth.service';
import type { DirectoryService } from '../directory/directory.service';
import type { User } from '../directory/directory.types';
import type { LocalServer } from '../directory/local-servers';
import type { SavedServerSession, SavedSession } from '../session/session.store';
import { SYNCED_PREF_KEYS, type SyncedPrefs } from '../prefs-sync/prefs-sync';
import type { MovesInfo } from './federation';

// ---- the bundle content (validated again by both servers) ----

export interface MoveProfile {
  display_name?: string;
  avatar_url?: string;
}

export interface MoveSettings {
  updated_at: number;
  values: Record<string, string>;
}

export interface MoveServer {
  id: string;
  name: string;
  hostname: string;
  port: number;
  tls: boolean;
  channels: string[];
  active_channel?: string;
  channel_order?: string[];
}

export interface MoveServers {
  servers: MoveServer[];
  active_server_id?: string;
}

export interface MoveNetwork {
  name: string;
  hostname: string;
  port: number;
  tls: boolean;
  tls_insecure?: boolean;
}

export interface MoveData {
  profile: MoveProfile;
  settings?: MoveSettings;
  servers?: MoveServers;
  networks?: MoveNetwork[];
}

// What happens to the old account: a read-only pointer (the default), kept
// as it is, or deleted 30 days after the move.
export type OldAccountChoice = 'pointer' | 'keep' | 'delete';

// The old server's record of the move.
export interface MovedInfo {
  moved_to: string;
  domain: string;
  old_account: OldAccountChoice;
  moved_at: string;
  delete_after: string | null;
}

// A move into this account.
export interface MoveImport {
  id: string;
  kind: 'transfer' | 'file';
  status: 'pending' | 'completed' | 'expired';
  from: string;
  identity: string | null;
  data: MoveData | null;
}

// An export file (what POST moves.export_endpoint answers).
export interface MoveFile {
  format: 'boson-move';
  version: 1;
  from: string;
  to: string;
  audience: string;
  expires_at: string;
  bundle: string;
}

// ---- errors ----

export type MoveErrorCode =
  | 'moves_off' | 'not_trusted' | 'blocked' | 'already_moved' | 'account_moved' | 'refused'
  | 'bad_ticket' | 'bad_bundle' | 'replayed' | 'expired' | 'unsupported' | 'same_server'
  | 'federated_account' | 'signed_out' | 'rate_limited' | 'invalid' | 'bad_file' | 'network' | 'unknown';

export class MoveError extends Error {
  constructor(public readonly code: MoveErrorCode, message: string, public readonly status = 0) {
    super(message);
    this.name = 'MoveError';
  }
}

const CODES: Record<string, MoveErrorCode> = {
  moves_off: 'moves_off', federation_off: 'moves_off', domain_not_trusted: 'not_trusted', domain_blocked: 'blocked',
  already_moved: 'already_moved', account_moved: 'account_moved', move_refused: 'refused', bad_ticket: 'bad_ticket',
  bad_bundle: 'bad_bundle', replayed: 'replayed', federated_account: 'federated_account', rate_limited: 'rate_limited',
  too_many_move_requests: 'rate_limited', invalid_request: 'invalid', discovery_failed: 'network', signed_out: 'signed_out',
};

/** Any error from a move call, as a MoveError (the server's message kept). */
export function toMoveError(err: unknown): MoveError {
  if (err instanceof MoveError) return err;
  if (err instanceof AuthError) {
    if (err.code === 'network') return new MoveError('network', err.message, 0);
    const code = CODES[err.code] ?? (err.status === 401 ? 'signed_out' : err.status === 404 || err.status === 405 ? 'unsupported' : 'unknown');
    return new MoveError(code, err.message, err.status);
  }
  return new MoveError('unknown', err instanceof Error ? err.message : String(err));
}

function sentence(s: string): string {
  const t = s.trim().replace(/\.$/, '');
  if (!t) return '';
  // "boson.chat refused …" keeps its domain as written.
  const first = t.split(' ', 1)[0]!;
  return `${first.includes('.') ? t : `${t.charAt(0).toUpperCase()}${t.slice(1)}`}.`;
}

/** A sentence for the move dialog. */
export function describeMoveError(err: unknown, c: { from?: string; to?: string } = {}): string {
  const e = toMoveError(err);
  const from = c.from || 'the other server';
  const to = c.to || 'this server';
  switch (e.code) {
    case 'moves_off':
    case 'not_trusted':
    case 'blocked':
    case 'refused':
    case 'invalid':
      return sentence(e.message) || `${from} and ${to} can't move accounts between them.`;
    case 'already_moved':
      return sentence(e.message) || 'That account already moved.';
    case 'account_moved':
      return 'That account already moved to another server.';
    case 'bad_ticket':
    case 'expired':
      return 'The move took too long and expired. Start again.';
    case 'bad_bundle':
      return `${to} couldn't verify the move from ${from}. Start again.`;
    case 'replayed':
      return 'That move was already used. Start again.';
    case 'unsupported':
      return `${from} can't move accounts yet.`;
    case 'same_server':
      return `That's ${to}, the server you're on.`;
    case 'federated_account':
      return 'Moves need an account of the server itself, not one signed in from somewhere else.';
    case 'signed_out':
      return `Your sign-in to ${from} ended. Sign in again and retry.`;
    case 'rate_limited':
      return 'Too many moves started. Wait a few minutes and try again.';
    case 'bad_file':
      return sentence(e.message) || "That isn't a Boson move file.";
    case 'network':
      return sentence(e.message) || "Couldn't reach the server. Check your connection and try again.";
    default:
      return `The move didn't work${e.message ? `: ${e.message.replace(/\.$/, '')}` : ''}.`;
  }
}

// ---- gathering the old account's data ----

const syncedKeys: ReadonlySet<string> = new Set(SYNCED_PREF_KEYS);

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

function savedServers(payload: unknown): MoveServers | undefined {
  if (!payload || typeof payload !== 'object') return undefined;
  const p = payload as Partial<SavedSession>;
  if (!Array.isArray(p.servers)) return undefined;
  const servers: MoveServer[] = [];
  for (const s of p.servers as SavedServerSession[]) {
    const sv = s?.server;
    if (!sv || typeof sv.id !== 'string' || typeof sv.hostname !== 'string' || typeof sv.port !== 'number' || sv.parked) continue;
    servers.push({
      id: sv.id, name: str(sv.name, 100) || sv.hostname, hostname: sv.hostname, port: sv.port, tls: !!sv.tls,
      channels: Array.isArray(s.channels) ? s.channels.filter((c): c is string => typeof c === 'string') : [],
      ...(typeof s.activeChannel === 'string' && s.activeChannel ? { active_channel: s.activeChannel } : {}),
      ...(Array.isArray(s.channelOrder) && s.channelOrder.length ? { channel_order: s.channelOrder } : {}),
    });
  }
  return {
    servers,
    ...(typeof p.activeServerId === 'string' && servers.some((s) => s.id === p.activeServerId) ? { active_server_id: p.activeServerId } : {}),
  };
}

function syncedSettings(payload: unknown): MoveSettings | undefined {
  const prefs = (payload as { prefs?: SyncedPrefs } | null)?.prefs;
  if (!prefs || typeof prefs !== 'object' || !prefs.values || typeof prefs.values !== 'object') return undefined;
  const values: Record<string, string> = {};
  for (const [k, v] of Object.entries(prefs.values)) if (syncedKeys.has(k) && typeof v === 'string') values[k] = v;
  if (!Object.keys(values).length) return undefined;
  return { updated_at: typeof prefs.updatedAt === 'number' && prefs.updatedAt > 0 ? Math.floor(prefs.updatedAt) : 0, values };
}

/**
 * The bundle content from the old account: its profile (/me), its synced
 * session (/me/session: saved servers and settings) and the networks
 * added by hand on this device.
 */
export function buildMoveData(src: { me: Pick<User, 'display_name' | 'avatar_url'> | null; saved: unknown; networks: ReadonlyArray<LocalServer> }): MoveData {
  const profile: MoveProfile = {};
  const name = str(src.me?.display_name, 64);
  if (name) profile.display_name = name;
  if (typeof src.me?.avatar_url === 'string' && src.me.avatar_url.startsWith('https://')) profile.avatar_url = src.me.avatar_url;
  const data: MoveData = { profile };
  const servers = savedServers(src.saved);
  if (servers?.servers.length) data.servers = servers;
  const settings = syncedSettings(src.saved);
  if (settings) data.settings = settings;
  const networks = src.networks.map((n) => ({
    name: str(n.name, 100) || n.hostname, hostname: n.hostname, port: n.port, tls: !!n.tls,
    ...(n.tls && n.tlsInsecure ? { tls_insecure: true } : {}),
  }));
  if (networks.length) data.networks = networks;
  return data;
}

/** Collects the old account's data through its API. */
export async function collectMoveData(oldApi: Pick<DirectoryService, 'getMe' | 'getSavedSession'>, networks: ReadonlyArray<LocalServer>): Promise<MoveData> {
  const [me, saved] = await Promise.all([
    oldApi.getMe().catch(() => null),
    oldApi.getSavedSession().catch(() => null),
  ]);
  return buildMoveData({ me, saved, networks });
}

// What the consent screen lists.
export interface MoveSummary {
  displayName: string;
  picture: boolean;
  servers: number;
  channels: number;
  networks: number;
  settings: boolean;
}

export function summarize(d: MoveData): MoveSummary {
  const servers = d.servers?.servers ?? [];
  return {
    displayName: d.profile.display_name ?? '',
    picture: !!d.profile.avatar_url,
    servers: servers.length,
    channels: servers.reduce((n, s) => n + s.channels.length, 0),
    networks: d.networks?.length ?? 0,
    settings: !!d.settings && Object.keys(d.settings.values).length > 0,
  };
}

// ---- applying it to this account ----

const hostKey = (h: string, p: number): string => `${h.toLowerCase()}:${p}`;

/**
 * This account's saved servers with the moved ones added: a server
 * already here (same id, or same host and port) gets the channels it
 * doesn't have; the others are appended. The active server stays.
 * idMap renames servers (a moved network added here under a new id).
 */
export function mergeServers(current: SavedSession | null, incoming: MoveServers | undefined, idMap: ReadonlyMap<string, string> = new Map()): { session: SavedSession; added: number; channels: number } {
  const session: SavedSession = current
    ? { servers: current.servers.map((s) => ({ ...s, channels: [...s.channels] })), activeServerId: current.activeServerId }
    : { servers: [], activeServerId: null };
  let added = 0;
  let channels = 0;
  for (const m of incoming?.servers ?? []) {
    const id = idMap.get(m.id) ?? m.id;
    const have = session.servers.find((s) => s.server.id === id || hostKey(s.server.hostname, s.server.port) === hostKey(m.hostname, m.port));
    if (have) {
      const known = new Set(have.channels.map((c) => c.toLowerCase()));
      for (const c of m.channels) {
        if (!known.has(c.toLowerCase())) {
          have.channels.push(c);
          known.add(c.toLowerCase());
          channels++;
        }
      }
      if (have.server.parked) have.server = { ...have.server, parked: false };
      continue;
    }
    session.servers.push({
      server: { id, name: m.name, hostname: m.hostname, port: m.port, tls: m.tls },
      channels: [...m.channels],
      activeChannel: m.active_channel ?? null,
      ...(m.channel_order?.length ? { channelOrder: [...m.channel_order] } : {}),
    });
    added++;
    channels += m.channels.length;
  }
  if (!session.activeServerId && incoming?.active_server_id) {
    const id = idMap.get(incoming.active_server_id) ?? incoming.active_server_id;
    if (session.servers.some((s) => s.server.id === id)) session.activeServerId = id;
  }
  return { session, added, channels };
}

/** This device's synced settings with the moved ones over them. */
export function mergeSettings(current: SyncedPrefs, incoming: MoveSettings | undefined, now: number): SyncedPrefs | null {
  if (!incoming) return null;
  const values = { ...current.values };
  let changed = false;
  for (const [k, v] of Object.entries(incoming.values)) {
    if (syncedKeys.has(k) && typeof v === 'string') {
      values[k] = v;
      changed = true;
    }
  }
  return changed ? { updatedAt: now, values } : null;
}

export interface ApplyReport {
  serversAdded: number;
  channelsAdded: number;
  networksAdded: number;
  settings: boolean;
  // copied: the old picture is now this account's; kept: this account
  // already had one; failed: it couldn't be copied; none: there was none.
  picture: 'copied' | 'kept' | 'failed' | 'none';
}

// Where applying writes (this app's own stores and this account's API).
export interface ApplyTarget {
  directory: Pick<DirectoryService, 'getMe' | 'uploadAvatar' | 'putSavedSession'>;
  loadSession(): SavedSession | null;
  saveSession(s: SavedSession): void;
  collectPrefs(): SyncedPrefs;
  applyPrefs(p: SyncedPrefs): void;
  localServers(): LocalServer[];
  addLocalServer(n: Omit<LocalServer, 'id'>): LocalServer;
  fetchImage(url: string): Promise<Blob>;
  now(): number;
}

/** Applies a completed move to this account. Never throws for the picture. */
export async function applyMoveData(d: MoveData, t: ApplyTarget): Promise<ApplyReport> {
  const report: ApplyReport = { serversAdded: 0, channelsAdded: 0, networksAdded: 0, settings: false, picture: 'none' };

  // Networks added by hand: added here (an existing host:port is kept);
  // a saved server pointing at one follows its id here.
  const idMap = new Map<string, string>();
  const have = new Map(t.localServers().map((l) => [hostKey(l.hostname, l.port), l]));
  for (const n of d.networks ?? []) {
    const k = hostKey(n.hostname, n.port);
    let local = have.get(k);
    if (!local) {
      local = t.addLocalServer({ name: n.name, hostname: n.hostname, port: n.port, tls: n.tls, ...(n.tls_insecure ? { tlsInsecure: true } : {}) });
      have.set(k, local);
      report.networksAdded++;
    }
    for (const s of d.servers?.servers ?? []) if (hostKey(s.hostname, s.port) === k && s.id !== local.id) idMap.set(s.id, local.id);
  }

  const merged = mergeServers(t.loadSession(), d.servers, idMap);
  report.serversAdded = merged.added;
  report.channelsAdded = merged.channels;
  if (merged.added || merged.channels) t.saveSession(merged.session);

  const prefs = mergeSettings(t.collectPrefs(), d.settings, t.now());
  if (prefs) {
    t.applyPrefs(prefs);
    report.settings = true;
  }

  // The synced copy, so this account's other devices get it too.
  if (report.serversAdded || report.channelsAdded || report.settings) {
    await t.directory.putSavedSession({ ...(t.loadSession() ?? {}), prefs: t.collectPrefs() });
  }

  if (d.profile.avatar_url) {
    try {
      const me = await t.directory.getMe();
      if (me?.avatar_url) {
        report.picture = 'kept';
      } else {
        const img = await t.fetchImage(d.profile.avatar_url);
        if (!img.size || !/^image\//.test(img.type)) throw new Error('not an image');
        await t.directory.uploadAvatar(img);
        report.picture = 'copied';
      }
    } catch {
      report.picture = 'failed';
    }
  }
  return report;
}

// ---- the calls ----

type Requester = Pick<AuthService, 'request'>;

function need(endpoint: string | undefined, what: string): string {
  if (!endpoint) throw new MoveError('unsupported', `${what} can't move accounts yet.`);
  return endpoint;
}

/** New server: start a move from domain → {id, ticket}. */
export async function requestMove(newAuth: Requester, moves: MovesInfo | undefined, from: string): Promise<{ id: string; ticket: string }> {
  if (!moves?.in) throw new MoveError('moves_off', "This server doesn't accept accounts moved from other servers.");
  try {
    const r = await newAuth.request<{ move?: { id?: string }; ticket?: string }>('POST', need(moves.requests_endpoint, 'This server'), { from });
    if (!r?.move?.id || typeof r.ticket !== 'string' || !r.ticket) throw new MoveError('unknown', 'The server sent no move request.');
    return { id: r.move.id, ticket: r.ticket };
  } catch (err) {
    throw toMoveError(err);
  }
}

/** Old server: send the account to `to` (it signs and delivers the bundle). */
export async function sendMove(oldAuth: Requester, moves: MovesInfo | undefined, req: {
  to: string; ticket: string; oldAccount: OldAccountChoice; data: MoveData; fromName?: string;
}): Promise<MovedInfo> {
  if (!moves?.out) throw new MoveError('moves_off', `${req.fromName || 'That server'} doesn't let accounts move to other servers.`);
  try {
    const r = await oldAuth.request<{ moved?: MovedInfo }>('POST', need(moves.move_endpoint, req.fromName || 'That server'), {
      to: req.to, ticket: req.ticket, old_account: req.oldAccount, data: req.data,
    });
    if (!r?.moved?.moved_to) throw new MoveError('unknown', 'The old server sent no answer.');
    return r.moved;
  } catch (err) {
    throw toMoveError(err);
  }
}

/** New server: a move into this account. */
export async function getMoveImport(newAuth: Requester, moves: MovesInfo | undefined, id: string): Promise<MoveImport> {
  try {
    return await newAuth.request<MoveImport>('GET', `${need(moves?.requests_endpoint, 'This server')}/${encodeURIComponent(id)}`);
  } catch (err) {
    throw toMoveError(err);
  }
}

/** Old server: an export file for `to`. */
export async function exportMove(auth: Requester, moves: MovesInfo | undefined, to: string, data: MoveData): Promise<MoveFile> {
  if (!moves?.out) throw new MoveError('moves_off', "This server doesn't let accounts move to other servers.");
  try {
    const f = await auth.request<MoveFile>('POST', need(moves.export_endpoint, 'This server'), { to, data });
    return parseMoveFile(JSON.stringify(f));
  } catch (err) {
    throw toMoveError(err);
  }
}

/** New server: take an export file's bundle into this account. */
export async function importMove(newAuth: Requester, moves: MovesInfo | undefined, file: MoveFile): Promise<MoveImport> {
  if (!moves?.in) throw new MoveError('moves_off', "This server doesn't accept accounts moved from other servers.");
  try {
    return await newAuth.request<MoveImport>('POST', need(moves.import_endpoint, 'This server'), { bundle: file.bundle });
  } catch (err) {
    throw toMoveError(err);
  }
}

// The old server's view of this account (GET /v1/me/move).
export interface MoveState {
  moved: MovedInfo | null;
  moved_from: string | null;
}

export async function getMoveState(auth: Requester): Promise<MoveState> {
  try {
    const r = await auth.request<Partial<MoveState>>('GET', '/v1/me/move');
    return { moved: r?.moved ?? null, moved_from: typeof r?.moved_from === 'string' ? r.moved_from : null };
  } catch (err) {
    const e = toMoveError(err);
    // Servers that predate moves.
    if (e.code === 'unsupported') return { moved: null, moved_from: null };
    throw e;
  }
}

export async function setOldAccount(auth: Requester, choice: OldAccountChoice): Promise<MovedInfo> {
  try {
    const r = await auth.request<{ moved: MovedInfo }>('PATCH', '/v1/me/move', { old_account: choice });
    return r.moved;
  } catch (err) {
    throw toMoveError(err);
  }
}

export async function undoMove(auth: Requester): Promise<void> {
  try {
    await auth.request('DELETE', '/v1/me/move');
  } catch (err) {
    throw toMoveError(err);
  }
}

// ---- export files ----

const MAX_FILE_BYTES = 600 * 1024;

/** An export file's text, checked (not verified: the new server does that). */
export function parseMoveFile(text: string): MoveFile {
  if (text.length > MAX_FILE_BYTES) throw new MoveError('bad_file', 'That file is too big to be a Boson move file.');
  let v: Partial<MoveFile>;
  try { v = JSON.parse(text) as Partial<MoveFile>; } catch { throw new MoveError('bad_file', "That isn't a Boson move file."); }
  if (!v || v.format !== 'boson-move' || v.version !== 1 || typeof v.bundle !== 'string' || v.bundle.split('.').length !== 3) {
    throw new MoveError('bad_file', "That isn't a Boson move file.");
  }
  if (typeof v.expires_at === 'string' && Date.parse(v.expires_at) < Date.now()) {
    throw new MoveError('expired', 'That move file has expired. Download a new one from your old server.');
  }
  return {
    format: 'boson-move', version: 1, bundle: v.bundle,
    from: typeof v.from === 'string' ? v.from : '', to: typeof v.to === 'string' ? v.to : '',
    audience: typeof v.audience === 'string' ? v.audience : '', expires_at: typeof v.expires_at === 'string' ? v.expires_at : '',
  };
}

/** alice@ircforever.org → alice@ircforever.org.boson-move.json */
export function moveFileName(f: Pick<MoveFile, 'from'>): string {
  const base = f.from.replace(/[^a-zA-Z0-9@._-]+/g, '_') || 'account';
  return `${base}.boson-move.json`;
}

/** Saves the file (the browser's download). */
export function downloadMoveFile(f: MoveFile): void {
  try {
    const url = URL.createObjectURL(new Blob([JSON.stringify(f, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = moveFileName(f);
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    /* no downloads here */
  }
}
