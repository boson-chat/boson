import { isPasswordless, type AuthService } from '../../modules/auth';
import { ChatService, type ChatState } from '../../modules/chat';
import { DEFAULT_WINDOWS } from '../../modules/chat/chat.service';
import { createOlderStore, type OlderStore } from '../../modules/history/older-store';
import { seenNamespace, seenStoreFor } from '../../modules/seen';
import { readMarkerStoreFor } from '../../modules/chat/read-markers';
import { collectPrefs, onLocalPrefsChange, reconcilePrefs } from '../../modules/prefs-sync/prefs-sync';
import { loadServicesVerdict, servicesVerdicts } from '../../modules/chat/services-verdict';
import { loadServerNick, saveServerNick, serverNickKey } from '../../modules/identity/server-nick';
import { registerForSignOut, signOut as signOutEverywhere } from '../../modules/signout/sign-out';
import { PresenceService } from '../../modules/chat/presence.service';
import { setAvatar } from '../../modules/chat/avatar-cache';
import { getServiceCredentialsStore } from '../../modules/chat/services-credentials';
import { getBouncerStore } from '../../modules/chat/bouncer.store';
import { getNotifier } from '../../modules/ui/notifier';
import { getPushManager } from '../../modules/push/push.manager';
import { getWindowBridge } from '../../shared/window-controls';
import { parseZncNetworks } from '../../modules/chat/znc.parse';
import { BOUNCER_NETWORKS_CAP, bouncerNetworkNames, parseBouncerNetworkArgs, type BouncerNetwork } from '../../modules/chat/bouncer-networks.parse';
import type { DirectoryService, Server, User } from '../../modules/directory';
import type { BouncerUpstreamState, EngineClient, EngineState, ServerSession } from '../../modules/engine';
import type { ChatHistoryStore } from '../../modules/history';
import type { IdentityService } from '../../modules/identity';
import { sanitizeIrcNick } from '../../modules/identity/nick';
import { SessionStore, withLocalCursor, applyChannelOrder, channelKey, mergeChannelOrder, type SavedServer, type SavedServerBouncer, type SavedSession } from '../../modules/session';
import {
  addLocalServer,
  loadLocalServers,
  localServersSnapshot,
  mergeWithLocal,
  removeLocalServer,
  type LocalServer,
} from '../../modules/directory/local-servers';
import {
  LegacyBrowser,
  type DirectoryBrowser,
  type BrowseParams,
} from '../../modules/directory/multi-directory';
import type { Facets, HostingApi, NetworkSort } from '../../modules/directory/network-api';
import type { NetworkDirectories } from '../../modules/directory/networks';
import { findListing } from '../../modules/directory/listing-match';
import { AUTOJOIN_DELAY_MS, autojoinDone, channelsToAutojoin, markAutojoinDone } from '../../modules/directory/autojoin';
import {
  autojoinWho, markNetworkAutojoined, networkAutojoinChannels, networkAutojoined, networkChannelsToJoin,
} from '../../modules/directory/network-autojoin';
import { getNetworkAccounts, type NetworkAccounts, type NetworkLink } from '../../modules/netauth/network-accounts';
import { isAccountRequired, isAccountRequiredText, isSaslFailure, resolveIrcLogin } from '../../modules/netauth/irc-login';
import { requestThread } from '../../modules/chat/thread-nav';

// A dropped connection's conversations, handed to its replacement.
type ConversationCarry = ReturnType<ChatService['exportConversations']>;

// DirectoryBloc owns the directory + connect + session-restore flow. The
// DirectoryScreen view layer subscribes to this bloc and dispatches user
// intents back through public methods. Mirrors the convention used by
// ChatService / AuthService: private state, `getState()`, `subscribe()`.

// Per-server connection bundle exposed by the bloc state. Consumers see an
// immutable snapshot — internal storage uses the mutable `Connection` shape.
export interface DirectoryConnection {
  serverId: string;
  server: Server | SavedServer;
  chat: ChatService;
  engineState: EngineState;
  // Most recent engine/IRC-level error for this connection. Surfaced in the
  // disconnected splash so users see *why* a session dropped instead of a
  // bare "Disconnected." Cleared when the connection reaches `connected`.
  error: string | null;
  // Auto-reconnect state for this connection. `active` is true while the
  // bloc is in the auto-reconnect cycle — either waiting for the next
  // backoff timer to fire OR actively running a connect attempt. Goes
  // false when (a) we reach `connected`, (b) the user clicks Cancel, or
  // (c) the user disconnects explicitly.
  reconnect: { active: boolean };
  // Bouncer upstream state: whether the bouncer (ZNC) is itself connected
  // to the real IRC network. `engineState === 'connected'` only means the
  // link to the bouncer is up. Null for direct connections / until the
  // engine reports.
  bouncerUpstream: BouncerUpstreamState | null;
}

interface Connection {
  serverId: string;
  server: Server | SavedServer;
  chat: ChatService;
  session: ServerSession;
  engineState: EngineState;
  error: string | null;
  bouncerUpstream: BouncerUpstreamState | null;
  // How this connection reached its server: 'direct', or the bouncer
  // settings it used (see bouncerTarget). In memory only — includes the
  // bouncer password. A change re-routes the connection.
  target: string;
  unsubscribeState: () => void;
  unsubscribeBouncerUpstream: () => void;
  unsubscribeChat: () => void;
  unsubscribePresence: () => void;
  // Push notifications for this server (modules/push).
  unsubscribePush?: () => void;
}

interface AutoReconnectState {
  // True once the user has clicked Cancel. Sticky: a fresh attempt
  // requires an explicit Reconnect click to clear this.
  cancelled: boolean;
  // Failed-attempt counter, used to pick the backoff delay. Reset to
  // zero on every successful 'connected'.
  attempts: number;
  // Timer for the next attempt during a backoff wait. Null while we're
  // actively running an attempt (engineState 'connecting') or after
  // we've reached 'connected' / been cancelled.
  nextAttemptTimer: ReturnType<typeof setTimeout> | null;
  // Cancelled because of a setup problem (password rejected, network not on
  // the bouncer), not by the user: lifted by the next successful connect,
  // i.e. once they've fixed it.
  cancelledForError?: boolean;
}

// Backoff schedule: 1s, 2s, 4s, 8s, 15s, 15s, 15s, … capped so we
// keep trying indefinitely without hammering the server. The user
// can always click Reconnect to skip whatever delay is pending.
const AUTO_RECONNECT_BACKOFF_MS = [1000, 2000, 4000, 8000, 15000];
// Back in the foreground after at least this long hidden (a phone app is
// suspended within seconds of leaving the screen): check the connections
// are still alive, and bring dropped ones back without waiting out their
// backoff — its timers were frozen while suspended.
const RESUME_AFTER_HIDDEN_MS = 10_000;
// The engine's probe gives a connection 5s to answer; a dead one has been
// dropped by then, so retry once more just after.
const RESUME_RECHECK_MS = 5_500;
// Startup loads (the profile, the synced session, the directory list) that
// failed — offline at launch, an API blip — are retried on this backoff
// (doubling, capped) until they answer, and at once when the network comes
// back or the window wakes. Before, one failure stuck the app on
// "Reconnecting…" / an empty list until it was relaunched.
const STARTUP_RETRY_BASE_MS = 1_000;
const STARTUP_RETRY_MAX_MS = 30_000;

const BOUNCER_REROUTE_DEBOUNCE_MS = 500;
// Restoring channels through a bouncer: once it is on the network, wait for
// its channel JOINs to go quiet this long (capped) before joining the rest.
const BOUNCER_REJOIN_QUIET_MS = 4_000;
const BOUNCER_REJOIN_MAX_MS = 30_000;

// Identifies how a connection reaches its server: 'direct', or the bouncer
// settings it was made with. `profile` is the usable (enabled) profile, or
// null when the connection doesn't go through one.
function bouncerTarget(
  route: SavedServerBouncer | undefined,
  profile: { host: string; port: number; tls: boolean; tlsInsecure?: boolean; username: string; password: string; floodControl?: boolean } | null,
): string {
  if (!route?.route || !profile) return 'direct';
  return JSON.stringify([profile.host, profile.port, profile.tls, !!profile.tlsInsecure, profile.username, profile.password, (route.network ?? '').trim(), profile.floodControl !== false]);
}

// A listing updated by an owner call. The response leaves out an image it
// no longer has, so a removed icon/banner must not survive from the old row.
function mergeListing(row: Server, updated: Server): Server {
  return { ...row, ...updated, icon_url: updated.icon_url, banner_url: updated.banner_url };
}

export interface DirectoryState {
  me: User | null | undefined;
  servers: Server[] | null;
  filteredServers: Server[] | null;
  query: string;
  language: string;
  // Tag filter ('' = any) and sort order ('' = the directory's default).
  tag: string;
  sort: NetworkSort | '';
  showNsfw: boolean;
  error: string | null;
  // Paging (multi-directory browse): more rows to load, and a load in flight.
  hasMore: boolean;
  loadingMore: boolean;
  // Tag + language counts across the enabled directories; null until loaded
  // (or with the legacy API, which has none).
  facets: Facets | null;
  // Rows came from the legacy /servers fallback (no directory answered).
  legacyDirectory: boolean;
  // Directories that didn't answer the last search while others did.
  directoryFailures: ReadonlyArray<{ source: string; message: string }>;
  // The directories filter + sort server-side (/v1): the tag and sort
  // controls apply. False for the legacy /servers list.
  serverFilters: boolean;
  // More than one directory is enabled: cards show which one lists them.
  multiDirectory: boolean;
  // True while a search / refresh refetch of the list is in flight. The
  // initial load is covered by `servers === null`.
  searching: boolean;
  // All currently-open connections, ordered by insertion. The active one is
  // identified by `activeServerId`.
  connections: ReadonlyArray<DirectoryConnection>;
  // The directory listing of each open connection, by serverId, when known:
  // its row in the loaded browse page (matched by id, legacy id or address,
  // see findListing), else the last one seen or looked up. Where the rail
  // icon, sidebar banner and the owner Edit tab come from.
  listings: Readonly<Record<string, Server>>;
  activeServerId: string | null;
  showChat: boolean;
  // True from the moment a saved-session restore kicks off until either the
  // engine reaches `connected` (and `showChat` flips) or the restore aborts.
  // The view uses this to render a splash instead of the directory list,
  // so users don't see the directory flash before chat loads.
  restoring: boolean;
  // True when the directory list should be presented as an overlay modal on
  // top of an active chat — i.e. the user clicked the `+` in the server rail
  // to add/switch servers. Independent of `showChat`: the IRC session keeps
  // running while the modal is open.
  serverBrowserOpen: boolean;
  // The Boson backend's nick-claim switch (GET /config): null while
  // unknown (not loaded yet, or an older backend), then true/false.
  // A 403 nick_claim_disabled flips it to false mid-session.
  nickClaimEnabled: boolean | null;
}

// Pull the snapshot for the active connection, or null if none/disconnected.
// View code that used to read `state.chat`, `state.connectedServer`, etc.
// goes through these helpers instead.
export function activeConnection(state: DirectoryState): DirectoryConnection | null {
  if (state.activeServerId === null) return null;
  return state.connections.find((c) => c.serverId === state.activeServerId) ?? null;
}

// Aggregate engine state for the engine pill: returns 'connected' if any
// connection is connected, 'connecting' if any is mid-handshake, 'idle' if
// there are no connections, else 'disconnected'.
export function aggregateEngineState(state: DirectoryState): EngineState {
  if (state.connections.length === 0) return 'idle';
  if (state.connections.some((c) => c.engineState === 'connected')) return 'connected';
  if (state.connections.some((c) => c.engineState === 'connecting')) return 'connecting';
  return 'disconnected';
}

export type DirectoryListener = (s: DirectoryState) => void;

export interface DirectoryBlocDeps {
  auth: AuthService;
  directory: DirectoryService;
  identity: IdentityService;
  engine: EngineClient | null;
  sessionStore?: SessionStore;
  // Optional chat-message history store. When provided alongside a resolvable
  // userId (via getUserId()), ChatService is constructed with per-channel
  // persistence enabled. When either is missing, the bloc falls back to the
  // legacy in-memory-only behaviour.
  history?: ChatHistoryStore;
  getUserId?: () => string | null;
  // Guest mode: when set, the bloc uses this nick as a synthetic User and
  // skips the backend /me call entirely. Servers list is still fetched.
  guestNick?: string;
  // The network directories (multi-source /v1 browse, owner calls). Absent:
  // the legacy single-page /servers list from `directory`.
  networks?: NetworkDirectories;
  // Accounts on self-hosted networks ("Sign in to <network>"): the IRC
  // login with the network's own account. Default: the app's instance
  // (null without the desktop shell).
  netAccounts?: NetworkAccounts | null;
}

const SEARCH_DEBOUNCE_MS = 200;

// Bouncer network-discovery probe (DirectoryBloc.discoverBouncerNetworks).
const BOUNCER_PROBE_ID = '__bouncer-probe__';
// How long to wait for the bouncer's welcome (001) before giving up.
const BOUNCER_PROBE_WELCOME_MS = 10000;
// After 001, how long to collect *status reply lines before resolving.
const BOUNCER_PROBE_CAPTURE_MS = 4000;
// How long a probe stays open while the bouncer waits for the sign-in to be
// allowed on its website (evrd's sign-in links last 5 minutes).
const BOUNCER_PROBE_APPROVAL_MS = 5 * 60_000;

// A bouncer asking for its sign-in to be allowed on its website: what it
// said, and the link in it.
export const BOUNCER_DISCOVERY_CANCELLED = 'Bouncer discovery cancelled.';

export interface BouncerApproval {
  message: string;
  url: string;
}

const URL_RE = /https?:\/\/[^\s<>"']+/;

export class DirectoryBloc {
  private readonly auth: AuthService;
  private readonly directory: DirectoryService;
  private readonly identity: IdentityService;
  private readonly engine: EngineClient | null;
  private readonly sessionStore: SessionStore;
  private readonly history: ChatHistoryStore | null;
  private readonly getUserId: () => string | null;
  private readonly netAccountsDep: NetworkAccounts | null | undefined;
  // Servers to connect to as a guest next time though signed in to their
  // network (the user chose that after the IRC server refused the token).
  private readonly guestOnce = new Set<string>();

  private me: User | null | undefined = undefined;
  private servers: Server[] | null = null;
  private searching = false;
  private query = '';
  // One bouncer network-discovery probe at a time.
  private bouncerProbeInFlight = false;
  private cancelBouncerProbe: (() => void) | null = null;
  private language = 'all';
  private tag = '';
  private sort: NetworkSort | '' = '';
  private hasMore = false;
  private loadingMore = false;
  private facets: Facets | null = null;
  private legacyDirectory = false;
  private directoryFailures: ReadonlyArray<{ source: string; message: string }> = [];
  private readonly browser: DirectoryBrowser;
  private readonly networks: NetworkDirectories | null;
  private showNsfw = false;
  private error: string | null = null;
  // Insertion-ordered map of serverId → connection. We rely on Map's
  // insertion order so the ServerRail renders tiles in the order the user
  // added them.
  private readonly connections = new Map<string, Connection>();
  // A nick change the user asked for that the server hasn't answered yet,
  // per user + server (serverNickKey): a reconnect before the answer makes
  // it on the next connection (ChatService deps.pendingNick). In memory:
  // "right after", not across restarts.
  private readonly pendingNicks = new Map<string, string>();
  private activeServerId: string | null = null;
  private serverBrowserOpen = false;
  private nickClaimEnabled: boolean | null = null;

  private readonly listeners = new Set<DirectoryListener>();
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  // A deep-link join parsed before `me` was loaded — `connectWith` bails
  // when `me.handle` is missing, so the join would silently no-op
  // during the load-initial race window. Stashed here and replayed by
  // `maybeFlushPendingDeepLink()` once `me` lands.
  private pendingDeepLinkJoin: {
    host: string;
    port: number;
    tls: boolean;
    name?: string;
  } | null = null;
  // Per-server auto-reconnect state. When a connection drops, the bloc
  // schedules a fresh connect attempt with exponential backoff. The
  // user can override via the disconnected splash:
  //   - "Reconnect now" (manual) clears the cancelled flag and skips
  //     the pending backoff timer, kicking off an attempt immediately.
  //   - "Cancel" sets cancelled=true, clears the timer, and the cycle
  //     stops; the user has to click Reconnect manually to resume.
  // `cancelled` is sticky across attempts within a wedge, so a single
  // Cancel click won't immediately re-arm on the next drop.
  private autoReconnect = new Map<string, AutoReconnectState>();
  // Backend session-sync plumbing. Single debounced PUT collapses bursts of
  // SessionStore mutations (e.g. JOIN echoes during reconnect) into one
  // network round-trip. Unsubscribe + timer cleared on dispose.
  private unsubscribeSessionSync: (() => void) | null = null;
  private sessionSyncTimer: ReturnType<typeof setTimeout> | null = null;

  // Channels we still need to (re)join for the just-restored server once
  // its engine reaches connected state. Keyed by serverId for forward-compat
  // with multi-server restore.
  private pendingJoins = new Map<string, string[]>();
  // The channel the user asked to join on a server's next `connected`
  // (queueJoin), by serverId: it takes the screen; restored ones don't.
  private requestedJoins = new Map<string, string>();
  // Listings connected from their card whose default channels
  // (autojoin_channels) still need joining on this first connect — see
  // modules/directory/autojoin.ts. Taken when the connection registers.
  private autojoinWanted = new Map<string, Server>();
  // Guard against double-restoring on repeated state notifications.
  private restored = false;
  // True while a restore is in flight — set when we know a saved session
  // exists and we've started the reconnect, cleared once the engine reaches
  // connected (showChat=true) or the restore fails / never starts.
  private restoring = false;
  // Latest list query token — drops late responses if a newer query started.
  private listToken = 0;
  // Startup loads still owed (see STARTUP_RETRY_*): /me, /me/session, the list.
  private profilePending = false;
  private remoteSessionPending = false;
  private listingFailed = false;
  private startupRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private startupAttempt = 0;
  private startupInFlight = false;

  // Mutable so DirectoryScreen can flip identity mid-session via
  // setIdentity() (guest ↔ account) without rebuilding the bloc.
  private guestNick: string | null;

  constructor(deps: DirectoryBlocDeps) {
    this.auth = deps.auth;
    this.netAccountsDep = deps.netAccounts;
    this.directory = deps.directory;
    this.networks = deps.networks ?? null;
    this.browser = deps.networks?.browser ?? new LegacyBrowser((p) => deps.directory.listServers(p));
    this.identity = deps.identity;
    this.engine = deps.engine;
    this.sessionStore = deps.sessionStore ?? new SessionStore();
    this.history = deps.history ?? null;
    this.guestNick = deps.guestNick ?? null;
    // Default reads the auth session synchronously. Tests can override.
    // In guest mode there's no account so this returns null — chat
    // persistence falls back to in-memory only, which is the right default
    // for an anonymous session.
    this.getUserId = deps.getUserId ?? (() => this.auth.getState().session?.user?.id ?? null);

    // Pre-flag the restoring state at construction time, BEFORE the view's
    // first render, so it never sees `restoring=false` with a saved session
    // still pending. The maybeRestoreSession() flow will clear it if a
    // restore can't actually proceed. Guest sessions also restore their
    // saved server set; identity isn't required for IRC connections.
    if (deps.engine && this.sessionStore.load()?.servers.some((s) => !s.server.parked)) {
      if (this.guestNick || this.keyNotNeeded() || this.identity.isUnlocked()) this.restoring = true;
    }

    // Desktop notifications: track window focus + route banner clicks back to
    // the originating server + channel.
    const notifier = getNotifier();
    notifier.start();
    // A push notification opened (a click in the browser, a tap on a
    // phone): the same as a banner's click, once the server is connected.
    this.unsubscribePushOpen = getPushManager().onOpen((serverId, channel) => this.activateFromNotification(serverId, channel));
    notifier.setOnActivate((serverId, channel, ev) => {
      // A reply's banner: the thread it's in opens once the channel shows.
      if (ev && channel && (ev.messageId || ev.msgid)) requestThread({ serverId, channel, messageId: ev.messageId, msgid: ev.msgid });
      this.activateFromNotification(serverId, channel);
    });

    // Bouncer profile changes (edited, turned off/on, or arriving late from
    // another device) re-route the connections that use it.
    this.unsubscribeBouncerProfile = getBouncerStore().subscribe(() => this.scheduleBouncerReroute());
    // Directories added, removed or switched in Settings: browse them.
    // Also while the first load is in flight: its answer is for the old list.
    this.unsubscribeSources = this.networks?.sources.subscribe(() => {
      if (this.disposed) return;
      this.refreshDirectory();
      this.loadFacets();
      this.loadOwned();
    }) ?? null;
    // The engine is back (its socket reopened — e.g. a new engine session
    // after a crash): bring dropped servers back now instead of waiting out
    // their backoff.
    this.unsubscribeEngineReconnect = this.engine?.onReconnect?.(() => this.reconnectDropped()) ?? null;
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibility);
    }
    // Leaving the page (a reload, a phone OS tearing the web view down):
    // send what the debounce is still holding.
    if (typeof window !== 'undefined') window.addEventListener('pagehide', this.onPageHide);
    // The network changed (the iOS shell's path monitor; a browser's
    // `online`): connections on the old network are dead though nothing
    // says so yet — check them now rather than at the ping timeout.
    if (typeof window !== 'undefined') {
      window.addEventListener('boson:network', this.onNetworkChange);
      window.addEventListener('online', this.onNetworkChange);
    }

    // Sign-out (from anywhere): stop pushing the saved session first, so the
    // wipe isn't synced to the account as an empty one; then disconnect.
    this.offSignOut = [
      registerForSignOut({ name: 'directory.session-sync', phase: 'stop', clearForSignOut: () => this.stopSessionSync() }),
      registerForSignOut({ name: 'directory.connections', phase: 'disconnect', clearForSignOut: () => this.disconnectForSignOut() }),
    ];

    void this.loadInitial();
  }

  private offSignOut: Array<() => void> = [];

  private stopSessionSync(): void {
    if (this.sessionSyncTimer) {
      clearTimeout(this.sessionSyncTimer);
      this.sessionSyncTimer = null;
    }
    this.unsubscribeSessionSync?.();
    this.unsubscribeSessionSync = null;
    // Not re-attached by a late /me/session answer.
    this.remoteSessionPending = false;
  }

  // Every connection: a real disconnect (QUIT), not dispose()'s detach,
  // which leaves the engine's sessions up for a later bloc to adopt. Then
  // nothing reconnects, and the saved servers are forgotten.
  private disconnectForSignOut(): void {
    this.stopSessionSync();
    for (const ar of this.autoReconnect.values()) {
      if (ar.nextAttemptTimer !== null) clearTimeout(ar.nextAttemptTimer);
      ar.nextAttemptTimer = null;
      ar.cancelled = true;
    }
    this.autoReconnect.clear();
    for (const c of Array.from(this.connections.values())) {
      this.teardownConnection(c, { sendDisconnect: true });
    }
    this.connections.clear();
    for (const s of this.olderStores.values()) (s as { discard?: () => void }).discard?.();
    this.olderStores.clear();
    this.autojoinWanted.clear();
    this.sessionStore.clear();
    this.dispose();
  }

  private unsubscribeBouncerProfile: (() => void) | null = null;
  // Directory listings of open connections (trackListings), by serverId.
  private readonly knownListings = new Map<string, Server>();
  private readonly listingLookups = new Set<string>();
  private unsubscribeSources: (() => void) | null = null;
  private unsubscribeEngineReconnect: (() => void) | null = null;
  private unsubscribePushOpen: (() => void) | null = null;
  // A push notification opened for a server that isn't connected yet.
  private pendingActivation: { serverId: string; channel: string } | null = null;
  private hiddenAt: number | null = null;
  private resumeTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly onVisibility = (): void => {
    if (this.disposed) return;
    if (document.visibilityState === 'hidden') {
      this.hiddenAt = Date.now();
      this.flushSessionPush();
      return;
    }
    const hiddenFor = this.hiddenAt === null ? 0 : Date.now() - this.hiddenAt;
    this.hiddenAt = null;
    if (hiddenFor >= RESUME_AFTER_HIDDEN_MS) this.resume();
  };

  private readonly onPageHide = (): void => {
    if (!this.disposed) this.flushSessionPush();
  };

  private readonly onNetworkChange = (): void => {
    if (!this.disposed) this.resume();
  };

  // Back from the background, or onto a new network: probe the live
  // connections, retry the dropped.
  private resume(): void {
    this.engine?.probe?.();
    this.retryStartupNow();
    this.reconnectDropped();
    if (this.resumeTimer) clearTimeout(this.resumeTimer);
    this.resumeTimer = setTimeout(() => {
      this.resumeTimer = null;
      this.reconnectDropped();
    }, RESUME_RECHECK_MS);
  }

  private reconnectDropped(): void {
    if (this.disposed) return;
    for (const conn of Array.from(this.connections.values())) {
      if (conn.engineState !== 'disconnected') continue;
      const ar = this.autoReconnect.get(conn.serverId);
      if (ar?.cancelled) continue;
      if (ar?.nextAttemptTimer) { clearTimeout(ar.nextAttemptTimer); ar.nextAttemptTimer = null; }
      void this.connect(conn.server as Server, { focus: false });
    }
  }
  private bouncerRerouteTimer: ReturnType<typeof setTimeout> | null = null;

  // Coalesces a burst of profile writes (a save + its sync echo).
  private scheduleBouncerReroute(): void {
    if (this.disposed || this.connections.size === 0) return;
    if (this.bouncerRerouteTimer) clearTimeout(this.bouncerRerouteTimer);
    this.bouncerRerouteTimer = setTimeout(() => {
      this.bouncerRerouteTimer = null;
      this.rerouteBouncerConnections();
    }, BOUNCER_REROUTE_DEBOUNCE_MS);
  }

  // Reconnect every bouncer-routed server whose connection no longer matches
  // the current profile: turned off (→ direct), turned on or arrived (→ via
  // the bouncer), or host / port / TLS / login changed. Includes ones that
  // gave up (e.g. a rejected password the user has now fixed).
  private rerouteBouncerConnections(): void {
    if (this.disposed) return;
    const profile = getBouncerStore().get();
    for (const conn of Array.from(this.connections.values())) {
      const route = this.getServerBouncer(conn.serverId);
      if (!route?.route) continue;
      const usable = profile?.enabled && profile.host ? profile : null;
      if (bouncerTarget(route, usable) === conn.target) continue;
      const ar = this.autoReconnect.get(conn.serverId);
      if (ar?.cancelledForError) { ar.cancelled = false; ar.cancelledForError = false; }
      void this.reconnectServer(conn.serverId);
    }
  }

  // A notification banner was clicked: surface the window and jump to the
  // server + channel the message came from.
  // A banner click: bring the window up and show that conversation. Only on
  // the server it came from — if that connection is gone, the channel name
  // means nothing on whichever server is active now. The server browser
  // overlay would hide the conversation, so it closes.
  private activateFromNotification(serverId: string, channel: string): void {
    void getWindowBridge()?.show?.();
    const conn = this.connections.get(serverId);
    if (!conn) {
      // Not connected yet (the app was started by the notification): once
      // it is.
      this.pendingActivation = { serverId, channel };
      return;
    }
    if (this.serverBrowserOpen) { this.serverBrowserOpen = false; this.emit(); }
    this.setActiveServer(serverId);
    if (channel) conn.chat.setActive(channel);
  }

  // ---- Observation ----

  getState(): DirectoryState {
    const showChat = this.computeShowChat();
    return {
      me: this.me,
      servers: this.servers,
      filteredServers: this.computeFiltered(),
      query: this.query,
      language: this.language,
      tag: this.tag,
      sort: this.sort,
      showNsfw: this.showNsfw,
      error: this.error,
      hasMore: this.hasMore,
      loadingMore: this.loadingMore,
      facets: this.facets,
      legacyDirectory: this.legacyDirectory,
      directoryFailures: this.directoryFailures,
      serverFilters: this.browser.serverSideFilters && !this.legacyDirectory,
      multiDirectory: (this.networks?.sources.enabled().length ?? 0) > 1,
      searching: this.searching,
      connections: this.snapshotConnections(),
      listings: this.snapshotListings(),
      activeServerId: this.activeServerId,
      showChat,
      restoring: this.restoring && !showChat,
      serverBrowserOpen: this.serverBrowserOpen,
      nickClaimEnabled: this.nickClaimEnabled,
    };
  }

  subscribe(fn: DirectoryListener): () => void {
    this.listeners.add(fn);
    fn(this.getState());
    return () => { this.listeners.delete(fn); };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const off of this.offSignOut) off();
    this.offSignOut = [];
    this.unsubscribeSources?.();
    this.unsubscribeSources = null;
    this.unsubscribeBouncerProfile?.();
    this.unsubscribeBouncerProfile = null;
    this.unsubscribeEngineReconnect?.();
    this.unsubscribePushOpen?.();
    this.unsubscribeEngineReconnect = null;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', this.onPageHide);
    if (typeof window !== 'undefined') {
      window.removeEventListener('boson:network', this.onNetworkChange);
      window.removeEventListener('online', this.onNetworkChange);
    }
    if (this.resumeTimer) clearTimeout(this.resumeTimer);
    if (this.bouncerRerouteTimer) clearTimeout(this.bouncerRerouteTimer);
    if (this.startupRetryTimer) {
      clearTimeout(this.startupRetryTimer);
      this.startupRetryTimer = null;
    }
    if (this.searchTimer) {
      clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
    if (this.sessionSyncTimer) {
      clearTimeout(this.sessionSyncTimer);
      this.sessionSyncTimer = null;
    }
    this.unsubscribeSessionSync?.();
    this.unsubscribeSessionSync = null;
    // Cancel every pending auto-reconnect timer so a fired timer
    // can't resurrect work against a disposed bloc.
    for (const ar of this.autoReconnect.values()) {
      if (ar.nextAttemptTimer !== null) {
        clearTimeout(ar.nextAttemptTimer);
        ar.nextAttemptTimer = null;
      }
    }
    this.autoReconnect.clear();
    // Tear down every open connection in deterministic order.
    for (const c of Array.from(this.connections.values())) {
      this.teardownConnection(c, { sendDisconnect: false });
    }
    this.connections.clear();
    this.listeners.clear();
  }

  // ---- Filters ----

  setQuery(q: string): void {
    if (this.query === q) return;
    this.query = q;
    this.emit();
    this.scheduleSearch();
  }

  setLanguage(l: string): void {
    if (this.language === l) return;
    this.language = l;
    this.emit();
    // The /v1 directories filter by language themselves (a page of rows
    // could otherwise hold none in that language).
    if (this.browser.serverSideFilters && this.servers !== null) this.refreshDirectory();
  }

  setTag(t: string): void {
    if (this.tag === t) return;
    this.tag = t;
    this.emit();
    if (this.browser.serverSideFilters && this.servers !== null) this.refreshDirectory();
  }

  setSort(sort: NetworkSort | ''): void {
    if (this.sort === sort) return;
    this.sort = sort;
    this.emit();
    if (this.browser.serverSideFilters && this.servers !== null) this.refreshDirectory();
  }

  // Infinite scroll: the next page from every directory with more rows.
  async loadMore(): Promise<void> {
    if (!this.hasMore || this.loadingMore || this.searching || this.servers === null) return;
    const token = this.listToken;
    this.loadingMore = true;
    this.emit();
    try {
      const page = await this.browser.loadMore();
      if (this.disposed || token !== this.listToken) return;
      this.applyPage(page);
    } catch (e) {
      if (this.disposed || token !== this.listToken) return;
      this.error = e instanceof Error ? e.message : String(e);
    } finally {
      if (!this.disposed && token === this.listToken) {
        this.loadingMore = false;
        this.emit();
      }
    }
  }

  private browseParams(): BrowseParams {
    const p: BrowseParams = {};
    if (this.query) p.q = this.query;
    if (this.showNsfw) p.nsfw = true;
    if (this.browser.serverSideFilters) {
      if (this.language !== 'all') p.lang = this.language;
      if (this.tag) p.tag = this.tag;
      if (this.sort) p.sort = this.sort;
    }
    return p;
  }

  private applyPage(page: { servers: Server[]; hasMore: boolean; legacy: boolean; failures: ReadonlyArray<{ source: string; message: string }> }): void {
    this.servers = page.servers;
    this.hasMore = page.hasMore;
    this.legacyDirectory = page.legacy && this.browser.serverSideFilters;
    this.directoryFailures = page.failures;
  }

  private loadFacets(): void {
    if (!this.browser.facets) return;
    void this.browser.facets({ nsfw: this.showNsfw || undefined }).then((f) => {
      if (this.disposed) return;
      this.facets = f.tags.length || f.languages.length ? f : null;
      this.emit();
    }, () => { /* filters fall back to the built-in languages */ });
  }

  // Which listings are the user's (Edit tab), then re-merge the loaded rows.
  private loadOwned(): void {
    if (!this.networks || this.guestNick) return;
    void this.networks.refreshOwned().then(() => {
      if (this.disposed || this.searching || this.servers === null || this.legacyDirectory) return;
      const page = this.networks!.browser.current();
      if (page.legacy) return;
      this.applyPage(page);
      this.emit();
    });
  }

  // The owner API for a listing: its own directory's /v1 when it has a
  // source, else the legacy boson API.
  private hostingFor(serverID: string): HostingApi {
    const row = this.servers?.find((s) => s.id === serverID)
      ?? [...this.knownListings.values()].find((s) => s.id === serverID)
      ?? (this.connections.get(serverID)?.server as Server | undefined);
    const api = row && 'tags' in row ? this.networks?.ownerApiFor(row) : null;
    return api ?? this.directory;
  }

  setShowNsfw(v: boolean): void {
    if (this.showNsfw === v) return;
    this.showNsfw = v;
    this.emit();
    // The backend leaves NSFW rows out unless asked (`nsfw=true`), so
    // turning the toggle on must refetch — filtering the rows we already
    // have could never reveal one. Turning it off refetches too, so the
    // page of results is filled with SFW rows again.
    if (this.servers !== null) this.refreshDirectory();
    if (this.servers !== null) this.loadFacets();
  }

  setMe(u: User): void {
    this.me = u;
    this.emit();
    this.maybeRestoreSession();
  }

  // Flip the bloc between guest and account modes WITHOUT tearing down any
  // running IRC connections. DirectoryScreen calls this when the guestNick
  // prop changes (e.g. the user clicked "Switch to an account" in settings
  // and then signed in) so the same bloc instance survives the transition —
  // the engine sessions, ChatServices, and SessionStore state all stay put.
  //
  // Caveats — these are the things this method intentionally does NOT do:
  //   - Existing ServerSessions keep their IRC-level identity (the nick that
  //     was registered at connect-time). Re-registering with a new nick
  //     requires a /nick command from the chat input — we don't force one.
  //   - ChatService persistence scope is fixed at connectWith() time, so
  //     conversations that started as guest stay in their original scope
  //     (typically in-memory only). New servers joined after the transition
  //     pick up the new userId via getUserId() and persist normally.
  setIdentity(next: { guestNick: string | null }): void {
    if (this.guestNick === next.guestNick) return;
    const prevGuestNick = this.guestNick;
    this.guestNick = next.guestNick;
    // A guest renamed themselves (Settings → Identity): apply it now on the
    // servers they're on, not on the next connect.
    if (prevGuestNick && next.guestNick) this.renameOnConnections(prevGuestNick, next.guestNick);
    if (next.guestNick) {
      // Account → guest. Synthesise me from the new nick; no backend round
      // trip. The `__guest__` id matches loadInitial()'s synthesis so
      // anything keyed on me.id stays consistent.
      this.me = {
        id: '__guest__',
        handle: next.guestNick,
        is_discoverable: false,
        encrypted_user_secret: '',
        created_at: new Date().toISOString(),
      };
      this.emit();
      this.maybeRestoreSession();
      this.maybeFlushPendingDeepLink();
      return;
    }
    // Guest → account. Clear the synthesised guest user and re-run the
    // initial load against the now-authenticated session. loadInitial()
    // re-fetches /me, refreshes the directory list, adopts the cloud-saved
    // session, and (re-)attaches session sync. The restore guard prevents
    // it from racing the connections we already have.
    this.me = undefined;
    this.emit();
    void this.loadInitial();
  }

  // The signed-in user renamed their handle (Settings → Identity): it's
  // their nick, so rename on the servers they're on now.
  setHandle(handle: string): void {
    if (!this.me || this.guestNick || !handle || handle === this.me.handle) return;
    const prev = this.me.handle;
    this.me = { ...this.me, handle };
    this.renameOnConnections(prev, handle);
    this.emit();
  }

  // Sends NICK on each connection still using the default nick made from
  // `prev` (or its in-use fallback, prev_), leaving nicks picked per server
  // alone.
  private renameOnConnections(prev: string, next: string): void {
    const from = sanitizeIrcNick(prev).toLowerCase();
    const to = sanitizeIrcNick(next);
    if (!from || !to) return;
    for (const conn of Array.from(this.connections.values())) {
      if (conn.engineState !== 'connected') continue;
      const cur = conn.chat.selfIdentity().nick;
      if (!cur || cur === to) continue;
      // A bouncer's (or bridge's) connection is shared by every device of
      // the user's: only their own /nick renames it.
      if (conn.chat.nickOwnedByServer()) continue;
      if (cur.replace(/_+$/, '').toLowerCase() !== from.replace(/_+$/, '')) continue;
      conn.chat.changeNick(to, { remember: false });
    }
  }

  // Switch the active server in the rail. No-op if the id doesn't match an
  // open connection. The view uses `activeServerId` to decide which
  // ChatService to render in the centre pane.
  setActiveServer(serverId: string): void {
    if (!this.connections.has(serverId)) return;
    if (this.activeServerId === serverId) return;
    this.activeServerId = serverId;
    this.applyForegroundState();
    this.sessionStore.setActiveServer(serverId);
    this.applyForegroundState();
    this.emit();
  }

  // The user dragged the rail into a new order (`ids`, top to bottom).
  // Saved with the session, so it holds across relaunches and devices.
  reorderServers(ids: readonly string[]): void {
    this.sessionStore.reorderServers(ids);
    this.emit();
  }

  // The user's own channel-list order for a server (channel keys), or
  // undefined for the default order. Saved with the session, keyed by the
  // server's saved id (not the connection), so it holds across reconnects,
  // relaunches and — synced with the session — devices.
  channelOrder(serverId: string): readonly string[] | undefined {
    return this.sessionStore.load()?.servers.find((s) => s.server.id === serverId)?.channelOrder;
  }

  // The default channel-list order for a server (channel keys): the order of
  // its saved channels, the ones rejoined on connect. A channel that joins
  // late (refused until NickServ identified us, a slow rejoin) still takes
  // its usual place, not the end of the list.
  defaultChannelOrder(serverId: string): readonly string[] | undefined {
    const saved = this.sessionStore.load()?.servers.find((s) => s.server.id === serverId)?.channels;
    return saved && saved.length > 0 ? saved.map(channelKey) : undefined;
  }

  // The user reordered one section of a server's channel list into
  // `section` (names, top to bottom). Merged into the saved order so the
  // other section, and channels still being rejoined, keep their places.
  reorderChannels(serverId: string, section: readonly string[]): void {
    const saved = this.sessionStore.load()?.servers.find((s) => s.server.id === serverId);
    if (!saved) return;
    // Every channel the list has or will have, in the default order: the
    // saved channels (some may still be waiting to join, e.g. until NickServ
    // has identified us) take their usual places among the ones shown.
    const shown = this.connections.get(serverId)?.chat.getState().channels.map((c) => c.name) ?? [];
    const joined = new Set(saved.channels.map(channelKey));
    const all = applyChannelOrder([...new Set([...saved.channels, ...shown].map(channelKey))], [...joined], (k) => k);
    const next = mergeChannelOrder(saved.channelOrder, [...all, ...section], section, (k) => joined.has(k));
    this.sessionStore.setChannelOrder(serverId, next);
    this.emit();
  }

  // "Reset order": back to the default channel order.
  resetChannelOrder(serverId: string): void {
    this.sessionStore.setChannelOrder(serverId, null);
    this.emit();
  }

  // A server the user left. One with bouncer settings keeps its row, parked,
  // so the setup isn't lost (a bouncer network would vanish from Directory →
  // Bouncer; a routed server would come back direct while ZNC holds its
  // nick). Anything else is dropped.
  private forgetServer(serverId: string): void {
    const row = this.sessionStore.load()?.servers.find((s) => s.server.id === serverId)?.server;
    if (row?.bouncer) this.sessionStore.parkServer(serverId);
    else this.sessionStore.removeServer(serverId);
  }

  // Per-server bouncer routing (read/write the saved-session row). Takes
  // effect on the next (re)connect — connectWith reads it from the session
  // store by serverId.
  getServerBouncer(serverId: string): SavedServerBouncer | undefined {
    return this.sessionStore.load()?.servers.find((s) => s.server.id === serverId)?.server.bouncer;
  }

  setServerBouncer(serverId: string, route: SavedServerBouncer): void {
    // Settings saves don't carry upstreamOff; keep it while it's still about
    // the same network.
    const prev = this.getServerBouncer(serverId);
    if (prev?.upstreamOff && !('upstreamOff' in route) && prev.network === route.network) {
      route = { ...route, upstreamOff: true };
    }
    this.sessionStore.setServerBouncer(serverId, route);
  }

  // Ask a live bouncer connection to connect / disconnect its upstream IRC
  // network (ZNC `*status connect` / `disconnect`, sent by the engine).
  // No-op when the server isn't a live connection.
  // Persist the user's Connect / Disconnect network choice on the route (see
  // SavedServerBouncer.upstreamOff).
  // Per server: where its conversations' lines go when they leave memory.
  private readonly olderStores = new Map<string, OlderStore>();
  private olderStoreFor(serverId: string): OlderStore {
    let s = this.olderStores.get(serverId);
    if (!s) { s = createOlderStore(serverId); this.olderStores.set(serverId, s); }
    return s;
  }

  private rememberUpstreamWanted(serverId: string, wanted: boolean): void {
    const route = this.getServerBouncer(serverId);
    if (!route || !!route.upstreamOff === !wanted) return;
    const next: SavedServerBouncer = { ...route };
    if (wanted) delete next.upstreamOff; else next.upstreamOff = true;
    this.sessionStore.setServerBouncer(serverId, next);
  }

  bouncerConnect(serverId: string): void {
    this.connections.get(serverId)?.chat.bouncerConnect();
  }

  bouncerDisconnect(serverId: string): void {
    this.connections.get(serverId)?.chat.bouncerDisconnect();
  }

  // Open a conversation surfaced from the Inbox: focus its server (and show
  // chat) and, for a DM, open + activate the sender's DM tab. No-op when the
  // memo's server isn't a live connection (e.g. it arrived in a past session
  // we haven't reconnected). Returns true if it navigated.
  openConversation(serverId: string, target: string | null): boolean {
    const conn = this.connections.get(serverId);
    if (!conn) return false;
    this.activeServerId = serverId;
    this.sessionStore.setActiveServer(serverId);
    if (target) conn.chat.openDM(target);
    this.applyForegroundState();
    this.emit();
    return true;
  }

  // Fetch a memo's body on demand (Inbox open of an unread memo). Routes
  // to the originating server's ChatService without switching the active
  // server — the body fills into the Inbox in place. No-op if that
  // connection isn't currently open.
  readMemo(serverId: string, memoIndex: number): boolean {
    const conn = this.connections.get(serverId);
    if (!conn) return false;
    conn.chat.readMemo(memoIndex);
    return true;
  }

  // Refresh the signed-in user's avatar everywhere without a reconnect:
  // update `me` (so presence re-publishes the right URL) and re-pin the
  // avatar cache under the user's current nick on every open connection, so
  // it updates live in the chat stream + member list.
  setOwnAvatar(url: string | null): void {
    if (this.me) this.me = { ...this.me, avatar_url: url ?? undefined };
    for (const conn of this.connections.values()) {
      setAvatar(conn.serverId, conn.chat.selfIdentity().nick, url);
    }
    this.emit();
  }

  // Flag each chat service with whether its server is the one currently being
  // viewed. ChatService uses this to decide whether incoming messages count
  // as unread (they always do for non-foreground servers; for the foreground
  // server, only non-active channels bump).
  private applyForegroundState(): void {
    for (const conn of this.connections.values()) {
      conn.chat.setForeground(conn.serverId === this.activeServerId);
    }
  }

  // Backend session sync — only enabled for authenticated users (guests
  // stay local-only). Subscribes to SessionStore mutations and debounces
  // them into a single PUT /me/session. 750ms is enough to collapse the
  // typical "JOIN echo flurry" during a server reconnect into one request.
  private static readonly SESSION_SYNC_DEBOUNCE_MS = 750;
  private attachSessionSync(): void {
    if (this.guestNick) return;
    if (this.unsubscribeSessionSync) return;
    const offSession = this.sessionStore.onChange(() => this.scheduleSessionPush());
    // The synced preferences ride in the same blob (modules/prefs-sync).
    const offPrefs = onLocalPrefsChange(() => this.scheduleSessionPush());
    this.unsubscribeSessionSync = () => { offSession(); offPrefs(); };
  }

  // One debounced PUT /me/session: the saved servers as they are now, and
  // the synced preferences. Even with no servers (null), so deletes
  // propagate: the PUT wants a JSON object, so that goes up as `{}` (plus
  // the preferences).
  private scheduleSessionPush(): void {
    if (this.sessionSyncTimer) clearTimeout(this.sessionSyncTimer);
    this.sessionSyncTimer = setTimeout(() => {
      this.sessionSyncTimer = null;
      this.pushSessionNow();
    }, DirectoryBloc.SESSION_SYNC_DEBOUNCE_MS);
  }

  // The app is going to the background (or the page away): a phone may
  // suspend or kill it before the debounce fires, so send a pending push now.
  private flushSessionPush(): void {
    if (!this.sessionSyncTimer) return;
    clearTimeout(this.sessionSyncTimer);
    this.sessionSyncTimer = null;
    this.pushSessionNow();
  }

  private pushSessionNow(): void {
    if (this.disposed) return;
    const payload: unknown = { ...(this.sessionStore.load() ?? {}), prefs: collectPrefs() };
    void this.directory.putSavedSession(payload).catch(() => {
      // Best-effort — keep working offline; we'll retry on the next change.
    });
  }

  // Re-open the chat overlay if at least one connection is connected (e.g.
  // user clicked the engine pill while looking at the directory).
  openChat(): void {
    if (this.connections.size === 0) return;
    // Prefer the active connection; otherwise pick the first connected one.
    if (this.activeServerId && this.connections.get(this.activeServerId)?.engineState === 'connected') {
      this.emit();
      return;
    }
    const firstConnected = Array.from(this.connections.values()).find((c) => c.engineState === 'connected');
    if (!firstConnected) return;
    this.activeServerId = firstConnected.serverId;
    this.applyForegroundState();
    this.emit();
  }

  // Open the directory-as-modal overlay (the `+` in the server rail). The
  // current IRC sessions stay alive — this is a UI affordance, not a
  // disconnect. No-op if already open.
  openServerBrowser(): void {
    if (this.serverBrowserOpen) return;
    this.serverBrowserOpen = true;
    this.emit();
  }

  // Close the directory-as-modal overlay (Cancel / Escape / row-connect).
  closeServerBrowser(): void {
    if (!this.serverBrowserOpen) return;
    this.serverBrowserOpen = false;
    this.emit();
  }

  // ---- Connect / disconnect ----

  // `focus: false` connects without making the server the active one (a
  // background auto-reconnect must not yank the user to that server).
  //
  // `join`: a channel to join once connected (a channel picked in the
  // server's details) — joined right away when already connected.
  // join: a channel to open there (focused); alsoJoin: channels joined
  // too, quietly and before it, without taking the focus (a guest-first
  // landing: the network's auto-join channels, then where to land).
  async connect(server: Server, opts: { focus?: boolean; join?: string; alsoJoin?: readonly string[] } = {}): Promise<void> {
    const { join, ...connectOpts } = opts;
    const alsoJoin = (opts.alsoJoin ?? []).filter((ch) => ch.toLowerCase() !== join?.toLowerCase());
    // Already open under another id — a session saved before the directory
    // moved to /v1 keys it by the legacy uuid, the listing now says `net_…`:
    // that's this server, keep its id (saved channels, bouncer route and
    // synced secrets are keyed by it) instead of opening a second connection.
    //
    // Never for bouncer networks: every one of them has the bouncer's
    // host:port, so an address match would take "Connect libera" to the
    // already-open network next to it instead of opening libera.
    if (!this.connections.has(server.id) && !isBouncerRoute(server)) {
      const twin = [...this.connections.values()].find((c) => !isBouncerRoute(c.server) && findListing(c.server, [server]) !== undefined);
      if (twin) server = { ...server, id: twin.serverId };
    }
    const existing = this.connections.get(server.id);
    let carry: ConversationCarry | undefined;
    if (existing) {
      // Same-server guard generalised: if a connection already exists in
      // connecting/connected state for this server, just switch to it and
      // close the modal. A disconnected (wedged) connection falls through
      // to the replace-then-reconnect path below.
      if (existing.engineState === 'connecting' || existing.engineState === 'connected') {
        if (existing.engineState === 'connected') {
          const have = new Set(existing.chat.getState().channels.map((c) => c.name.toLowerCase()));
          for (const ch of alsoJoin) if (!have.has(ch.toLowerCase())) existing.chat.join(ch, { focus: false, quiet: true });
          if (join) existing.chat.join(join, { byUser: true });
        } else {
          for (const ch of alsoJoin) this.queueJoin(server.id, ch);
          if (join) this.queueJoin(server.id, join);
        }
        let changed = false;
        if (this.activeServerId !== server.id) {
          this.activeServerId = server.id;
          this.applyForegroundState();
          changed = true;
        }
        if (this.serverBrowserOpen) { this.serverBrowserOpen = false; changed = true; }
        if (changed) this.emit();
        return;
      }
      // Existing-but-disconnected: tear it down so we mint a fresh
      // ServerSession + ChatService below. BEFORE tearing down, snapshot
      // the channels the user was in so the fresh session re-joins them
      // — without this, the user clicks "Reconnect" and lands on an
      // empty channel list. The same `pendingJoins` mechanism that
      // session-restore uses on cold boot drives the replay (the
      // `connected` callback in connectWith() drains it).
      //
      // We prefer the saved-session list over the chat service's
      // current channel set: the chat service can race during a wedge
      // (membership state can be stale) but sessionStore is updated
      // only on user-driven join/part, so it's the canonical "what the
      // user expects to be in" set.
      const saved = this.sessionStore.load();
      const savedServer = saved?.servers.find((s) => s.server.id === server.id);
      const channelsToRejoin = savedServer?.channels ?? [];
      if (channelsToRejoin.length > 0) {
        this.pendingJoins.set(server.id, channelsToRejoin.slice());
      }
      // What's on screen carries over to the new ChatService; the
      // reconnect then only adds what was missed (bouncer backlog).
      carry = existing.chat.exportConversations();
      this.teardownConnection(existing, { sendDisconnect: false });
      this.connections.delete(server.id);
    }
    if (server.autojoin_channels?.length && !autojoinDone(server)) this.autojoinWanted.set(server.id, server);
    for (const ch of alsoJoin) this.queueJoin(server.id, ch);
    if (join) this.queueJoin(server.id, join);
    await this.connectWith(server, { ...connectOpts, carry });
    if (this.serverBrowserOpen) {
      this.serverBrowserOpen = false;
      this.emit();
    }
  }

  // A channel to join on this server's next `connected`.
  private queueJoin(serverId: string, channel: string): void {
    // The user asked for this one: it's shown once joined (the rest of the
    // queue, saved channels, join in the background).
    this.requestedJoins.set(serverId, channel);
    const q = this.pendingJoins.get(serverId) ?? [];
    if (!q.some((c) => c.toLowerCase() === channel.toLowerCase())) q.push(channel);
    this.pendingJoins.set(serverId, q);
  }

  // Drop a single named connection. Other connections continue running.
  // Mark everything on a server read (its tile's menu).
  markServerRead(serverId: string): void {
    this.connections.get(serverId)?.chat.markAllRead();
  }

  disconnect(serverId: string): void {
    const conn = this.connections.get(serverId);
    if (!conn) return;
    // User-initiated disconnect: kill any pending auto-reconnect so
    // the cycle doesn't resurrect the connection moments later.
    const ar = this.autoReconnect.get(serverId);
    if (ar?.nextAttemptTimer !== undefined && ar.nextAttemptTimer !== null) {
      clearTimeout(ar.nextAttemptTimer);
    }
    this.autoReconnect.delete(serverId);
    // Leaving the server: its push subscription goes too (UNREGISTER while
    // the connection is still up).
    void getPushManager().forget(serverId);
    this.teardownConnection(conn, { sendDisconnect: true });
    this.connections.delete(serverId);
    if (this.activeServerId === serverId) {
      // Promote the next remaining connection (insertion order) — or fall
      // back to null when there are none.
      const next = this.connections.keys().next();
      this.activeServerId = next.done ? null : next.value!;
      this.applyForegroundState();
    }
    // Drop ONLY this server from the saved set. Other connections (if any)
    // remain restorable on next launch.
    this.forgetServer(serverId);
    if (this.activeServerId !== null) {
      this.sessionStore.setActiveServer(this.activeServerId);
    }
    this.emit();
  }

  // Drop the ACTIVE connection (engine pill / directory disconnect button).
  // Other connections persist; the active id rolls forward to the next
  // remaining connection or null. Only the active server is removed from
  // the saved set — siblings remain so the next sign-in still restores them.
  disconnectAndBrowse(): void {
    const activeId = this.activeServerId;
    if (activeId === null) {
      // Nothing active — just close the modal. Don't clear the saved set;
      // there may be other servers worth restoring next time.
      this.restored = true;
      this.restoring = false;
      this.serverBrowserOpen = false;
      this.emit();
      return;
    }
    this.forgetServer(activeId);
    void getPushManager().forget(activeId);
    this.pendingJoins.delete(activeId);
    this.restored = true;
    this.restoring = false;
    const conn = this.connections.get(activeId);
    if (conn) {
      this.teardownConnection(conn, { sendDisconnect: true });
      this.connections.delete(activeId);
    }
    const next = this.connections.keys().next();
    this.activeServerId = next.done ? null : next.value!;
    this.applyForegroundState();
    if (this.activeServerId !== null) {
      this.sessionStore.setActiveServer(this.activeServerId);
    }
    this.serverBrowserOpen = false;
    this.emit();
  }

  // Reconnect the currently-active server. Used by ChatArea's "Disconnected"
  // splash so the user can re-establish without bouncing back to the
  // directory. No-op if there's nothing active. We route through connect()
  // rather than re-implementing the teardown/replace dance — its
  // existing-but-disconnected branch already handles wedged sessions.
  async reconnectActive(): Promise<void> {
    if (this.activeServerId === null) return;
    await this.reconnectServer(this.activeServerId);
  }

  // Rebuild one server's connection (see reconnectActive). Doesn't change
  // which server is active.
  private async reconnectServer(activeId: string): Promise<void> {
    const conn = this.connections.get(activeId);
    if (!conn) return;
    // Manual reconnect — clear any pending backoff timer + reset the
    // cancelled flag so the auto-reconnect cycle resumes after this
    // attempt (if it fails). Counts as an explicit user action.
    const ar = this.autoReconnect.get(activeId);
    if (ar) {
      if (ar.nextAttemptTimer !== null) {
        clearTimeout(ar.nextAttemptTimer);
        ar.nextAttemptTimer = null;
      }
      ar.cancelled = false;
    }
    // A live (connected / connecting) connection must really be rebuilt —
    // connect() alone would just re-select it. That's what "Reconnect"
    // promises, and what applies per-server settings that only take effect
    // on a new IRC session (e.g. a changed bouncer route).
    if (conn.engineState === 'connected' || conn.engineState === 'connecting') {
      await this.restartLiveConnection(conn);
    }
    // Server records carry the same shape whether they came from the live
    // directory list (`Server`) or a saved session (`SavedServer`); connect()
    // accepts either via its Server-typed parameter.
    await this.connect(conn.server as Server, { focus: activeId === this.activeServerId });
  }

  // Disconnects a live connection without the user-level side effects of
  // disconnect() (the saved row and channels stay; no auto-reconnect is
  // armed), and waits (bounded) for the engine to confirm. A connect() that
  // runs before the confirmation still gets a fresh session: the engine
  // client never reuses one that's closing. Saved channels are queued to
  // re-join on the new session.
  private async restartLiveConnection(conn: Connection): Promise<void> {
    const channels = this.sessionStore.load()?.servers.find((s) => s.server.id === conn.serverId)?.channels ?? [];
    if (channels.length > 0) this.pendingJoins.set(conn.serverId, channels.slice());
    this.teardownConnection(conn, { sendDisconnect: false });
    if (!conn.session.isDisposed()) {
      await new Promise<void>((resolve) => {
        let off: () => void = () => {};
        const done = (): void => { clearTimeout(timer); off(); resolve(); };
        const timer = setTimeout(done, 5000);
        off = conn.session.onState((s) => { if (s === 'disconnected') done(); });
        conn.session.disconnect();
      });
    }
    this.connections.delete(conn.serverId);
  }

  // Stop the auto-reconnect cycle for the active connection. The next
  // attempt's backoff timer is cancelled and the cancelled flag is set
  // so subsequent 'disconnected' transitions won't auto-arm. The user
  // can still kick off a manual reconnect via `reconnectActive()`,
  // which clears the cancelled flag.
  cancelReconnectActive(): void {
    const activeId = this.activeServerId;
    if (activeId === null) return;
    this.cancelAutoReconnect(activeId);
  }

  // Schedule the next reconnect attempt for `serverId` after the
  // current backoff window. Skips if (a) the user has cancelled, or
  // (b) a timer is already pending (idempotent guard so multiple
  // disconnect events in a row don't stack timers).
  private scheduleAutoReconnect(serverId: string): void {
    const conn = this.connections.get(serverId);
    if (!conn) return;
    let ar = this.autoReconnect.get(serverId);
    if (!ar) {
      ar = { cancelled: false, attempts: 0, nextAttemptTimer: null };
      this.autoReconnect.set(serverId, ar);
    }
    if (ar.cancelled) return;
    if (ar.nextAttemptTimer !== null) return;
    const delayMs = AUTO_RECONNECT_BACKOFF_MS[
      Math.min(ar.attempts, AUTO_RECONNECT_BACKOFF_MS.length - 1)
    ]!;
    ar.nextAttemptTimer = setTimeout(() => {
      const state = this.autoReconnect.get(serverId);
      if (state) state.nextAttemptTimer = null;
      // The connection may have been removed (user-initiated
      // disconnect) between scheduling and firing — guard so we don't
      // resurrect a dead entry.
      if (!this.connections.has(serverId)) return;
      if (state) state.attempts += 1;
      // connect() routes through the existing wedge → teardown →
      // connectWith path, which seeds pendingJoins from sessionStore
      // so channels are rejoined on the fresh session.
      void this.connect(conn.server as Server, { focus: false });
    }, delayMs);
    this.emit();
  }

  // Through a bouncer, ZNC owns channel membership: it replays the channels
  // it is in right after attaching, and rejoins them itself whenever its own
  // connection to the network comes up. Re-sending JOIN for those spent ZNC's
  // flood allowance (one line every 2s) ahead of anything the user typed. So
  // wait until the bouncer is on the network and its JOINs have gone quiet,
  // then reconcile what is still missing (see joinRest), without switching
  // channels.
  private joinMissingViaBouncer(serverId: string, conn: Connection, channels: string[]): void {
    let quiet: ReturnType<typeof setTimeout> | null = null;
    let cap: ReturnType<typeof setTimeout> | null = null;
    let joinedCount = -1;
    let unsubscribe: (() => void) | null = null;
    const stop = (): void => {
      unsubscribe?.();
      unsubscribe = null;
      if (quiet) clearTimeout(quiet);
      if (cap) clearTimeout(cap);
      quiet = cap = null;
    };
    const live = (): boolean => !this.disposed && this.connections.get(serverId) === conn;
    const joinRest = (): void => {
      stop();
      if (!live()) return;
      const joined = new Set(conn.chat.getState().channels.filter((c) => c.joined).map((c) => c.name.toLowerCase()));
      const missing = channels.filter((ch) => !joined.has(ch.toLowerCase()));
      // The bouncer keeps its own channel list, and that list is the truth:
      // a saved channel it didn't replay was left from another client (or
      // the bouncer's web app) while this one was away. Joining it again
      // would undo that part everywhere, so forget it here. Only the first
      // attach through a newly routed bouncer network (a server used
      // directly until now) joins them, to carry them over.
      const unseeded = this.sessionStore.load()?.servers.find((s) => s.server.id === serverId)?.bouncerUnseeded;
      if (unseeded) {
        missing.forEach((ch) => conn.chat.join(ch, { focus: false }));
      } else {
        for (const ch of missing) {
          console.info(`[directory] ${ch} isn't on the bouncer any more (left elsewhere): forgetting it`);
          this.sessionStore.removeChannel(serverId, ch);
        }
      }
      this.sessionStore.setBouncerSeeded(serverId);
    };
    const check = (): void => {
      if (!live()) { stop(); return; }
      const state = conn.chat.getState();
      if (state.serverInfo.bouncerUpstream !== 'connected') return;
      cap ??= setTimeout(joinRest, BOUNCER_REJOIN_MAX_MS);
      const n = state.channels.filter((c) => c.joined).length;
      if (n === joinedCount) return;
      joinedCount = n;
      if (quiet) clearTimeout(quiet);
      quiet = setTimeout(joinRest, BOUNCER_REJOIN_QUIET_MS);
    };
    unsubscribe = conn.chat.subscribe(check);
    check();
  }

  // Stop the auto-reconnect cycle for `serverId`: clear the pending
  // timer and mark the state as cancelled so future drops don't
  // re-arm. Idempotent.
  private cancelAutoReconnect(serverId: string): void {
    let ar = this.autoReconnect.get(serverId);
    if (!ar) {
      ar = { cancelled: true, attempts: 0, nextAttemptTimer: null };
      this.autoReconnect.set(serverId, ar);
      this.emit();
      return;
    }
    if (ar.nextAttemptTimer !== null) {
      clearTimeout(ar.nextAttemptTimer);
      ar.nextAttemptTimer = null;
    }
    ar.cancelled = true;
    ar.cancelledForError = false;
    this.emit();
  }

  // Called after a successful 'connected' transition. Clears the
  // attempt counter so the next drop starts fresh from the lowest
  // backoff delay. We deliberately don't clear `cancelled` here —
  // a user who cancelled an auto-reconnect cycle wouldn't want it
  // silently re-enabled just because the manual reconnect they then
  // triggered eventually succeeded.
  private resetAutoReconnect(serverId: string): void {
    const ar = this.autoReconnect.get(serverId);
    if (!ar) return;
    if (ar.nextAttemptTimer !== null) {
      clearTimeout(ar.nextAttemptTimer);
      ar.nextAttemptTimer = null;
    }
    ar.attempts = 0;
    if (ar.cancelledForError) {
      ar.cancelled = false;
      ar.cancelledForError = false;
    }
  }

  // Is the auto-reconnect cycle currently running for this server?
  // True if neither cancelled nor has the connection succeeded.
  private isAutoReconnectActive(serverId: string): boolean {
    const ar = this.autoReconnect.get(serverId);
    if (!ar) return false;
    return !ar.cancelled;
  }

  // The directory's Sign out button: the app-wide sign-out
  // (modules/signout), which disconnects this bloc's connections too.
  async signOut(): Promise<void> {
    await signOutEverywhere({ auth: this.auth, identity: this.identity });
  }

  // ---- Internals ----

  private emit(): void {
    if (this.disposed) return;
    this.trackListings();
    const snapshot = this.getState();
    this.listeners.forEach((fn) => fn(snapshot));
  }

  // Remember each connection's directory listing, and look up the ones the
  // loaded page doesn't have (a later page, a search that filters it out, or
  // a server saved under the legacy directory's id) — once per connection.
  private trackListings(): void {
    for (const conn of this.connections.values()) {
      const row = findListing(conn.server, this.servers);
      if (row) {
        this.knownListings.set(conn.serverId, row);
        continue;
      }
      if (this.knownListings.has(conn.serverId) || this.listingLookups.has(conn.serverId)) continue;
      // Wait for the first page (it usually has it); never against the
      // legacy /servers API (no lookup there).
      if (!this.networks || this.servers === null || this.legacyDirectory) continue;
      const hostname = conn.server.hostname.trim().toLowerCase();
      if (!hostname) continue;
      const serverId = conn.serverId;
      this.listingLookups.add(serverId);
      void this.networks.lookup(hostname).then((found) => {
        if (this.disposed || !found || !this.connections.has(serverId)) return;
        if (this.knownListings.has(serverId)) return;
        this.knownListings.set(serverId, found);
        this.emit();
      }, () => { /* no listing: initials tile, plain header */ });
    }
  }

  private snapshotListings(): Record<string, Server> {
    const out: Record<string, Server> = {};
    for (const id of this.connections.keys()) {
      const row = this.knownListings.get(id);
      if (row) out[id] = row;
    }
    return out;
  }

  // A listing changed (profile edit, icon/banner upload): refresh the
  // remembered copies of it.
  private refreshKnownListing(updated: Server): void {
    for (const [id, row] of this.knownListings) {
      if (row.id === updated.id) this.knownListings.set(id, mergeListing(row, updated));
    }
  }

  // Rail order is the saved server list's order (which the user sets by
  // dragging tiles), not the map's: connections are added as each finishes
  // setting up, so restore and reconnects would otherwise shuffle the rail.
  // Servers not in the saved list (yet) follow, in the order they came up.
  private snapshotConnections(): ReadonlyArray<DirectoryConnection> {
    const saved = this.sessionStore.peek()?.servers ?? [];
    const rank = new Map(saved.map((s, i) => [s.server.id, i]));
    const ordered = Array.from(this.connections.values())
      .map((c, i) => ({ c, key: rank.get(c.serverId) ?? saved.length + i }))
      .sort((a, b) => a.key - b.key)
      .map(({ c }) => c);
    return ordered.map((c) => ({
      serverId: c.serverId,
      server: c.server,
      chat: c.chat,
      engineState: c.engineState,
      error: c.error,
      reconnect: { active: this.isAutoReconnectActive(c.serverId) },
      bouncerUpstream: c.bouncerUpstream,
    }));
  }

  // showChat is true iff we have an active connection in the map — its
  // engineState doesn't matter for whether the chat shell renders. A
  // `connecting` or `disconnected` server still belongs on the rail with an
  // empty-but-named chat view; tossing the user back to the directory just
  // because they clicked a non-`connected` tile would be jarring. The
  // ChannelSidebar / ChatArea handle empty channel lists gracefully and the
  // ServerRail dims tiles per their engineState so the user can still see
  // which one is healthy.
  private computeShowChat(): boolean {
    if (this.activeServerId === null) return false;
    return this.connections.has(this.activeServerId);
  }

  // computeFiltered's last result and what it was computed from.
  private filteredMemo: {
    servers: Server[]; local: ReadonlyArray<LocalServer>; showNsfw: boolean; language: string; tag: string; result: Server[];
  } | null = null;

  private computeFiltered(): Server[] | null {
    if (!this.servers) return null;
    // Recomputed only when its inputs change: getState runs on every emit
    // (each chat update), and the directory doesn't change with those.
    const local = localServersSnapshot();
    const memo = this.filteredMemo;
    if (memo && memo.servers === this.servers && memo.local === local && memo.showNsfw === this.showNsfw
      && memo.language === this.language && memo.tag === this.tag) return memo.result;
    // Merge backend servers with user-added local entries. Backend wins on
    // hostname collision (the public registration is the source of truth
    // if both exist). Local-only filters (NSFW, language) apply uniformly
    // — local entries default to languages=[] so the `all` filter shows
    // them and any other language filter hides them, which feels right.
    const merged = mergeWithLocal(this.servers, local);
    const result = merged.filter((s) => {
      if (!this.showNsfw && s.is_nsfw) return false;
      if (this.language !== 'all' && !s.languages.some((l) => l.toLowerCase() === this.language.toLowerCase())) return false;
      if (this.tag && !s.tags.some((t) => t.toLowerCase() === this.tag.toLowerCase())) return false;
      return true;
    });
    this.filteredMemo = { servers: this.servers, local, showNsfw: this.showNsfw, language: this.language, tag: this.tag, result };
    return result;
  }
  // Advanced-mode action: persist a user-entered server locally + emit so
  // the directory list re-renders with it merged in. Non-secret connection
  // options (tlsInsecure) go in the localStorage server record; secrets
  // (server password, SASL, NickServ password) are written to the
  // keychain-backed credentials store keyed by the new server's id — never
  // to plain-text localStorage.
  addLocalServer(input: {
    name: string;
    hostname: string;
    port: number;
    tls: boolean;
    tlsInsecure?: boolean;
    serverPass?: string;
    sasl?: { user: string; password: string };
    nickservPassword?: string;
  }): LocalServer {
    const { serverPass, sasl, nickservPassword, ...serverFields } = input;
    const created = addLocalServer(serverFields);
    if (serverPass || sasl || nickservPassword) {
      const store = getServiceCredentialsStore();
      const existing = store.get(created.id) ?? {};
      store.set(created.id, {
        ...existing,
        ...(serverPass ? { serverPass } : {}),
        ...(sasl ? { sasl } : {}),
        ...(nickservPassword ? { nickservPassword } : {}),
      });
    }
    this.emit();
    return created;
  }

  // Patch an owner-mutable subset of fields on a directory row.
  // Returns once the backend confirms — the bloc then folds the
  // updated server into its in-memory list so the Edit tab's preview
  // (and any other UI binding to bloc state) reflects the change.
  // Errors propagate to the caller (ServerSettings.EditProfileSection)
  // which surfaces them as a form-level banner.
  async updateServerProfile(
    serverID: string,
    patch: Partial<{
      name: string;
      description: string;
      tags: string[];
      languages: string[];
      isNsfw: boolean;
    }>,
  ): Promise<void> {
    const updated = await this.hostingFor(serverID).updateServerProfile(serverID, {
      name: patch.name,
      description: patch.description,
      tags: patch.tags,
      languages: patch.languages,
      is_nsfw: patch.isNsfw,
    });
    // Refresh the row in our in-memory `servers` list + the matching
    // connection's `server` snapshot so the UI binds to fresh data
    // without a full /servers re-fetch.
    if (this.servers) {
      this.servers = this.servers.map((s) => (s.id === serverID ? mergeListing(s, updated) : s));
    }
    const conn = this.connections.get(serverID);
    if (conn) conn.server = updated;
    this.refreshKnownListing(updated);
    this.emit();
  }

  // Upload (image != null) or remove (null) the server's icon/banner, then
  // refresh the in-memory row + connection snapshot like updateServerProfile.
  async setServerImage(serverID: string, kind: 'icon' | 'banner', image: Blob | null): Promise<void> {
    const api = this.hostingFor(serverID);
    const updated = image
      ? await api.uploadServerImage(serverID, kind, image)
      : await api.deleteServerImage(serverID, kind);
    if (this.servers) {
      this.servers = this.servers.map((s) => (s.id === serverID ? mergeListing(s, updated) : s));
    }
    const conn = this.connections.get(serverID);
    if (conn) conn.server = updated;
    this.refreshKnownListing(updated);
    this.emit();
  }

  // Deep-link handler. The marketing site's /discover page links to
  // `boson://join?host=…&port=…&tls=…&name=…` for every directory card;
  // the desktop shell catches it and the parsed params land here.
  //
  // Two paths:
  //   1. We already know a server (directory or local) with the same
  //      hostname:port → connect to that record. Preserves description,
  //      tags, language filters, and the "CURRENTLY CONNECTED" banner.
  //   2. Otherwise → add as a local server so the user has an entry
  //      they can remove later, then connect to it.
  async joinFromDeepLink(input: {
    host: string;
    port: number;
    tls: boolean;
    name?: string;
    // Channels to open there (connect's join / alsoJoin).
    join?: string;
    alsoJoin?: readonly string[];
  }): Promise<void> {
    // `connectWith` requires `me.handle` to mint an IRC nick — without
    // it the connection is a no-op. The bloc is constructed before
    // `loadInitial` resolves, so a deep-link that fires during the
    // initial round-trip would silently drop on the floor. Stash the
    // intent and replay it after `loadInitial` finishes.
    if (!this.me?.handle) {
      console.info('[deep-link] join deferred — me not yet loaded');
      this.pendingDeepLinkJoin = input;
      return;
    }
    const hostKey = input.host.trim().toLowerCase();
    const existing = [
      ...(this.servers ?? []),
      ...mergeWithLocal([], loadLocalServers()),
    ].find((s) => s.hostname.toLowerCase() === hostKey && s.port === input.port);
    const channels = {
      ...(input.join ? { join: input.join } : {}),
      ...(input.alsoJoin?.length ? { alsoJoin: input.alsoJoin } : {}),
    };
    if (existing) {
      await this.connect(existing, channels);
      return;
    }
    const created = addLocalServer({
      name: input.name?.trim() || input.host,
      hostname: input.host,
      port: input.port,
      tls: input.tls,
    });
    this.emit();
    // mergeWithLocal will pick the freshly-persisted entry up — fetch
    // it back as a Server and connect.
    const merged = mergeWithLocal(this.servers ?? [], loadLocalServers());
    const target = merged.find((s) => s.id === created.id);
    if (target) await this.connect(target, channels);
  }

  // Replay a deep-link join that arrived before `me` was loaded.
  // Called after each `me` assignment + after each successful
  // `loadInitial`. Idempotent — clears the pending slot before running
  // so a synchronous re-entry can't loop.
  private maybeFlushPendingDeepLink(): void {
    if (!this.pendingDeepLinkJoin) return;
    if (!this.me?.handle) return;
    const params = this.pendingDeepLinkJoin;
    this.pendingDeepLinkJoin = null;
    console.info('[deep-link] flushing buffered join', { host: params.host, port: params.port });
    void this.joinFromDeepLink(params);
  }

  // Remove a previously-added local server. No-op if id isn't local.
  removeLocalServer(id: string): void {
    removeLocalServer(id);
    this.emit();
  }

  // ---- Bouncer networks ------------------------------------------------
  // A "bouncer network" is a saved-session server pre-configured to route
  // through the global ZNC profile (bouncer.route = true + a network name).
  // Living in the saved session (not device-local storage) means it syncs
  // across devices via /me/session and is restored on launch — exactly what
  // we want for a bouncer-hosted network. Its host/port/tls are snapshotted
  // from the current bouncer profile; the connect path uses the LIVE profile
  // when routing, so these are only a fallback if routing is ever turned off.

  bouncerNetworks(): SavedServer[] {
    return (this.sessionStore.load()?.servers ?? [])
      .filter((s) => s.server.bouncer?.route)
      .map((s) => s.server);
  }

  addBouncerNetwork(input: { name: string; network: string }): void {
    const profile = getBouncerStore().get();
    const network = input.network.trim();
    // One row per ZNC network (see connectWith's same-network guard).
    if (this.bouncerNetworks().some((s) => (s.bouncer?.network ?? '').trim().toLowerCase() === network.toLowerCase())) return;
    const id = `bouncer-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
    this.sessionStore.upsertServer({
      id,
      name: input.name.trim() || network || 'Bouncer network',
      hostname: profile?.host || 'bouncer',
      port: profile?.port ?? 6697,
      tls: profile?.tls ?? true,
      bouncer: { route: true, network },
    });
    this.emit();
  }

  // Connect a bouncer network (a saved-session row). Routes through the
  // bouncer via connectWith's per-server lookup.
  connectBouncerNetwork(serverId: string): void {
    const row = this.sessionStore.load()?.servers.find((s) => s.server.id === serverId)?.server;
    if (row) void this.connect(row as unknown as Server);
  }

  // Remove a bouncer network: disconnect it if live (which also drops the
  // saved row), otherwise just drop the saved row.
  removeBouncerNetwork(serverId: string): void {
    if (this.connections.has(serverId)) this.disconnect(serverId);
    this.sessionStore.removeServer(serverId);
    this.emit();
  }

  // Discover the networks configured on the user's bouncer. Opens a
  // SHORT-LIVED probe connection authenticating with `PASS username:password`
  // (no `/network`). A bouncer that speaks soju's protocol (soju, evrd) ACKs
  // the soju.im/bouncer-networks cap the probe asks for; it's then asked with
  // `BOUNCER LISTNETWORKS` and the networks' `name` attributes are the result
  // (the reply batch's end resolves at once). Otherwise (ZNC) the probe sends
  // `*status ListNetworks` and parses the reply table. The probe is a bare ServerSession — no ChatService,
  // no saved-session row, no UI artifacts — torn down in the finally. Rejects
  // with a user-facing message on no/incomplete profile, no welcome, or a
  // dropped connection (e.g. bad password). The serverPass is never logged.
  //
  // A soju-style bouncer may not take the password as it is and instead
  // sign the probe in on no network, waiting for the sign-in to be allowed
  // on its website (evrd: "Sign in on the website to connect: <link>"). The
  // probe then stays open for that (onApproval gets the link, to show), asks
  // again once the bouncer says more, and gives up with what it said rather
  // than an empty list. cancelBouncerDiscovery ends a waiting probe.
  async discoverBouncerNetworks(onApproval?: (a: BouncerApproval) => void): Promise<string[]> {
    if (!this.engine) throw new Error('Not connected to the engine yet.');
    if (this.bouncerProbeInFlight) throw new Error('A discovery is already in progress.');
    const profile = getBouncerStore().get();
    if (!profile?.enabled || !profile.host || !profile.username) {
      throw new Error('Enable your bouncer in User Settings → Bouncer first.');
    }
    this.bouncerProbeInFlight = true;
    try {
      return await new Promise<string[]>((resolve, reject) => {
        const collected: string[] = [];
        // soju.im/bouncer-networks: whether the bouncer ACKed the cap, the
        // networks its LISTNETWORKS reply listed, and that reply's batch ref.
        let sojuNetworks = false;
        const listed: BouncerNetwork[] = [];
        let listBatch: string | null = null;
        // Pre-welcome NOTICEs / error numerics from the bouncer — surfaced in
        // the error message so a timeout/close isn't a blind failure (ZNC
        // says things like "Access denied" or "You need to specify a network").
        const diagnostics: string[] = [];
        let gotWelcome = false;
        let settled = false;
        let captureTimer: ReturnType<typeof setTimeout> | null = null;
        let unsubEvent: () => void = () => {};
        let unsubState: () => void = () => {};
        let session: ServerSession | null = null;
        // A soju-style LISTNETWORKS was answered (its batch began, or FAIL).
        let answered = false;
        // The bouncer is waiting for the sign-in to be allowed on its website.
        let awaitingApproval = false;
        // *status lines after the welcome, for a soju-style bouncer that
        // never answered: what it said instead.
        const statusSaid: string[] = [];
        const cleanup = (): void => {
          unsubEvent();
          unsubState();
          try { session?.disconnect(); } catch { /* best effort */ }
        };
        // Append the most recent bouncer diagnostic line to a base message.
        const withDiag = (base: string): string => {
          const last = diagnostics[diagnostics.length - 1];
          return last ? `${base} Bouncer said: "${last}"` : base;
        };
        // On web the bouncer is reached through the server's web gateway,
        // which may refuse it (a port it doesn't allow, an internal
        // address…) with an ERROR line before closing: the bouncer was never
        // contacted, so say that, not "check your credentials". The line
        // arrives as an ERROR event, and as the engine's error for the
        // connection's end.
        const gatewaySaid: string[] = [];
        const refusal = (): string | null => {
          for (const line of [...diagnostics, ...gatewaySaid]) {
            const text = gatewayRefusalText(line, profile.port);
            if (text) return text;
          }
          return null;
        };
        const finish = (err?: Error): void => {
          if (settled) return;
          settled = true;
          if (captureTimer) clearTimeout(captureTimer);
          clearTimeout(welcomeTimer);
          cleanup();
          this.cancelBouncerProbe = null;
          if (err) reject(err);
          else if (sojuNetworks && !answered) {
            const said = statusSaid[statusSaid.length - 1] ?? diagnostics[diagnostics.length - 1];
            reject(new Error(said
              ? `Your bouncer didn't list its networks. Bouncer said: "${said}"`
              : "Your bouncer didn't list its networks — check the username and password in User Settings → Bouncer."));
          } else resolve(sojuNetworks ? bouncerNetworkNames(listed) : parseZncNetworks(collected));
        };
        this.cancelBouncerProbe = () => finish(new Error(BOUNCER_DISCOVERY_CANCELLED));
        const restartCapture = (ms: number): void => {
          if (captureTimer) clearTimeout(captureTimer);
          captureTimer = setTimeout(() => finish(), ms);
        };
        // If we never see the welcome, give up rather than hang.
        const welcomeTimer = setTimeout(
          () => finish(new Error(refusal() ?? withDiag('Bouncer did not respond — check the host, port, TLS and credentials. If it uses a self-signed certificate, enable that option in User Settings → Bouncer.'))),
          BOUNCER_PROBE_WELCOME_MS,
        );
        session = this.engine!.connect({
          serverId: BOUNCER_PROBE_ID,
          hostname: profile.host,
          port: profile.port,
          tls: profile.tls,
          nick: sanitizeIrcNick(this.me?.handle ?? 'boson'),
          serverPass: `${profile.username}:${profile.password}`,
          tlsInsecure: profile.tlsInsecure || undefined,
          bouncerNetworks: true,
        });
        unsubState = session.onState((s, err) => {
          if (err && !gotWelcome) gatewaySaid.push(err);
          if (s === 'disconnected' && awaitingApproval) {
            finish(new Error('Your bouncer closed the connection before the sign-in was allowed. Pull again to get a new link.'));
          } else if (s === 'disconnected') {
            finish(new Error(refusal() ?? withDiag(gotWelcome
              ? 'Bouncer connection closed during discovery.'
              : 'Bouncer closed the connection — check your credentials (and the self-signed-cert option if it applies).')));
          }
        });
        unsubEvent = session.onEvent((e) => {
          if (e.Kind === 'CAP' && (e.Args?.[0] ?? '').toUpperCase() === 'ACK'
            && (e.Message ?? '').split(' ').includes(BOUNCER_NETWORKS_CAP)) {
            sojuNetworks = true;
            return;
          }
          if (e.Kind === '001') {
            gotWelcome = true;
            clearTimeout(welcomeTimer);
            if (sojuNetworks) session?.raw('BOUNCER LISTNETWORKS');
            else session?.privmsg('*status', 'ListNetworks');
            // Collect the reply for a short window, then resolve (a
            // bouncer-networks reply resolves as soon as its batch ends).
            restartCapture(BOUNCER_PROBE_CAPTURE_MS);
            return;
          }
          if (sojuNetworks) {
            if (e.Kind === 'BATCH') {
              const ref = e.Args?.[0] ?? '';
              if (ref.startsWith('+') && e.Args?.[1] === BOUNCER_NETWORKS_CAP) {
                listBatch = ref.slice(1);
                answered = true;
              } else if (listBatch !== null && ref === `-${listBatch}`) finish();
              return;
            }
            if (gotWelcome && !answered && e.From === '*status' && (e.Kind === 'PRIVMSG' || e.Kind === 'NOTICE') && e.Message) {
              statusSaid.push(e.Message);
              const url = URL_RE.exec(e.Message)?.[0];
              if (url && !awaitingApproval) {
                // Signed in on no network until it's allowed on the website:
                // keep the probe open for that.
                awaitingApproval = true;
                onApproval?.({ message: e.Message, url: url.replace(/[.,;:!?)]+$/, '') });
                restartCapture(BOUNCER_PROBE_APPROVAL_MS);
              } else if (awaitingApproval && !url) {
                // It said something new (allowed): ask again.
                session?.raw('BOUNCER LISTNETWORKS');
                restartCapture(BOUNCER_PROBE_CAPTURE_MS);
              }
              return;
            }
            if (e.Kind === 'BOUNCER') {
              answered = true;
              const net = parseBouncerNetworkArgs(e.Args);
              if (net) listed.push(net);
              return;
            }
            if (e.Kind === 'FAIL' && (e.Args?.[0] ?? '').toUpperCase() === 'BOUNCER') {
              answered = true;
              finish(new Error(`Bouncer refused to list networks: ${e.Message ?? 'unknown error'}`));
              return;
            }
          }
          // Capture diagnostics before welcome: any NOTICE, ERROR, or error
          // numeric (4xx/5xx). These reveal why ZNC isn't completing login
          // (or that the web gateway refused it).
          if (!gotWelcome && e.Message && (e.Kind === 'NOTICE' || e.Kind === 'ERROR' || /^[45]\d\d$/.test(e.Kind))) {
            diagnostics.push(e.Message);
          }
          if (e.From === '*status' && (e.Kind === 'PRIVMSG' || e.Kind === 'NOTICE')) {
            collected.push(e.Message);
          }
        });
      });
    } finally {
      this.bouncerProbeInFlight = false;
    }
  }

  // Ends a bouncer discovery still in flight (one waiting for its sign-in
  // to be allowed); it rejects with BOUNCER_DISCOVERY_CANCELLED.
  cancelBouncerDiscovery(): void {
    this.cancelBouncerProbe?.();
  }

  private async loadInitial(): Promise<void> {
    // The public directory is only the browse list: restoring the saved
    // session doesn't need it, so it loads alongside the IRC connections
    // instead of holding them back for a round trip (seconds on a phone).
    // It is optional too: with the backend unreachable (offline, self-hosted
    // setup, outage) the user must still see + connect to their locally-added
    // servers. Surface the error but carry on with an empty public list
    // instead of leaving `servers` null (an endless "Loading directory…" that
    // hides local entries) — and retry it until it loads.
    const listToken = this.listToken;
    const listing = this.browser.search(this.browseParams()).then(
      (page) => page,
      (e: unknown) => {
        if (!this.disposed) {
          this.error = e instanceof Error ? e.message : String(e);
          this.listingFailed = true;
        }
        return { servers: [] as Server[], hasMore: false, legacy: false, failures: [] };
      },
    );
    const finishListing = async (): Promise<void> => {
      const page = await listing;
      if (this.disposed) return;
      // A search started meanwhile owns the list now.
      if (listToken === this.listToken) this.applyPage(page);
      else if (this.servers === null) this.servers = page.servers;
      this.emit();
      this.maybeFlushPendingDeepLink();
      this.loadFacets();
      this.scheduleStartupRetry();
    };
    // Guest mode: synthesise a User from the local nick — no backend /me
    // call. The id `__guest__` is stable across reloads so chat-history
    // scoping has a consistent key for the guest's local-only logs.
    if (this.guestNick) {
      this.me = {
        id: '__guest__',
        handle: this.guestNick,
        is_discoverable: false,
        encrypted_user_secret: '',
        created_at: new Date().toISOString(),
      };
      this.emit();
      this.maybeRestoreSession();
      await finishListing();
      return;
    }
    this.profilePending = true;
    this.remoteSessionPending = true;
    void this.refreshPublicConfig();
    await this.loadAccount();
    await finishListing();
  }

  // Re-read the backend's capability switches (GET /config). Best effort:
  // on failure the last known value stands (null = assume on; a 403 from
  // the claim itself still turns it off).
  async refreshPublicConfig(): Promise<void> {
    if (this.guestNick || typeof this.directory.getPublicConfig !== 'function') return;
    try {
      const cfg = await this.directory.getPublicConfig();
      if (this.disposed) return;
      this.setNickClaimEnabled(cfg.nick_claim);
    } catch { /* keep the last known value */ }
  }

  private setNickClaimEnabled(on: boolean): void {
    if (this.nickClaimEnabled === on) return;
    this.nickClaimEnabled = on;
    this.emit();
  }

  // The signed-in user's profile (/me) and the cloud-synced saved session
  // (/me/session), whichever are still owed. A failure leaves its flag set
  // for scheduleStartupRetry; the rest still applies.
  private async loadAccount(): Promise<void> {
    const settle = <T>(p: Promise<T>) => p.then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    const [me, remote] = await Promise.all([
      this.profilePending ? settle(this.directory.getMe()) : Promise.resolve(null),
      this.remoteSessionPending ? settle(this.directory.getSavedSession()) : Promise.resolve(null),
    ]);
    if (this.disposed || this.guestNick) return;
    if (remote?.ok) {
      this.remoteSessionPending = false;
      // If the backend has a saved session, adopt it as authoritative —
      // last-write-wins across devices. Use saveSilent so applying the
      // remote state doesn't immediately PUT it back to the server. Not
      // once this device restored or connected on its own (the remote
      // answer came late): what's running here wins, and syncs up.
      const payload = remote.value;
      const { prefs: remotePrefs, ...remoteSession } = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
      if (payload && typeof payload === 'object' && !this.restored && this.connections.size === 0) {
        try {
          this.sessionStore.saveSilent(withLocalCursor(remoteSession as unknown as SavedSession, this.sessionStore.load()));
        } catch { /* best-effort */ }
      }
      // Preferences: the newer of the synced copy and this device's wins
      // (whatever this device is running; they apply live).
      const prefsOutcome = reconcilePrefs(remotePrefs);
      // Now that the saved session is in place, start pushing local changes
      // back. Not before: a push while the remote one is still unknown
      // could overwrite it with this device's (maybe empty) state.
      this.attachSessionSync();
      if (prefsOutcome === 'push') this.scheduleSessionPush();
    }
    if (me?.ok) {
      this.profilePending = false;
      this.me = me.value;
      // The profile answered: an error from an earlier attempt is resolved
      // (unless the list is still failing — that error stands).
      if (!this.listingFailed) this.error = null;
      if (me.value) this.loadOwned();
    } else if (me) {
      this.error = me.error instanceof Error ? me.error.message : String(me.error);
    }
    this.emit();
    // With the profile in: restore — the synced session if it arrived, else
    // whatever this device saved last (adopted later if that's nothing).
    if (!this.profilePending) this.maybeRestoreSession();
  }

  // Schedule the next retry of whatever startup load is still owed.
  private scheduleStartupRetry(): void {
    if (this.disposed || this.startupRetryTimer || this.startupInFlight) return;
    if (!this.profilePending && !this.remoteSessionPending && !this.listingFailed) {
      this.startupAttempt = 0;
      return;
    }
    const delay = Math.min(STARTUP_RETRY_MAX_MS, STARTUP_RETRY_BASE_MS * 2 ** this.startupAttempt);
    this.startupAttempt += 1;
    this.startupRetryTimer = setTimeout(() => {
      this.startupRetryTimer = null;
      void this.retryStartup();
    }, delay);
  }

  // The network is back / the window woke: retry owed loads now.
  private retryStartupNow(): void {
    if (this.disposed) return;
    if (this.startupRetryTimer) {
      clearTimeout(this.startupRetryTimer);
      this.startupRetryTimer = null;
    }
    this.startupAttempt = 0;
    void this.retryStartup();
  }

  private async retryStartup(): Promise<void> {
    if (this.disposed || this.startupInFlight) return;
    this.startupInFlight = true;
    try {
      if (this.listingFailed) {
        this.listingFailed = false;
        this.refreshDirectory();
      }
      if (!this.guestNick && (this.profilePending || this.remoteSessionPending)) await this.loadAccount();
      // The window woke / the network came back: an admin may have flipped
      // the switch meanwhile.
      void this.refreshPublicConfig();
    } finally {
      this.startupInFlight = false;
    }
    this.scheduleStartupRetry();
  }

  private scheduleSearch(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    const token = ++this.listToken;
    this.searchTimer = setTimeout(() => {
      this.searchTimer = null;
      void this.runSearch(token);
    }, SEARCH_DEBOUNCE_MS);
  }

  private async runSearch(token: number): Promise<void> {
    this.searching = true;
    // A page load for the previous search is moot now.
    this.loadingMore = false;
    this.emit();
    try {
      const page = await this.browser.search(this.browseParams());
      // If a newer search started while we were in flight, drop this result
      // (that search owns `searching` now).
      if (this.disposed || token !== this.listToken) return;
      this.applyPage(page);
      // The backend answered: an earlier list failure is resolved. Not when
      // the initial load never got `me` (account mode) — that error still
      // explains why nothing can connect.
      if (this.me !== undefined) this.error = null;
      this.listingFailed = false;
      this.searching = false;
      this.emit();
    } catch (e) {
      if (this.disposed || token !== this.listToken) return;
      this.error = e instanceof Error ? e.message : String(e);
      this.listingFailed = true;
      this.searching = false;
      this.emit();
      this.scheduleStartupRetry();
    }
  }

  // Force a fresh fetch of the public directory list using the current
  // query as-is. Bumps listToken so any in-flight debounced search
  // result drops on arrival — the explicit refresh wins. Called from
  // the header's manual "Refresh" button AND when the add-server
  // modal closes (which may have left a newly-verified row that
  // needs to show up in the grid).
  refreshDirectory(): void {
    this.listToken += 1;
    void this.runSearch(this.listToken);
  }

  // A federated session (alice@boson.chat on this server) or one signed in
  // through an identity provider connects without the identity key
  // (modules/identity/key-request.ts).
  private keyNotNeeded(): boolean {
    return isPasswordless(this.auth.getState().session);
  }

  private maybeRestoreSession(): void {
    if (this.restored) return;
    if (!this.engine || !this.me?.handle) {
      // Engine missing or no handle yet — restore can't proceed. Clear the
      // splash if we optimistically set it in the constructor.
      if (this.restoring && this.me !== undefined) {
        this.restoring = false;
        this.emit();
      }
      return;
    }
    // Identity is only required for account mode (SASL key derivation, etc.).
    // Guests connect anonymously, and a federated session logs in with its
    // server's token, so both proceed when locked.
    if (!this.guestNick && !this.keyNotNeeded() && !this.identity.isUnlocked()) return;
    const stored = this.sessionStore.load();
    const saved = stored && { ...stored, servers: stored.servers.filter((s) => !s.server.parked) };
    if (!saved || saved.servers.length === 0) {
      if (this.restoring) {
        this.restoring = false;
        this.emit();
      }
      return;
    }
    this.restored = true;
    this.restoring = true;
    // Queue all channels per server before kicking off connects so the
    // `connected` callback can replay joins as each server reaches ready.
    for (const s of saved.servers) {
      this.pendingJoins.set(s.server.id, s.channels.slice());
    }
    // Restore the active-server choice before issuing connects so the rail
    // starts on the right tile from the very first emit. If the saved
    // activeServerId is missing or stale, fall back to the first record.
    const restoreActive = saved.activeServerId
      && saved.servers.some((s) => s.server.id === saved.activeServerId)
      ? saved.activeServerId
      : saved.servers[0]!.server.id;
    this.activeServerId = restoreActive;
    this.applyForegroundState();
    // Spin up every saved server's IRC session in parallel — without each
    // one grabbing focus as it comes up (the restored active one above wins).
    for (const s of saved.servers) {
      void this.connectWith(s.server, { focus: false });
    }
  }

  // Build a brand-new connection (ServerSession + ChatService + listeners) for
  // the given server, store it in the map, and fire off the engine connect.
  private async connectWith(server: Server | SavedServer, opts: { focus?: boolean; carry?: ConversationCarry } = {}): Promise<void> {
    if (!this.engine || !this.me?.handle) return;
    // Already have a live Connection record for this server? Skip — caller
    // paths overlap (user-initiated connect, saved-session restore, and the
    // setIdentity flow can all reach here concurrently). Re-running would
    // overwrite the existing Connection in `this.connections` and orphan
    // its subscriptions on the engine session. Callers that genuinely want
    // to reconnect a wedged server tear the entry down first.
    if (this.connections.has(server.id)) return;

    // Wire up per-channel persistence iff both the store and a userId are
    // available. Either being null falls back to legacy in-memory-only chat —
    // the message log dies with the page but otherwise everything still works.
    const userId = this.getUserId();
    const persistence = this.history && userId
      ? { history: this.history, scope: { userId, serverId: server.id, serverName: server.name } }
      : undefined;

    if (this.disposed) return;

    // Connect with no SASL by default. The previous always-on SASL path used
    // an HMAC of (user_secret, serverId) which only Boson-native servers can
    // verify; public networks like Libera reject it as a bad SASL PLAIN. The
    // intended model is per-server `auth: 'none' | 'nickserv-sasl' |
    // 'boson-sasl'` stored on SavedServer, configured via server settings.
    // Until that lands we always connect anonymously — users can still
    // /msg NickServ REGISTER on networks where they want a registered nick.
    //
    // Sanitize the Boson handle into an IRC-legal nick — boson handles are
    // typically email-shaped, but IRC servers reject `@` and `.` with 432
    // ERR_ERRONEUSNICKNAME and registration stalls silently.
    let ircNick = sanitizeIrcNick(this.me.handle);
    // Pull the stored NickServ password for this server (if any) so
    // the engine can auto-identify after RPL_WELCOME. Plain-text in
    // localStorage today; same path that the Advanced settings panel
    // writes to. Empty / absent disables auto-identify.
    // Wait for the credentials store to hydrate from its (async) secure
    // backing before reading — otherwise a cold-start saved-server auto-
    // connect could read an empty cache and silently skip auto-identify.
    // No-op on the sync localStorage store (no whenHydrated).
    const credStore = getServiceCredentialsStore();
    await credStore.whenHydrated?.();
    const storedCreds = credStore.get(server.id);

    // Bouncer routing: when this server is configured to route through the
    // bouncer AND the global profile is enabled, connect to the bouncer
    // instead of the network directly, authenticating with PASS
    // `username[/network]:password` (girc.Config.ServerPass). The per-server
    // route lives on the saved-session row (keyed by serverId) — a fresh
    // directory `Server` doesn't carry it, so we look it up from the store.
    // We only touch the (keychain-backed) bouncer profile store when a route
    // is actually configured, so the common no-bouncer path never pays its
    // hydration cost.
    // The saved row wins over the object passed in: a live connection holds
    // a snapshot of its row from connect time, which a later Server settings
    // → Bouncer save doesn't update.
    const route = this.sessionStore.load()?.servers.find((s) => s.server.id === server.id)?.server.bouncer
      ?? (server as SavedServer).bouncer;
    let host = server.hostname, port = server.port, tls = server.tls;
    // Direct-connection defaults from the manually-added server: the PASS
    // line + SASL come from the (keychain-backed) credentials store; the
    // non-secret tlsInsecure flag lives on the local-server record. All are
    // undefined for ordinary directory servers. The bouncer branch below
    // overrides them when a route is active.
    let serverPass: string | undefined = storedCreds?.serverPass;
    let sasl: { user: string; password: string } | undefined = storedCreds?.sasl;
    let nickservPassword: string | undefined = storedCreds?.nickservPassword;
    let tlsInsecure: boolean | undefined =
      loadLocalServers().find((s) => s.id === server.id)?.tlsInsecure || undefined;
    // True only when the bouncer branch below actually swaps the target —
    // a route on a disabled profile connects directly.
    let viaBouncer = false;
    let bouncerNoFloodControl = false;
    if (route?.route) {
      const bouncerStore = getBouncerStore();
      await bouncerStore.whenHydrated?.();
      const profile = bouncerStore.get();
      if (profile?.enabled && profile.host) {
        host = profile.host;
        port = profile.port;
        tls = profile.tls;
        tlsInsecure = profile.tlsInsecure || undefined;
        const net = (route.network ?? '').trim();
        const userPart = net ? `${profile.username}/${net}` : profile.username;
        serverPass = `${userPart}:${profile.password}`; // sensitive — never log
        // The PASS line authenticates us to the bouncer; the server's own
        // SASL creds don't apply to that hop, so don't forward them.
        sasl = undefined;
        viaBouncer = true;
        bouncerNoFloodControl = profile.floodControl === false;
      }
    }
    // The network's own account (self-hosted boson networks, and boson.chat
    // itself): log in to IRC with its access token (SASL OAUTHBEARER), as
    // its username. A connect the user started may ask them to sign in
    // first, or to go on as a guest. Not through a bouncer: the bouncer
    // logs in upstream itself.
    let oauthbearer: { token: string } | undefined;
    let loginLink: NetworkLink | null = null;
    // The account from elsewhere it signs in with (SavedServer.account):
    // signed in as again after the app was signed out and back in, or on
    // another device. Kept as it was unless this connect says otherwise.
    const savedAccount = this.sessionStore.load()?.servers.find((s) => s.server.id === server.id)?.server.account
      ?? (server as SavedServer).account;
    let account = savedAccount;
    if (!viaBouncer) {
      const guestOnce = this.guestOnce.delete(server.id);
      const accounts = this.netAccounts();
      const login = await resolveIrcLogin(accounts, server.hostname, {
        interactive: opts.focus !== false && !this.restoring,
        serverName: server.name,
        guest: guestOnce,
        ...(savedAccount ? { account: savedAccount } : {}),
      });
      if (login === 'cancel') return;
      loginLink = login.link;
      // Signed in: as that account from elsewhere, or (a local account, which
      // only signs in by asking) none to sign in as by itself. A guest by
      // choice: none either.
      if (login.token) account = login.identity;
      else if (guestOnce || (login.link && accounts?.guestChosen(server.hostname))) account = undefined;
      // The wait (discovery, maybe a sign-in) may have let synced
      // credentials land (NickServ password, SASL): use the current ones.
      const latest = credStore.get(server.id);
      if (latest?.sasl) sasl = latest.sasl;
      nickservPassword = latest?.nickservPassword ?? nickservPassword;
      if (login.token) {
        oauthbearer = { token: login.token };
        if (login.nick) ircNick = login.nick;
      }
    }
    // This device's nick for the server wins over the handle-derived
    // default, so it outlives reconnects and restarts: the one the user
    // picked (/nick, Change nick), or the one a bouncer keeps the shared
    // connection on (a bouncer ignores the nick a client registers with and
    // welcomes it under its own, which ChatService then saves here). A
    // change the user asked for that the last connection never got an
    // answer to comes first. Through the user's own bouncer the nick is the
    // bouncer connection's, not the one to register with directly (the
    // bouncer holds it): kept apart.
    const nickKey = serverNickKey(viaBouncer ? `${server.id}@bouncer` : server.id, userId);
    const pendingNick = this.pendingNicks.get(nickKey);
    const picked = pendingNick ?? loadServerNick(nickKey);
    if (picked) ircNick = picked;
    // Re-check after the awaits above: a concurrent connectWith for this
    // server (restore + a click) may have registered it meanwhile, and a
    // second ChatService on the same session would double every event.
    if (this.disposed || this.connections.has(server.id)) return;
    const target = bouncerTarget(route, viaBouncer ? getBouncerStore().get() : null);
    // Already attached to this ZNC network under another server (a routed
    // directory server and a bouncer network row, say): a second attach
    // would mirror the first, and its Disconnect network / closed channels
    // would hit both. Use the one that's there.
    if (viaBouncer) {
      const twin = Array.from(this.connections.values())
        .find((c) => c.serverId !== server.id && c.target === target && c.engineState !== 'disconnected');
      if (twin) {
        this.pendingJoins.delete(server.id);
        if (opts.focus !== false || this.activeServerId === null) {
          this.activeServerId = twin.serverId;
          this.applyForegroundState();
        }
        this.emit();
        return;
      }
    }

    const session = this.engine.connect({
      serverId: server.id,
      hostname: host,
      port,
      tls,
      nick: ircNick,
      sasl,
      ...(oauthbearer ? { oauthbearer } : {}),
      nickservPassword,
      // Known from an earlier connection: no services probe this time.
      ...(loadServicesVerdict(server.id) ? { servicesFramework: loadServicesVerdict(server.id) } : {}),
      serverPass,
      tlsInsecure,
      // Bouncer hints for the engine: treat this as a bouncer link from the
      // start, and (unless the user opted out per server) ask the bouncer to
      // connect its upstream network when it attaches disconnected.
      // Flood control stays on unless the user turned it off in the profile.
      ...(viaBouncer ? {
        bouncer: true,
        bouncerAutoConnect: (route?.autoConnect ?? true) && !route?.upstreamOff,
        ...(bouncerNoFloodControl ? { bouncerNoFloodControl: true } : {}),
      } : {}),
    });
    // Pass the nick-claim API so signed-in users get the automated
    // claim flow. The interface is the minimal subset of
    // DirectoryService — anything that has a working backend HTTP
    // channel satisfies it.
    const chat = new ChatService(session, ircNick, persistence, {
      nickClaimAPI: {
        createNickClaim: (input) => this.directory.createNickClaim(input),
        getNickClaim: (id) => this.directory.getNickClaim(id),
        isEnabled: () => this.nickClaimEnabled !== false,
        onDisabled: () => this.setNickClaimEnabled(false),
      },
      // Routed through the user's bouncer → server-side history exists; enables
      // scroll-back immediately (independent of runtime ZNC detection). Keyed on
      // serverPass, not the route toggle: if the route is on but the bouncer
      // profile is disabled we connect directly, so it's not really a bouncer.
      bouncer: !!serverPass,
      // Server identity for notifications + Inbox attribution. Signed-in users
      // also get it via the persistence scope; guests (no persistence) only
      // have this, so without it their notifications carry no server name.
      server: { serverId: server.id, serverName: server.name },
      onBouncerUpstreamWanted: (wanted) => this.rememberUpstreamWanted(server.id, wanted),
      // Small in-memory windows; what leaves memory goes to IndexedDB (one
      // store per server, kept across its reconnects).
      olderStore: this.olderStoreFor(server.id),
      windows: DEFAULT_WINDOWS,
      // Who people were after they've left (local only; per user + server,
      // kept across reconnects and runs).
      seen: seenStoreFor(seenNamespace(server.id, userId)),
      // How far each conversation was read, so unread badges survive
      // closing the app (local; synced with the server's read markers).
      readMarkers: readMarkerStoreFor(seenNamespace(server.id, userId)),
      // The services package, remembered so the next connect needn't probe.
      servicesVerdicts,
      nickChoice: {
        save: (nick) => { this.pendingNicks.delete(nickKey); saveServerNick(nickKey, nick); },
        pending: (nick) => { if (nick) this.pendingNicks.set(nickKey, nick); else this.pendingNicks.delete(nickKey); },
      },
      ...(pendingNick ? { pendingNick } : {}),
    });
    if (opts.carry) chat.seedConversations(opts.carry);
    else {
      // A fresh start: back to the channel the user was last reading.
      const lastActive = this.sessionStore.load()?.servers.find((s) => s.server.id === server.id)?.activeChannel;
      if (lastActive) chat.restoreActiveChannel(lastActive);
    }
    chat.attach();
    chat.setNotifier((ev) => getNotifier().notify(ev));

    const conn: Connection = {
      serverId: server.id,
      server,
      chat,
      session,
      engineState: session.state(),
      error: null,
      bouncerUpstream: session.bouncerUpstream?.() ?? null,
      target,
      unsubscribeState: () => {},
      unsubscribeBouncerUpstream: () => {},
      unsubscribeChat: () => {},
      unsubscribePresence: () => {},
    };

    // Push notifications (docs/push.md §3): offered on Boson networks to
    // people signed in with that network's account, not to guests or
    // through a bouncer; registered on every connect.
    conn.unsubscribePush = getPushManager().attach({
      serverId: server.id,
      serverName: (loginLink ? this.netAccounts()?.nameFor(loginLink.authUrl, server.name) : '') || server.name,
      host: server.hostname,
      boson: !!loginLink,
      viaBouncer,
      signedIn: !!oauthbearer,
      session,
    });

    // Presence: publish our IRC identity for this connection + resolve other
    // members into profile images (avatar cache). No-ops while signed-out /
    // before the network name is known. Falls back to the server hostname as
    // the cross-client network key when the server sends no NETWORK= token.
    conn.unsubscribePresence = new PresenceService(
      chat,
      {
        publishPresence: (input) => this.directory.publishPresence(input),
        lookupPresence: (network, members) => this.directory.lookupPresence(network, members),
        ownAvatarUrl: () => this.me?.avatar_url,
      },
      server.id,
      server.hostname,
      () => !this.guestNick && this.getUserId() !== null,
    ).start();

    // Per-server engine state subscription. The ServerSession's first
    // notification fires synchronously with the current state ('connecting'
    // immediately after connect()); subsequent updates flow from incoming
    // status messages.
    // A rejected password (464 ERR_PASSWDMISMATCH — ZNC's "Invalid
    // Password" / "Password required", or a server's own PASS check) won't
    // change on retry, and retrying a bouncer login every 15s can get the IP
    // banned. Remember it so the drop that follows stops auto-reconnect.
    let passwordRejected: string | null = null;
    // ZNC attached us to no network (the route's network name doesn't exist
    // on the bouncer): nothing would ever work, and Connect network just
    // gets "You must be connected with a network…". End it and say why.
    let networkMissing: string | null = null;
    // The network wants an account: it refused a guest (FAIL
    // ACCOUNT_REQUIRED), or refused our token (904).
    let accountRefusal: 'required' | 'token' | null = null;
    const unsubscribeAuth = session.onEvent((e) => {
      if (e.Kind === '464') passwordRejected = e.Message || 'Password incorrect';
      // A boson network's IRC asking for a password we didn't send (a
      // self-hosted network's bouncer bridge takes only its own accounts'
      // tokens): it wants its account — sign in rather than retry.
      if (e.Kind === '464' && !viaBouncer && loginLink && !oauthbearer && !serverPass) accountRefusal = 'required';
      if (!viaBouncer && isAccountRequired(e)) accountRefusal = 'required';
      if (!viaBouncer && oauthbearer && isSaslFailure(e)) accountRefusal = 'token';
      if (viaBouncer && networkMissing === null && e.Kind === 'PRIVMSG' && /^\*.*status$/i.test(e.From ?? '')) {
        const m = /^Network (\S+) doesn't exist/.exec(e.Message ?? '');
        if (m || /^You must be connected with a network/.test(e.Message ?? '')) {
          networkMissing = m?.[1] ?? (route?.network ?? '').trim();
          session.disconnect();
        }
      }
    });
    const unsubscribeStateOnly = session.onState((state, sessionError) => {
      conn.engineState = state;
      // Surface session-level errors (engine refused connect, IRC 4xx/5xx
      // numeric, etc.) on the connection itself — without this the splash
      // would just say "Disconnected" with no reason.
      if (sessionError) conn.error = sessionError;
      if (!viaBouncer && !oauthbearer && accountRefusal === null && isAccountRequiredText(sessionError)) accountRefusal = 'required';
      // Clear stale errors once we successfully reach connected.
      if (state === 'connected') conn.error = null;
      if (state === 'connected') {
        // Reset the auto-reconnect counters — the cycle is over.
        this.resetAutoReconnect(server.id);
        // Replay any pending joins for this server now that IRC is ready.
        const queued = this.pendingJoins.get(server.id);
        const requested = this.requestedJoins.get(server.id);
        this.requestedJoins.delete(server.id);
        const isRequested = (ch: string): boolean => !!requested && ch.toLowerCase() === requested.toLowerCase();
        if (queued && queued.length > 0) {
          this.pendingJoins.delete(server.id);
          // Defer to the next microtask so subscribers see the connected
          // state before joins are issued. The saved channels join in the
          // background, so the restore lands on the one the user was last
          // in (ChatService.restoreActiveChannel); a channel the user asked
          // for is a pick and is shown.
          if (viaBouncer) {
            const rest = queued.filter((ch) => !isRequested(ch));
            if (requested) queueMicrotask(() => { if (!this.disposed) conn.chat.join(requested, { byUser: true }); });
            if (rest.length > 0) this.joinMissingViaBouncer(server.id, conn, rest);
          } else {
            queueMicrotask(() => {
              if (this.disposed) return;
              queued.forEach((ch) => conn.chat.join(ch, isRequested(ch) ? { byUser: true } : { focus: false }));
            });
          }
        }
        this.scheduleAutojoin(server.id);
        this.scheduleNetworkAutojoin(server.id);
        if (this.restoring) this.restoring = false;
        // A push notification opened before this server was connected.
        const pa = this.pendingActivation;
        if (pa?.serverId === server.id) {
          this.pendingActivation = null;
          queueMicrotask(() => { if (!this.disposed) this.activateFromNotification(pa.serverId, pa.channel); });
        }
      }
      if (state === 'disconnected' || state === 'idle') {
        if (this.restoring) this.restoring = false;
        // If we landed in disconnected without any explicit error reported,
        // fill in a generic reason so the splash isn't blank — the engine's
        // stdout logs will have the technical detail.
        if (state === 'disconnected' && !conn.error) {
          conn.error = 'Connection closed without an error message — check the engine terminal for details.';
        }
        // Schedule the next reconnect attempt (no-op if cancelled or
        // already-disposed). Idle is the pre-connect resting state and
        // not a drop, so we skip auto-reconnect for it.
        if (state === 'disconnected' && accountRefusal !== null) {
          const name = loginLink ? (this.netAccounts()?.nameFor(loginLink.authUrl, server.name) ?? server.name) : server.name;
          conn.error = accountRefusal === 'token'
            ? `${name} didn't accept your account for IRC. Sign in again, or connect as a guest.`
            : `${name} requires an account. Sign in to connect.`;
          this.cancelAutoReconnect(server.id);
          this.autoReconnect.get(server.id)!.cancelledForError = true;
          const kind = accountRefusal;
          accountRefusal = null;
          void this.askToSignIn(server, kind);
        } else if (state === 'disconnected' && networkMissing !== null) {
          conn.error = `Your bouncer has no network named "${networkMissing}". Check the network name in this server's settings (Bouncer), or pull the list in Directory → Bouncer.`;
          this.cancelAutoReconnect(server.id);
          this.autoReconnect.get(server.id)!.cancelledForError = true;
        } else if (state === 'disconnected' && passwordRejected !== null) {
          conn.error = viaBouncer
            ? `Your bouncer rejected the login (${passwordRejected}). Check the username and password in User settings → Bouncer.`
            : route?.route
              // Routed, but no usable bouncer profile (turned off, or not on
              // this device yet): a bouncer network's row points at the
              // bouncer itself, which wants a login.
              ? `This server is set to go through your bouncer, which is turned off or not set up on this device. Turn it on in User settings → Bouncer.`
              : `The server rejected the password (${passwordRejected}). Check it in Server settings, then reconnect.`;
          this.cancelAutoReconnect(server.id);
          this.autoReconnect.get(server.id)!.cancelledForError = true;
        } else if (state === 'disconnected') {
          // Deferred: a connect that fails outright (engine down) reports
          // 'disconnected' synchronously, before this connection is in the
          // map — scheduling now would find nothing and never retry.
          queueMicrotask(() => {
            if (this.connections.get(server.id) === conn) this.scheduleAutoReconnect(server.id);
          });
        }
      }
      this.emit();
    });
    conn.unsubscribeState = () => { unsubscribeStateOnly(); unsubscribeAuth(); };

    // Bouncer upstream state → connection snapshot (drives the Bouncer tab's
    // per-network badges). Sticky: replays synchronously if already known.
    conn.unsubscribeBouncerUpstream = session.onBouncerUpstream?.((upstream) => {
      if (conn.bouncerUpstream === upstream) return;
      conn.bouncerUpstream = upstream;
      this.emit();
    }) ?? (() => {});

    // Persist this connection into the saved-session set. SessionStore v2
    // keeps one record per server so a multi-server session round-trips
    // across launches. `upsertServer` refreshes name/host details too.
    this.sessionStore.upsertServer({
      id: server.id, name: server.name, hostname: server.hostname,
      port: server.port, tls: server.tls, account,
    });

    // Re-render trigger only — ChatService state changes need to flow into
    // the bloc's snapshot so the view re-renders the unread badges etc.
    // Persistence is NOT derived from this stream because a freshly-rebuilt
    // ChatService emits an empty channel list during reconnect, which would
    // otherwise overwrite the saved channels we're about to re-join.
    const unsubRender = chat.subscribe(() => this.emit());

    // Persistence: react only to user-initiated membership transitions.
    // - join: add this channel to the saved set (idempotent)
    // - part: user explicitly left → remove from saved set
    // - kick: server kicked us → remove from saved set
    // Connection drops fire NO events, so saved channels stay intact across
    // reconnects. Sessions / rejoins re-confirm the saved set via add.
    const unsubMembership = chat.onSelfMembership((event) => {
      switch (event.kind) {
        case 'join':
          this.sessionStore.addChannel(conn.serverId, event.channel);
          break;
        case 'part':
        case 'kick':
          this.sessionStore.removeChannel(conn.serverId, event.channel);
          break;
      }
    });

    // Active-channel cursor: persist it so the saved session restores back to
    // the same channel the user was reading. Subscribing to chat state and
    // mirroring activeChannel is safe — even a fresh ChatService starts with
    // activeChannel=null, which is the right default. The previous value
    // remains valid until setActive() updates it.
    let lastSavedActive: string | null = null;
    const unsubActive = chat.subscribe((state: ChatState) => {
      // Not while the restore is still waiting for the channel the user was
      // last in: what's shown meanwhile (the first channel to join, or
      // nothing) would overwrite it, and a relaunch would then land there.
      if (state.activeChannel !== lastSavedActive && !chat.restoringActive()) {
        lastSavedActive = state.activeChannel;
        if (state.activeChannel !== null) {
          this.sessionStore.setActiveChannel(conn.serverId, state.activeChannel);
        }
      }
    });

    conn.unsubscribeChat = () => {
      unsubRender();
      unsubMembership();
      unsubActive();
    };

    this.connections.set(server.id, conn);
    if (opts.focus !== false || this.activeServerId === null) {
      this.activeServerId = server.id;
      // Remembered like a rail click, so a relaunch restores this server as
      // the active one.
      this.sessionStore.setActiveServer(server.id);
    }
    this.applyForegroundState();

    // Pre-emit so subscribers see the new connection immediately, even
    // before the engine's first onState notification.
    this.emit();
  }

  private netAccounts(): NetworkAccounts | null {
    return this.netAccountsDep === undefined ? getNetworkAccounts() : this.netAccountsDep;
  }

  // The IRC server refused us for want of an account (or refused our
  // token): show the network's sign-in, and reconnect with what the user
  // picks.
  private async askToSignIn(server: Server | SavedServer, kind: 'required' | 'token'): Promise<void> {
    const accounts = this.netAccounts();
    const link = await accounts?.discover(server.hostname).catch(() => null);
    if (!accounts || !link || this.disposed) return;
    if (kind === 'required') accounts.setGuestChosen(server.hostname, false);
    const outcome = await accounts.promptSignIn({
      link,
      serverName: server.name,
      reason: kind === 'token' ? 'expired' : 'required',
      allowGuest: kind === 'token' && await accounts.guestAllowed(link),
    });
    if (outcome === 'cancel' || this.disposed || !this.connections.has(server.id)) return;
    if (outcome === 'guest') this.guestOnce.add(server.id);
    const ar = this.autoReconnect.get(server.id);
    if (ar) { ar.cancelled = false; ar.cancelledForError = false; }
    await this.reconnectServer(server.id);
  }

  // Drop listeners + (optionally) send a per-server disconnect to the engine.
  // First connect to a listing with default channels: give the network's
  // own auto-join (RoleServ's SAJOIN) a moment, then join the ones we still
  // aren't in. Quietly: a refusal is logged, not shown. Not done again for
  // this network once it ran.
  private scheduleAutojoin(serverId: string): void {
    const listing = this.autojoinWanted.get(serverId);
    if (!listing) return;
    this.autojoinWanted.delete(serverId);
    setTimeout(() => {
      if (this.disposed) return;
      const conn = this.connections.get(serverId);
      if (!conn || conn.engineState !== 'connected') {
        // Dropped meanwhile: try again on the next registration.
        if (conn) this.autojoinWanted.set(serverId, listing);
        return;
      }
      const have = conn.chat.getState().channels.map((c) => c.name);
      const todo = channelsToAutojoin(listing.autojoin_channels ?? [], have);
      markAutojoinDone(listing);
      if (todo.length > 0) console.info(`[directory] joining ${listing.name}'s default channels: ${todo.join(', ')}`);
      for (const ch of todo) conn.chat.join(ch, { focus: false, quiet: true });
    }, AUTOJOIN_DELAY_MS);
  }

  // The network's own auto-join channels (its auth service's /v1/config),
  // for networks whose IRC has no RoleServ to join people to them
  // (modules/directory/network-autojoin.ts): on every registration, a
  // moment later, the ones not handled before for this account or guest
  // nick. Quietly; leaving one sticks.
  private scheduleNetworkAutojoin(serverId: string): void {
    const accounts = this.netAccounts();
    const first = this.connections.get(serverId);
    if (!accounts || !first) return;
    const server = first.server;
    void (async () => {
      const link = await accounts.discover(server.hostname).catch(() => null);
      if (!link || this.disposed) return;
      const cfg = await accounts.config(link.authUrl).catch(() => null);
      const session = accounts.sessionFor(link);
      const wanted = networkAutojoinChannels(cfg, { guest: !session });
      if (wanted.length === 0) return;
      setTimeout(() => {
        const conn = this.connections.get(serverId);
        if (this.disposed || !conn || conn.engineState !== 'connected') return;
        const who = autojoinWho({ userId: session?.user.id, guestNick: this.guestNick ?? conn.chat.selfIdentity().nick });
        const synced = session ? this.sessionStore.load()?.servers.find((s) => s.server.id === serverId)?.networkAutojoined ?? [] : [];
        const done = [...networkAutojoined(server, who), ...synced];
        const have = conn.chat.getState().channels.map((c) => c.name);
        const todo = networkChannelsToJoin(wanted, done, have);
        if (todo.length > 0) console.info(`[netauth] joining ${server.name}'s auto-join channels: ${todo.join(', ')}`);
        for (const ch of todo) conn.chat.join(ch, { focus: false, quiet: true });
        // Handled, joined now or already in: a later part sticks.
        markNetworkAutojoined(server, who, wanted);
        if (session) this.sessionStore.addNetworkAutojoined(serverId, wanted);
      }, AUTOJOIN_DELAY_MS);
    })();
  }

  private teardownConnection(c: Connection, opts: { sendDisconnect: boolean }): void {
    c.unsubscribeState();
    c.unsubscribeBouncerUpstream();
    c.unsubscribeChat();
    c.unsubscribePresence();
    c.unsubscribePush?.();
    c.chat.detach();
    if (opts.sendDisconnect && !c.session.isDisposed()) {
      c.session.disconnect();
    }
  }
}

// A saved bouncer network (routed through the user's bouncer profile): its
// host:port is the bouncer's, shared by all of them, so it is only ever the
// same server as another by id.
function isBouncerRoute(server: Server | SavedServer): boolean {
  return 'bouncer' in server && server.bouncer?.route === true;
}

// A web gateway's refusal (stack images/webircgateway): one line before it
// closes the socket, "Gateway refused (<code>): <reason>".
const GATEWAY_REFUSED_RE = /Gateway refused \((\w+)\):\s*(.*)$/;

// gatewayRefusalText explains a web gateway's refusal of the bouncer at
// port, or is null when line isn't one. The gateway's own reason is kept:
// it says which rule refused it.
export function gatewayRefusalText(line: string, port: number): string | null {
  const m = GATEWAY_REFUSED_RE.exec(line.trim());
  if (!m) return null;
  const [, code, reason] = m;
  const said = reason ? ` Gateway said: "${reason}"` : '';
  switch (code) {
    case 'port':
      // System ports (< 1024) and well-known services' ports are never
      // opened; any other port an admin can allow.
      return /\bnever\b/.test(reason)
        ? `This server's web gateway never allows port ${port} — run your bouncer on another port, or use the desktop app.${said}`
        : `This server's web gateway doesn't allow port ${port} — ask its admin to allow it, or use the desktop app.${said}`;
    case 'address':
      return `This server's web gateway only reaches public addresses, not your bouncer's — use the bouncer's public address, or the desktop app.${said}`;
    case 'connect':
      return `This server's web gateway couldn't reach your bouncer: ${reason || 'unknown error'}. Check the host and port in User Settings → Bouncer.`;
    default:
      return `This server's web gateway refused to connect to your bouncer: ${reason || code}`;
  }
}
