// Package irc wraps girc with the surface the engine exposes to the
// renderer. Lives client-side per the PRD; the boson backend never imports it.
package irc

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/lrstanley/girc"
)

type Config struct {
	Hostname string
	Port     int
	TLS      bool
	Nick     string
	User     string // ident
	RealName string
	SASL     *SASLPlain
	// OAuthBearer logs in with the network's own access token (SASL
	// OAUTHBEARER). With SASL set too, PLAIN is the fallback for a server
	// that doesn't offer OAUTHBEARER.
	OAuthBearer *SASLOAuthBearer
	ConnTimeout time.Duration
	// NickservPassword, when non-empty, triggers `PRIVMSG NickServ
	// IDENTIFY <password>` immediately after RPL_WELCOME. The engine
	// also runs the services-framework probe on welcome regardless.
	// Stored plain-text on the renderer side and passed down on each
	// connect / reconnect.
	NickservPassword string
	// ServicesFramework: the services package an earlier connection to this
	// network detected (atheme / anope / ergo). When set, the welcome probe
	// (VERSION, then HELP, to NickServ/ChanServ/HostServ) isn't sent. Empty
	// or "unknown" probes as before.
	ServicesFramework ServicesFramework
	// ServerPass, when non-empty, is sent as the IRC PASS line before
	// registration (girc.Config.ServerPass). Used for bouncer auth — ZNC
	// expects `username[/network]:password`. girc marks the PASS event
	// Sensitive; never log this value.
	ServerPass string
	// TLSInsecure skips TLS certificate verification. Only honoured when
	// TLS is true. For self-signed bouncer certs the user explicitly
	// trusts — a footgun, off by default.
	TLSInsecure bool
	// Bouncer marks a connection the renderer routed through the user's
	// bouncer profile. Bouncer handling also switches on by itself when the
	// wire shows ZNC (001 from irc.znc.in, or a status@znc.in message); the
	// flag just means upstream-state reporting starts without waiting for
	// such a signal. See bouncer.go.
	Bouncer bool
	// BouncerAutoConnect: when the bouncer reports its upstream disconnected
	// at attach time, send `connect` to the status bot automatically (once
	// per engine connection, never after an explicit BouncerDisconnect).
	BouncerAutoConnect bool
	// BouncerNoFloodControl: the user turned flood control off for their
	// bouncer, so lines to it go out unpaced (the bouncer still applies its
	// own flood control upstream). Direct connections are always paced.
	BouncerNoFloodControl bool
	// BouncerNetworks requests soju.im/bouncer-networks when the server
	// offers it (soju, evrd), so the connection can send BOUNCER
	// LISTNETWORKS. Off for chat connections: with the cap and no network
	// named, such a bouncer binds the client to no network. The renderer's
	// network-discovery probe turns it on.
	BouncerNetworks bool
}

type SASLPlain struct {
	User     string
	Password string
}

// Event mirrors the subset of girc message types we forward to the renderer.
type Event struct {
	Kind    string            // "PRIVMSG" | "NOTICE" | "JOIN" | "PART" | "QUIT" | "001" (welcome) | "TAGMSG" | "ACCOUNT" | "CHGHOST" | etc.
	From    string            // nick/source
	Target  string            // channel or our nick (for DMs)
	Message string            // trailing message (reason, body, etc.)
	Args    []string          `json:"Args,omitempty"` // additional positional params (KICK: kicked-nick; MODE: modestring + args)
	Tags    map[string]string `json:"Tags,omitempty"` // IRCv3 message tags (e.g. "+typing": "active")
	// Host is the source's hostname (from the nick!user@host prefix), when
	// the wire carried one. Powers Boson-member presence matching.
	Host string `json:"Host,omitempty"`
	// User is the source's ident (the "user" in nick!user@host), with Host
	// the rest of the user's mask. Also set from WHO (352) and CHGHOST.
	User string `json:"User,omitempty"`
	// Account is the source's services account name when known (from the
	// account-tag, extended-join, or an ACCOUNT event); empty = not logged in.
	Account string `json:"Account,omitempty"`
	// IsOper is set when this event tells us *we* became an IRC operator —
	// numeric 381 (RPL_YOUREOPER) or a self user-mode grant (MODE <ournick>
	// +o). It is never set for channel +o (ops) or for other users.
	IsOper bool `json:"IsOper,omitempty"`
	Raw    string
}

type EventHandler func(Event)

// ChannelDirectoryEntry is a single line of the server's LIST reply.
type ChannelDirectoryEntry struct {
	Name      string `json:"name"`
	UserCount int    `json:"userCount"`
	Topic     string `json:"topic"`
}

// ChannelDirectoryHandler is invoked once per completed LIST cycle, with
// the full set of entries accumulated between RPL_LISTSTART/first 322 and
// RPL_LISTEND (323). The renderer treats it as an atomic update.
type ChannelDirectoryHandler func([]ChannelDirectoryEntry)

type Client struct {
	cfg                Config
	girc               *girc.Client
	onEvent            EventHandler
	onChannelDirectory ChannelDirectoryHandler
	// Guards the Client's own mutable state below. The event handler itself
	// now runs serially on girc's exec loop, but this state is also touched
	// from Connect, the deferred-timer goroutines and tests, so keep the lock
	// rather than reason about which access happens on which goroutine.
	mu sync.Mutex
	// aborted: Abort dropped the connection; Connect must not QUIT on the
	// way out (see Abort).
	aborted atomic.Bool
	// registered: this connection has been welcomed (RPL_WELCOME). From then
	// on a nick refusal (433/436/437) answers a NICK the user sent, and the
	// engine never renames on its own (see nickCollide).
	registered atomic.Bool
	// keepalive pings a quiet connection and drops a dead one (keepalive.go).
	keepalive *keepalive
	// lifeCtx is the connection's lifetime context, set at the top of
	// Connect. Deferred work (the post-welcome LIST timers, the services
	// probe-timeout fallbacks) selects on its Done so a disconnect within
	// the timer window cancels the pending goroutine instead of firing
	// SendRaw on a torn-down girc client. nil before Connect.
	lifeCtx context.Context
	// Accumulator for the in-flight LIST reply. Reset on RPL_LISTEND.
	pendingDirectory   []ChannelDirectoryEntry
	autoListScheduled  bool
	listRetryScheduled bool
	// Services detection + auto-identify state. Lives on the engine
	// (not the renderer) so every client of the engine — desktop,
	// future mobile / web — gets identical NickServ behaviour.
	services *servicesState
	// Bouncer (ZNC) upstream tracking — decides whether a 001 is the real
	// network's welcome or ZNC's synthetic one. See bouncer.go.
	bouncer *bouncerState
	// sojuProto: the server's CAP LS offered soju.im/ caps — a bouncer that
	// speaks soju's protocol (soju, evrd). Those answer WHO from their own
	// member cache, so WHO goes out unpaced.
	sojuProto atomic.Bool
	// autoListDelay is initialAutoListDelay; a field so tests can shorten it.
	autoListDelay time.Duration
	// dispatch carries callback invocations (onEvent, onChannelDirectory,
	// services verdicts) off girc's exec loop to a single ordered drainer.
	// See dispatch.go.
	dispatch *dispatchQueue
	// sendq is the prioritised, paced outbound line queue every engine-
	// originated send goes through. See sendqueue.go.
	sendq *sendQueue
}

// ServicesHandler fires when the detected services package (Atheme /
// Anope / unknown) changes for this client. The IPC layer wires this
// up to forward verdicts to the renderer; tests plug in recorders.
type ServicesHandler func(ServicesFramework)

func New(cfg Config) (*Client, error) {
	if cfg.Hostname == "" {
		return nil, errors.New("irc: hostname is required")
	}
	if cfg.Port <= 0 || cfg.Port > 65535 {
		return nil, errors.New("irc: port must be 1..65535")
	}
	if cfg.Nick == "" {
		return nil, errors.New("irc: nick is required")
	}
	if cfg.User == "" {
		cfg.User = cfg.Nick
	}
	if cfg.RealName == "" {
		cfg.RealName = cfg.Nick
	}
	if cfg.ConnTimeout == 0 {
		cfg.ConnTimeout = 15 * time.Second
	}
	mech := newSASLMech(cfg.OAuthBearer, cfg.SASL)
	// A nil *saslMech must stay a nil interface (girc checks SASL != nil).
	var saslMechanism girc.SASLMech
	if mech != nil {
		saslMechanism = mech
	}

	gc := girc.New(girc.Config{
		Server:    cfg.Hostname,
		Port:      cfg.Port,
		Nick:      cfg.Nick,
		User:      cfg.User,
		Name:      cfg.RealName,
		SSL:       cfg.TLS,
		TLSConfig: tlsConfigFor(cfg),
		// Bouncer (ZNC) PASS line, e.g. "user/network:password". Empty for
		// direct connections. girc sends it as PASS before registration.
		ServerPass: cfg.ServerPass,
		// girc's own flood control sleeps in the *caller* of Send (the IPC
		// dispatch loop), stalling every command on the session; we pace
		// in our own queue's drainer instead. See sendqueue.go.
		AllowFlood: true,
		// girc's own ping loop is off (negative = disabled; 0 would be
		// clamped to 20s): the engine's keepalive does it, with retries and
		// any incoming data counting as an answer. See keepalive.go.
		PingDelay: -1,
		SASL:      saslMechanism,
		// IRCv3 capabilities we negotiate at connect:
		//   message-tags     — required to send/receive client tags like +typing
		//   server-time      — server-stamps messages with a UTC timestamp
		//   account-tag      — exposes authenticated account on each message
		//   away-notify      — server pushes AWAY events for channel members,
		//                       so the renderer's "away" indicator updates
		//                       in real time instead of only on the next
		//                       WHO/WHOIS the user triggers manually.
		//   userhost-in-names — NAMES (353) lists nicks as nick!user@host, so
		//                       the renderer learns each member's hostname.
		//   extended-join    — JOIN carries the joiner's account + (via the
		//                       source) host; also gives us our OWN host +
		//                       account on self-join.
		//   account-notify   — server pushes ACCOUNT events when a user logs
		//                       in / out, so the account field stays live.
		//   chghost          — server pushes CHGHOST when a user's host
		//                       changes (cloak grant, vhost), keeping the
		//                       host current.
		//   setname          — server pushes SETNAME when a user changes
		//                       their realname, keeping profiles current.
		// These identity signals back the "is this a Boson member?" presence
		// matching. Servers that don't advertise a cap silently ignore it.
		SupportedCaps: map[string][]string{
			"message-tags": nil,
			// echo-message: our own lines come back with their msgid (the
			// renderer gives it to the line it already shows, so it can be
			// replied to). girc marks them Echo.
			"echo-message":      nil,
			"server-time":       nil,
			"account-tag":       nil,
			"away-notify":       nil,
			"userhost-in-names": nil,
			"extended-join":     nil,
			"account-notify":    nil,
			"chghost":           nil,
			"setname":           nil,
			// batch + chathistory power message backlog/scrollback. We
			// request both the ratified `chathistory` and the older
			// `draft/chathistory` so servers on either name negotiate it;
			// `batch` frames the history reply. Servers that don't offer a
			// cap silently ignore it.
			"batch":             nil,
			"chathistory":       nil,
			"draft/chathistory": nil,
			// znc.in/playback: ZNC's pre-chathistory controlled buffer replay.
			// When negotiated, ZNC stops auto-dumping buffers on attach and the
			// client drives replay via `*playback PLAY`. Lets older ZNC (1.7.x)
			// deliver reliable backlog.
			"znc.in/playback": nil,
			// draft/read-marker: the server keeps how far the user has read
			// each conversation (MARKREAD) and tells every client of the
			// account, so unread state follows them across devices.
			"draft/read-marker": nil,
			// event-playback: chathistory replays JOIN/PART/QUIT/KICK/NICK/
			// TOPIC/MODE/TAGMSG as the real commands. Without it Ergo turns
			// them into PRIVMSGs from HistServ ("X joined the channel"),
			// which doubled the renderer's own join/quit rows. The reader
			// keeps replayed events out of girc's state (history_events.go).
			// `event-playback` in case the draft is ratified under that name.
			"draft/event-playback": nil,
			"event-playback":       nil,
			// draft/message-redaction: deleting messages (REDACT). Ergo
			// offers it only with history.retention.allow-individual-delete.
			"draft/message-redaction": nil,
			// draft/webpush: push notifications while no client is
			// connected. The renderer reads the ACK (with ISUPPORT VAPID=)
			// to offer push and sends WEBPUSH REGISTER itself (modules/push).
			"draft/webpush": nil,
		},
	})
	if cfg.BouncerNetworks {
		gc.Config.SupportedCaps[bouncerNetworksCap] = nil
	}

	c := &Client{
		cfg:           cfg,
		girc:          gc,
		services:      newServicesState(),
		bouncer:       newBouncerState(cfg.Bouncer, cfg.BouncerAutoConnect),
		autoListDelay: initialAutoListDelay,
		dispatch:      newDispatchQueue(),
	}
	if mech != nil {
		mech.send = func(chunk string) {
			gc.Send(&girc.Event{Command: girc.AUTHENTICATE, Params: []string{chunk}, Sensitive: true})
		}
		gc.Handlers.Add(girc.CAP, func(_ *girc.Client, e girc.Event) { mech.onCapLS(e) })
	}
	gc.Config.HandleNickCollide = c.nickCollide
	c.sendq = newSendQueue(c.pacing)
	c.sendq.unpaced = c.bouncerLocal
	c.installCTCPReplies()
	c.services.setNickservPassword(cfg.NickservPassword)
	c.services.seed(cfg.ServicesFramework)
	c.bouncer.send = c.sendRawLine
	c.bouncer.after = c.afterConnLifetime
	c.bouncer.selfNick = c.girc.GetNick
	c.bouncer.rearm = c.rearmUpstreamSession
	c.installKeepalive()
	return c, nil
}

// nickCollide is girc's answer to a refused nick (433 in use, 436
// collision, 437 held). While registering, the server needs some nick to
// go on: try nick_ (girc's default). Once registered, the refusal is the
// answer to a NICK the user sent, and the connection keeps the nick it
// has: renaming to <current>_ on our own would rename the user — and, on
// a bouncer or bridge, the connection every one of their devices shares.
func (c *Client) nickCollide(oldNick string) string {
	if c.registered.Load() {
		return ""
	}
	return oldNick + "_"
}

// OnServices installs the services-framework verdict callback. Fires
// once per detected-state transition (empty → atheme/anope/unknown).
// Must be called before Connect.
func (c *Client) OnServices(fn ServicesHandler) {
	// Verdicts can fire from the event handler (observe) or a probe-timeout
	// goroutine; either way route through the dispatch queue so the IPC send
	// never blocks girc's exec loop and stays ordered with the event stream.
	c.services.setOnChange(func(fw ServicesFramework) {
		c.dispatch.push(func() { fn(fw) })
	})
}

// OnBouncerUpstream installs the bouncer upstream-state callback. Fires on
// every deduped transition, only for connections that are (declared or
// detected as) a bouncer. Must be called before Connect.
func (c *Client) OnBouncerUpstream(fn BouncerUpstreamHandler) {
	// Transitions happen on the exec loop, on probe timer goroutines and on
	// the IPC command path; the dispatch queue keeps the IPC send off all of
	// them and orders it with the event stream: a report triggered by a 001
	// is delivered after that 001 event.
	c.bouncer.setOnChange(func(u BouncerUpstream) {
		c.dispatch.push(func() { fn(u) })
	})
}

// BouncerUpstream returns the current upstream state, or "" when unknown or
// when this connection isn't a bouncer.
func (c *Client) BouncerUpstream() BouncerUpstream {
	return c.bouncer.snapshot()
}

// BouncerConnect asks the bouncer to connect its upstream (`PRIVMSG
// <statusNick> :connect`). A no-op while the upstream is connected, because
// ZNC's `connect` bounces a live upstream.
func (c *Client) BouncerConnect() {
	c.bouncer.connect()
}

// BouncerDisconnect asks the bouncer to drop its upstream and suppresses
// auto-connect for the rest of this connection.
func (c *Client) BouncerDisconnect() {
	c.bouncer.disconnect()
}

// Services returns the current framework verdict — empty string before
// the post-welcome probe has classified.
func (c *Client) Services() ServicesFramework {
	return c.services.snapshot()
}

// NickservIdentify sends `PRIVMSG NickServ IDENTIFY <password>`. Used
// by the renderer's "Identify now" button when the user wants to
// re-run auto-identify without reconnecting.
func (c *Client) NickservIdentify(password string) {
	if password == "" {
		return
	}
	c.send(&girc.Event{Command: girc.PRIVMSG, Params: []string{"NickServ", "IDENTIFY " + password}}, classInteractive)
}

// tlsConfigFor returns a custom TLS config only when the caller asked to skip
// verification on a TLS connection (self-signed bouncer certs). Returning nil
// preserves girc's default verified-TLS behaviour, so direct connections are
// unchanged. ServerName is pinned so SNI is still sent correctly.
func tlsConfigFor(cfg Config) *tls.Config {
	if !cfg.TLS || !cfg.TLSInsecure {
		return nil
	}
	return &tls.Config{InsecureSkipVerify: true, ServerName: cfg.Hostname}
}

// OnEvent sets the callback invoked for messages we expose. Must be called
// before Connect.
//
// The handler is registered as a *foreground* girc handler (Handlers.Add),
// which girc runs to completion, one event at a time, on its exec loop — so
// it sees events in exactly the order they came off the wire. (Background
// AddBg handlers get a fresh goroutine per event, which scrambled JOIN /
// 353 / 366, chathistory playback, and let 323 flush the directory before
// the last 322 was collected.) Because it runs on the exec loop it must not
// block: it does only cheap bookkeeping inline and pushes the user-facing
// callback onto c.dispatch, whose single drainer preserves the order.
func (c *Client) OnEvent(fn EventHandler) {
	c.onEvent = fn
	c.girc.Handlers.Add(girc.ALL_EVENTS, func(_ *girc.Client, e girc.Event) {
		if e.Command == girc.CAP && isSojuCapLS(e) {
			c.sojuProto.Store(true)
		}
		// A history event (event-playback, inside a chathistory batch): the
		// reader renamed it so girc's state tracking let it be. Give it its
		// real command back and forward it, with none of the live handling
		// below (a replayed self-JOIN must not send WHO/MODE).
		if cmd, ok := historyEventCommand(e.Command); ok {
			e.Command = cmd
			if c.onEvent != nil {
				if evt := translate(e); evt.Kind != "" {
					c.dispatch.push(func() { c.onEvent(evt) })
				}
			}
			return
		}
		forwarded := false
		forward := func() {
			forwarded = true
			if c.onEvent == nil {
				return
			}
			evt := translate(e)
			if evt.Kind != "" {
				c.dispatch.push(func() { c.onEvent(evt) })
			}
		}
		// The answer to the bouncer's upstream self-probe, even a late one:
		// consumed, so the probe doesn't show up in the renderer's server
		// log. Matched before it counts as evidence below, since evidence
		// settles the state and the state change forgets the probe.
		if e.Command == girc.RPL_USERHOST && c.bouncer.onUserhostReply() {
			c.bouncer.onUpstreamEvidence()
			return
		}
		// Anything only the real network could have sent proves a bouncer's
		// upstream is connected (no-op for plain servers; see bouncer.go).
		if isUpstreamEvidence(e, c.girc.GetNick()) {
			c.bouncer.onUpstreamEvidence()
		}
		// Intercept directory-list lifecycle before forwarding the generic
		// event stream. The renderer doesn't need the per-line 322 frames —
		// just the final atomic update — so 322 is consumed here and never
		// forwarded (on Libera that's ~50k frames per LIST).
		switch e.Command {
		case girc.RPL_LIST:
			c.collectListEntry(e)
			return
		case girc.RPL_LISTEND:
			c.flushListEntries()
		case girc.RPL_WELCOME:
			c.registered.Store(true)
			// A bouncer's synthetic 001 (upstream down) must not trigger the
			// welcome work — ZNC would drop it all. The bouncer state re-arms
			// the latches when a real upstream 001 arrives.
			source := ""
			if e.Source != nil {
				source = e.Source.Name
			}
			// Forward the 001 first so the renderer sees it (and the IPC
			// layer's status=connected) before the bouncer-upstream report
			// it triggers — a reset on "connected" can't wipe that state.
			forward()
			if c.bouncer.onWelcome(source) {
				c.runWelcomeWork()
			}
		case girc.PRIVMSG, girc.NOTICE:
			// ZNC's status bot (`<StatusPrefix>status!status@znc.in`) is the
			// only wire signal that a bouncer's upstream went away.
			if e.Source != nil && isStatusSource(e.Source.Ident, e.Source.Host) {
				c.bouncer.onStatusMessage(e.Source.Name, e.Last())
			}
			// Feed service-sourced messages into the framework classifier.
			// A hit on "atheme" / "anope" anywhere in the body settles
			// the verdict. The verdict callback flows up to the IPC
			// layer which forwards a services-framework message to the
			// renderer.
			if e.Source != nil && len(e.Params) >= 2 {
				c.services.observe(e.Source.Name, e.Last())
			}
		case girc.ERR_UNKNOWNCOMMAND:
			// 421 — Ergo (and similarly-configured Solanum) rejects
			// LIST issued inside the first ~60s of a connection with:
			//   :server 421 nick LIST :You must be connected for at
			//                              least 60 seconds before
			//                              you can use this command
			// We catch that one specific shape and schedule a retry
			// after the cool-off window. Other 421s (genuinely
			// unsupported commands, typo'd /raw input) get logged but
			// no special handling — they're surfaced to the renderer
			// via the normal event stream and the 4xx error-banner
			// path picks them up.
			if c.is421ForListThrottle(e) {
				slog.Info("irc: LIST throttled by server; scheduling retry",
					"detail", e.Last())
				c.scheduleListRetry()
			}
		case girc.JOIN:
			// Our own JOIN echo? Send a plain /WHO on the channel so
			// 352 RPL_WHOREPLY lines flow back with H/G flags — that's
			// how we learn the away state of members who were already
			// away when we joined (away-notify only pushes state
			// changes from that moment on). Nick compare must be
			// RFC1459 case-insensitive since servers may normalise
			// casing differently from how we registered.
			//
			// Note: girc's own JOIN handler also auto-sends a WHO, but
			// uses WHOX format `%tacuhnr,1` (no flags field) and the
			// server replies as 354 — useless for away detection. So
			// we issue a plain WHO ourselves and accept the duplicate
			// round-trip. Background class: it can wait behind anything
			// the user types. Enqueueing never blocks, so it's fine on the
			// exec loop. girc's WHOX + MODE never reach the wire (the
			// conn's autoQueryFilter drops them), so the MODE that fills
			// in the channel's modes is queued here too — except through
			// a bouncer, where every line costs 2s of ZNC's flood allowance
			// and Channel settings fetches the modes itself when opened.
			if e.Source != nil &&
				girc.ToRFC1459(e.Source.Name) == girc.ToRFC1459(c.girc.GetNick()) &&
				len(e.Params) >= 1 {
				slog.Info("irc: sending plain WHO on self-join",
					"channel", e.Params[0], "nick", c.girc.GetNick())
				if !c.bouncer.isBouncer() {
					c.send(&girc.Event{Command: girc.MODE, Params: []string{e.Params[0]}}, classBackground)
				}
				c.send(&girc.Event{Command: girc.WHO, Params: []string{e.Params[0]}}, classBackground)
			} else if e.Source != nil {
				slog.Debug("irc: JOIN echo not self",
					"source", e.Source.Name, "self", c.girc.GetNick())
			}
		}
		if !forwarded {
			forward()
		}
	})
}

// OnChannelDirectory registers a callback fired when a LIST cycle finishes.
// Must be called before Connect for the auto-fetch (post-RPL_WELCOME) to
// deliver. Auto-fetch fires once per connection, ~2.5s after welcome to
// avoid racing the MOTD burst.
func (c *Client) OnChannelDirectory(fn ChannelDirectoryHandler) {
	c.onChannelDirectory = fn
}

func (c *Client) collectListEntry(e girc.Event) {
	// 322 mynick <channel> <#users> :<topic>
	if len(e.Params) < 3 {
		return
	}
	name := e.Params[1]
	users := 0
	fmt.Sscanf(e.Params[2], "%d", &users)
	c.mu.Lock()
	c.pendingDirectory = append(c.pendingDirectory, ChannelDirectoryEntry{
		Name:      name,
		UserCount: users,
		Topic:     e.Last(),
	})
	c.mu.Unlock()
}

func (c *Client) flushListEntries() {
	// Swap the accumulator out under the lock, then hand the callback to the
	// dispatch queue — it ends in a potentially-blocking IPC send, so it
	// mustn't run on girc's exec loop. Queuing also keeps the directory
	// update ordered relative to the surrounding event stream.
	c.mu.Lock()
	entries := c.pendingDirectory
	c.pendingDirectory = nil
	c.mu.Unlock()
	if fn := c.onChannelDirectory; fn != nil {
		c.dispatch.push(func() { fn(entries) })
	}
}

// initialAutoListDelay is short on the gamble most daemons accept
// LIST immediately. Ergo (and similarly-configured Solanum) rejects
// LIST issued inside the first ~60s with a 421 ERR_UNKNOWNCOMMAND
// carrying the message "You must be connected for at least 60 seconds
// before you can use this command" — we catch that specific reply and
// schedule a one-time retry after the cool-off window, see
// handleListThrottleRejection().
const initialAutoListDelay = 2500 * time.Millisecond

// listRetryDelay is the post-throttle retry. Slightly longer than
// the 60s the message advertises so we don't immediately race a
// fresh rate-limit window.
const listRetryDelay = 65 * time.Second

// afterConnLifetime runs fn after d, unless the connection ends first — in
// which case the goroutine exits without running fn. This keeps deferred
// SendRaw calls from firing on a torn-down girc client and from leaking a
// goroutine for the full delay after a disconnect.
func (c *Client) afterConnLifetime(d time.Duration, fn func()) {
	c.mu.Lock()
	ctx := c.lifeCtx
	c.mu.Unlock()
	go func() {
		t := time.NewTimer(d)
		defer t.Stop()
		var done <-chan struct{}
		if ctx != nil {
			done = ctx.Done()
		}
		select {
		case <-t.C:
			fn()
		case <-done:
		}
	}()
}

// runWelcomeWork is what an (upstream) RPL_WELCOME kicks off: the delayed
// auto-LIST, NickServ IDENTIFY (if configured) and the services VERSION
// probes. All are latched; on a bouncer the latches are re-armed per
// upstream session (rearmUpstreamSession). Safe on the exec loop: the sends
// only enqueue (sendqueue.go) and the fallbacks run on their own timer
// goroutines.
func (c *Client) runWelcomeWork() {
	c.scheduleAutoList()
	c.services.onWelcome(
		func(target, body string) {
			// IDENTIFY is what the user configured and is waiting on (it
			// gates +R channels and cloaks); the VERSION/HELP probes are
			// background classification.
			class := classBackground
			if strings.HasPrefix(strings.ToUpper(body), "IDENTIFY ") {
				class = classInteractive
			}
			c.send(&girc.Event{Command: girc.PRIVMSG, Params: []string{target, body}}, class)
		},
		// Tie the probe-timeout fallbacks to the connection lifetime so they
		// don't fire (and send on a dead client) after a disconnect within
		// the window.
		c.afterConnLifetime,
	)
}

// rearmUpstreamSession resets the per-session welcome latches when a
// bouncer's upstream goes away or a new upstream session starts, so the next
// upstream 001 identifies, lists and (if still unclassified) probes again.
func (c *Client) rearmUpstreamSession() {
	c.mu.Lock()
	c.autoListScheduled = false
	c.listRetryScheduled = false
	c.mu.Unlock()
	c.services.rearmForUpstream()
}

func (c *Client) scheduleAutoList() {
	c.mu.Lock()
	if c.autoListScheduled {
		c.mu.Unlock()
		return
	}
	c.autoListScheduled = true
	delay := c.autoListDelay
	c.mu.Unlock()
	c.afterConnLifetime(delay, func() {
		c.send(&girc.Event{Command: girc.LIST}, classBackground)
	})
}

// is421ForListThrottle picks the specific 421 reply that means
// "LIST rejected due to connection-age rate limit" out of the
// generic ERR_UNKNOWNCOMMAND bucket. We match BOTH params (the
// rejected command name) AND message text so a real "LIST is not
// supported" reply on some obscure daemon doesn't trigger an
// infinite retry loop. Daemons that throttle without naming "60
// seconds" specifically fall through to no-retry; the manual
// Refresh button in the renderer still works.
func (c *Client) is421ForListThrottle(e girc.Event) bool {
	// 421 layout: :server 421 mynick <rejected-cmd> :<reason>
	if len(e.Params) < 2 {
		return false
	}
	if !strings.EqualFold(e.Params[1], "LIST") {
		return false
	}
	msg := strings.ToLower(e.Last())
	return strings.Contains(msg, "seconds") && strings.Contains(msg, "connected")
}

// scheduleListRetry fires a second LIST after `listRetryDelay`. Called
// from the event handler when we observe a 421 reply that names LIST
// as the throttled command. Guarded by `listRetryScheduled` so a
// flapping server can't snowball into a queue of pending retries.
func (c *Client) scheduleListRetry() {
	c.mu.Lock()
	if c.listRetryScheduled {
		c.mu.Unlock()
		return
	}
	c.listRetryScheduled = true
	c.mu.Unlock()
	c.afterConnLifetime(listRetryDelay, func() {
		c.send(&girc.Event{Command: girc.LIST}, classBackground)
	})
}

// quitGrace is how long Connect waits, after its context is cancelled, for
// the QUIT to go out and the server to close the link before closing the
// socket itself. Well inside ipc's disconnectWait, so a disconnect's
// confirmation always means the connection is really gone.
const quitGrace = 2 * time.Second

// Connect blocks until the context is cancelled or the underlying
// connection ends. Returns nil on context cancellation (graceful shutdown)
// and non-nil on transport errors.
func (c *Client) Connect(ctx context.Context) error {
	// Record the connection lifetime so deferred timers (auto-LIST, services
	// probe fallbacks) can cancel when this context ends.
	c.mu.Lock()
	c.lifeCtx = ctx
	c.mu.Unlock()
	c.registered.Store(false)

	// Dial + TLS ourselves and hand girc a ready conn via MockConnect, with a
	// blank-line filter spliced in above TLS (see conn.go). girc still runs the
	// full registration flow over it; this just makes the read path tolerant of
	// unparseable lines instead of dropping the whole connection on one.
	conn, err := dial(ctx, c.cfg)
	if err != nil {
		return err
	}
	// Keepalive for this connection: incoming bytes prove it alive; the
	// loop ends with Connect.
	c.keepalive.reset()
	conn.onRead = c.keepalive.touch
	kaCtx, stopKeepalive := context.WithCancel(ctx)
	defer stopKeepalive()
	go c.keepalive.run(kaCtx)

	// Start the ordered callback drainer for this connection. Deferred stop
	// runs after girc has fully exited (MockConnect returned), so by then
	// nothing more is enqueued from the exec loop: on a transport error the
	// drainer flushes the tail (ERROR / 4xx reasons) before Connect returns
	// and the IPC layer emits "disconnected"; on ctx cancellation it drops
	// the tail. Either way the goroutine is gone when Connect returns.
	stopDispatch := c.startDispatch(ctx)
	defer stopDispatch()

	// Start the outbound line queue's drainer: a fresh queue per connection
	// (anything left from a previous one was dropped when it ended). Its
	// deferred stop runs before stopDispatch and drops unsent lines — the
	// connection they were meant for is gone.
	stopSend := c.startSendQueue(ctx)
	defer stopSend()

	errCh := make(chan error, 1)
	go func() { errCh <- c.girc.MockConnect(conn) }()

	select {
	case <-ctx.Done():
		if c.aborted.Load() {
			c.girc.Close()
			<-errCh
			return nil
		}
		// girc closes the link once its send loop has written the QUIT, but
		// a stalled peer (full TCP window, half-dead link) can hold that
		// write for its 30s timeout. Send it off this goroutine and give it
		// quitGrace; then close the socket ourselves. A bouncer treats
		// either as a detach.
		go c.girc.Quit("shutting down")
		select {
		case <-errCh:
		case <-time.After(quitGrace):
			c.girc.Close()
			<-errCh
		}
		return nil
	case err := <-errCh:
		return err
	}
}

// Join joins a channel. Lines sent while not connected are dropped.
func (c *Client) Join(channel string) {
	c.send(&girc.Event{Command: girc.JOIN, Params: []string{channel}}, classInteractive)
}

// Part leaves a channel.
func (c *Client) Part(channel string) {
	c.send(&girc.Event{Command: girc.PART, Params: []string{channel}}, classInteractive)
}

// Privmsg sends a message to a channel or user. Never blocks: the line is
// queued and paced by the send queue (sendqueue.go); lines to one target keep
// their order.
func (c *Client) Privmsg(target, message string) {
	c.send(&girc.Event{Command: girc.PRIVMSG, Params: []string{target, message}}, classInteractive)
}

// KindAck is the event for a delivery check's answer: Message is the ack
// number given to PrivmsgAck. It confirms that message and every earlier one.
const KindAck = "ACK"

const ackTokenPrefix = "boson-ack-"

// PrivmsgAck sends a message the renderer wants confirmed: a PING follows
// it in the queue, and the server's PONG (a KindAck event carrying ack)
// proves the message reached it — lines are handled in order. A message
// written to a connection that has silently died (a phone that switched
// networks) gets no ACK, so the renderer can send it again after the
// reconnect. Successive acks coalesce: while one's PING is still queued, a
// newer message replaces it, so a paste costs one PING. ack numbers must
// increase within a connection.
func (c *Client) PrivmsgAck(target, message string, ack uint64) {
	c.PrivmsgTagged(target, message, nil, ack)
}

// PrivmsgTagged is PrivmsgAck with IRCv3 client tags on the line (e.g.
// `+draft/reply=<msgid>` for a reply). Tags are sent verbatim; a server
// without `message-tags` drops them, so callers check the cap first. Only
// client-only tags (a `+` prefix) are kept: the rest are the server's.
func (c *Client) PrivmsgTagged(target, message string, tags map[string]string, ack uint64) {
	ev := &girc.Event{Command: girc.PRIVMSG, Params: []string{target, message}}
	for k, v := range tags {
		if !strings.HasPrefix(k, "+") || len(k) < 2 {
			continue
		}
		if ev.Tags == nil {
			ev.Tags = girc.Tags{}
		}
		ev.Tags[k] = v
	}
	c.send(ev, classInteractive)
	if ack > 0 {
		c.sendq.enqueueAck(&girc.Event{Command: girc.PING, Params: []string{fmt.Sprintf("%s%d", ackTokenPrefix, ack)}})
	}
}

// Abort drops the connection without a QUIT, as if the process had died: a
// bouncer sees the client vanish and keeps the upstream (and buffers). Used
// to simulate an engine crash in e2e builds; nothing else should need it.
func (c *Client) Abort() {
	c.aborted.Store(true)
	c.girc.Close()
}

// Probe checks the connection is alive now rather than at the next
// keepalive: for when the app comes back from being suspended (a phone app in
// the background) or the network changed, and its sockets may have died
// meanwhile. It PINGs at once and waits up to wait for anything from the
// server, retrying like the keepalive (keepaliveRetries more PINGs) before
// dropping the connection (without a QUIT — nothing would receive it), which
// then reports disconnected. Reports whether it answered.
func (c *Client) Probe(wait time.Duration) bool {
	if !c.girc.IsConnected() {
		return false
	}
	return <-c.keepalive.check(wait)
}

// Quit ends the IRC session with the given reason.
func (c *Client) Quit(reason string) {
	c.girc.Quit(reason)
}

// Names requests a NAMES refresh for a channel. Server replies with one or
// more RPL_NAMREPLY (353) followed by RPL_ENDOFNAMES (366) — the renderer's
// ChatService re-syncs the member list from those.
func (c *Client) Names(channel string) {
	c.send(&girc.Event{Command: girc.NAMES, Params: []string{channel}}, classBackground)
}

// List asks the server for its full channel directory. The reply is one
// RPL_LIST (322) per channel, terminated by RPL_LISTEND (323). Each 322
// carries the channel name, member count, and topic.
//
// Heavy on big networks (Libera has ~50k channels), so callers should
// throttle requests — the renderer's ChatService caches results and only
// re-issues on user demand. Some servers also rate-limit LIST or require
// a pattern; we issue a bare LIST which is the universal form. Background
// class: a directory refresh can wait behind chat lines.
func (c *Client) List() {
	c.send(&girc.Event{Command: girc.LIST}, classBackground)
}

// Away sets the user's IRC away status. Empty message clears it (the
// IRC `/BACK` semantics). Server replies with RPL_NOWAWAY (306) or
// RPL_UNAWAY (305) which we translate in the event loop.
func (c *Client) Away(message string) {
	if message == "" {
		c.send(&girc.Event{Command: girc.AWAY}, classInteractive)
	} else {
		c.send(&girc.Event{Command: girc.AWAY, Params: []string{message}}, classInteractive)
	}
}

// Nick changes the client's IRC nickname. The server replies with a
// NICK event (broadcast to every channel the user is in) on success or
// a 4xx numeric (433 ERR_NICKNAMEINUSE, 432 ERR_ERRONEUSNICKNAME,
// 437 ERR_UNAVAILRESOURCE) on failure. The translate() layer surfaces
// both shapes to the renderer through the normal event stream — no
// special-case ACK is needed here. We don't validate the nick locally;
// IRC daemons have nick-rules that vary (length, allowed chars,
// reserved prefixes) and the server's error is more authoritative than
// anything we could enforce client-side.
func (c *Client) Nick(nick string) {
	if nick == "" {
		return
	}
	c.send(&girc.Event{Command: girc.NICK, Params: []string{nick}}, classInteractive)
}

// SendRaw forwards a raw IRC protocol line to the server unchanged
// (no CR/LF appended — girc handles that). Used for read-only
// commands the renderer surfaces in the Advanced settings panel
// (MOTD, VERSION, LUSERS, WHOIS, WHO, WHOWAS, ADMIN, TIME, LINKS,
// MODE …) where a dedicated typed method would be overkill. Replies
// flow through the normal event stream — the caller correlates by
// numeric kind.
//
// Empty lines are dropped; the daemon would treat them as parser
// errors and we'd rather no-op than push a malformed frame.
func (c *Client) SendRaw(line string) {
	line = strings.TrimSpace(line)
	if line == "" {
		return
	}
	c.sendRawLine(line, classInteractive)
}

// Tagmsg sends an IRCv3 TAGMSG to `target`, carrying only message tags (no
// body). Used today for typing indicators (`+typing=active|done|paused`);
// future client tags (read receipts, reactions) ride the same wire. Servers
// that don't support `message-tags` drop the tags; servers that don't know
// TAGMSG silently ignore the frame.
//
// A typing-only TAGMSG is droppable: queued per target with only the newest
// state kept, superseded by a message to the same target, and dropped when
// the send budget is low — typing must never delay a real line. Any other
// tag set is treated as interactive.
func (c *Client) Tagmsg(target string, tags map[string]string) {
	if len(tags) == 0 {
		return
	}
	ev := &girc.Event{
		Command: "TAGMSG",
		Params:  []string{target},
		Tags:    girc.Tags(tags),
	}
	if isTypingOnly(tags) {
		c.sendq.enqueue(ev, classDroppable, typingKey(target))
		return
	}
	c.send(ev, classInteractive)
}

func (c *Client) String() string {
	return fmt.Sprintf("%s@%s:%d (tls=%t)", c.cfg.Nick, c.cfg.Hostname, c.cfg.Port, c.cfg.TLS)
}

// normalizeAccount maps the IRC "no account" sentinels ("*", "0", empty) to
// an empty string so callers can treat "" uniformly as "not identified".
func normalizeAccount(s string) string {
	if s == "" || s == "*" || s == "0" {
		return ""
	}
	return s
}

// isChannelName reports whether a MODE target is a channel rather than a
// nick. Channels start with one of the standard prefixes; anything else is
// a user (and a user-mode change is only ever about ourselves).
func isChannelName(s string) bool {
	if s == "" {
		return false
	}
	switch s[0] {
	case '#', '&', '+', '!':
		return true
	}
	return false
}

// grantsOper reports whether a mode string adds the +o flag. It walks the
// string tracking the current +/- sign so "-o+i" (removing o) is not a
// grant but "+i-v+o" is. Only the IRC-operator flag 'o' on a user matters
// here; callers gate on the target being a nick.
func grantsOper(modes string) bool {
	adding := true
	for _, c := range modes {
		switch c {
		case '+':
			adding = true
		case '-':
			adding = false
		case 'o':
			if adding {
				return true
			}
		}
	}
	return false
}

// translate converts a girc.Event into our wire-level Event.
func translate(e girc.Event) Event {
	out := Event{Kind: e.Command, Raw: e.String()}
	if e.Source != nil {
		out.From = e.Source.Name
		out.User = e.Source.Ident
		out.Host = e.Source.Host
	}
	// Forward any IRCv3 tags girc parsed off the wire. We keep client tags
	// (prefix `+`) and server-time / account so the renderer can act on
	// them; raw map[string]string is the right shape for JSON.
	if len(e.Tags) > 0 {
		out.Tags = make(map[string]string, len(e.Tags))
		for k, v := range e.Tags {
			out.Tags[k] = v
		}
	}
	// account-tag carries the sender's services account on each message.
	// Specific cases (JOIN extended-join, ACCOUNT) may override below.
	out.Account = normalizeAccount(e.Tags["account"])
	switch e.Command {
	case girc.RPL_LIST:
		// 322 is accumulated by the handler and shipped as one atomic
		// channel-directory update on 323; the per-line frames are never
		// forwarded. Dropped here too so the numeric catch-all below can't
		// leak them should a caller reach translate() directly.
		return Event{}
	case girc.PRIVMSG, girc.NOTICE:
		if len(e.Params) >= 1 {
			out.Target = e.Params[0]
		}
		out.Message = e.Last()
	case girc.JOIN, girc.PART:
		if len(e.Params) >= 1 {
			out.Target = e.Params[0]
		}
		// extended-join: JOIN <channel> <account> :<realname>. Param[1] is
		// the joiner's account ("*" when not identified). Authoritative over
		// the tag for the join moment (also gives us our OWN account on
		// self-join). Plain JOIN has only the channel param, so this no-ops.
		if e.Command == girc.JOIN && len(e.Params) >= 2 {
			out.Account = normalizeAccount(e.Params[1])
			if len(e.Params) >= 3 {
				out.Message = e.Params[2] // realname
			}
		}
	case girc.QUIT:
		out.Message = e.Last()
	case girc.ERROR:
		// The server's last word before it closes the link: why (a ban, a
		// bad password, a web gateway's "Gateway refused (port): …"). The
		// dispatch queue delivers it before the disconnect is reported.
		out.Message = e.Last()
	case girc.NICK:
		// :oldnick NICK newnick — From is the old nick (Source), Message is the new nick.
		if len(e.Params) >= 1 {
			out.Message = e.Params[0]
		}
	case girc.KICK:
		// :kicker KICK #chan kicked :reason
		if len(e.Params) >= 2 {
			out.Target = e.Params[0]
			out.Args = []string{e.Params[1]}
		}
		out.Message = e.Last()
	case girc.MODE:
		// :setter MODE #chan +oo-v alice bob carol  (or +i with no args)
		// Channel is param 0; the rest are the mode string + its arguments.
		if len(e.Params) >= 2 {
			out.Target = e.Params[0]
			out.Args = append([]string(nil), e.Params[1:]...)
			// A *user* mode change (target is a nick, not a channel) that
			// adds +o means we just became an IRC operator — the server only
			// sends a user's mode changes to that user themselves. Channel
			// +o (op) targets a channel and must NOT count. The renderer
			// double-checks Target == our nick before trusting it.
			if !isChannelName(out.Target) && grantsOper(e.Params[1]) {
				out.IsOper = true
			}
		}
	case girc.RPL_YOUREOPER:
		// 381 :You are now an IRC operator. Authoritative self-oper signal.
		out.IsOper = true
		out.Message = e.Last()
	case girc.RPL_WHOREPLY:
		// 352 mynick #channel ident host server nick H|G[@%+...] :hopcount realname
		// Used here to retroactively detect users who were already away
		// when we joined the channel (the away-notify CAP only pushes
		// state CHANGES, not the current state at join). Status field is
		// 'H' here / 'G' gone (away), followed by optional sigils.
		if len(e.Params) >= 7 {
			out.Target = e.Params[1] // channel
			out.User = e.Params[2]   // ident
			out.Host = e.Params[3]   // host — for presence matching
			out.From = e.Params[5]   // nick
			// Status flags, then the server the user is on. Message is
			// the trailing "<hopcount> <realname>".
			out.Args = []string{e.Params[6], e.Params[4]}
			slog.Debug("irc: forwarding RPL_WHOREPLY",
				"channel", out.Target, "nick", out.From, "flags", e.Params[6])
		} else {
			slog.Warn("irc: 352 too short", "params", e.Params)
		}
		out.Message = e.Last()
	case "ACCOUNT":
		// account-notify: :nick ACCOUNT <account>  ("*" = logged out). Lets
		// the renderer keep a member's account live without a re-WHO.
		if len(e.Params) >= 1 {
			out.Account = normalizeAccount(e.Params[0])
		}
	case "CHGHOST":
		// :nick!user@host CHGHOST <newuser> <newhost> — push the new host so
		// presence matching tracks cloak/vhost changes.
		if len(e.Params) >= 2 {
			out.User = e.Params[0]
			out.Host = e.Params[1]
			out.Args = append([]string(nil), e.Params...)
		}
	case "SETNAME":
		// setname: :nick!user@host SETNAME :<new realname>
		out.Message = e.Last()
	case "BATCH":
		// BATCH +<ref> <type> [params...]  /  BATCH -<ref>
		// Frames grouped messages (chathistory replies, etc.). Forward the
		// params so the renderer can correlate a chathistory batch to its
		// target; individual messages inside carry the `batch` tag (already
		// forwarded via Tags). The engine doesn't interpret the framing.
		out.Args = append([]string(nil), e.Params...)
	case "BOUNCER":
		// soju.im/bouncer-networks: BOUNCER NETWORK <netid> <attributes>
		// (the LISTNETWORKS reply, and notifications) and the other
		// subcommands' answers. Forwarded whole; the renderer decodes the
		// attributes.
		out.Args = append([]string(nil), e.Params...)
	case "MARKREAD":
		// draft/read-marker: MARKREAD <target> timestamp=<ts|*> — the
		// account's read position for a conversation (on join, in reply to
		// a query, or when another client read it).
		if len(e.Params) >= 1 {
			out.Target = e.Params[0]
		}
		if len(e.Params) >= 2 {
			out.Message = e.Params[1]
		}
	case "WEBPUSH":
		// draft/webpush: WEBPUSH REGISTER <endpoint> [keys] /
		// WEBPUSH UNREGISTER <endpoint>, the server's answer to ours.
		out.Args = append([]string(nil), e.Params...)
	case "CHATHISTORY":
		// CHATHISTORY TARGETS <target> <timestamp>, inside a
		// chathistory-targets batch: the conversations with recent
		// activity, which the renderer then fetches backlog for.
		out.Args = append([]string(nil), e.Params...)
	case girc.RPL_WHOSPCRPL:
		// 354 — WHOX reply. girc's auto-WHO uses WHOX format; the field
		// order depends on the querytype. We don't request any flags
		// field in our own WHO (we send plain 352-returning WHO), but
		// some servers may answer WHOX even to plain queries. The
		// renderer ignores 354 unless we ever start using it ourselves.
		slog.Debug("irc: RPL_WHOSPCRPL", "params", e.Params)
	case girc.RPL_ENDOFWHO:
		// 315 mynick <name> :End of /WHO list
		// Renderer doesn't need to act on this beyond noting completion;
		// included so the server log has the marker. Args[0] = channel.
		if len(e.Params) >= 2 {
			out.Target = e.Params[1]
		}
		out.Message = e.Last()
	case girc.AWAY:
		// :nick AWAY [:message]
		// IRCv3 away-notify push. Trailing param present ⇒ user is now
		// away with that message; trailing param missing ⇒ user came back.
		// From carries the nick (set above from Source).
		if len(e.Params) >= 1 || e.Last() != "" {
			out.Message = e.Last()
		}
	case girc.RPL_AWAY:
		// 301 mynick targetnick :away-message
		// Server-side reply when someone messages a user who is away.
		// Carries the target's nick in Args[0] and the message in trailing.
		if len(e.Params) >= 2 {
			out.Args = []string{e.Params[1]}
		}
		out.Message = e.Last()
	case girc.RPL_NOWAWAY:
		// 306 mynick :You have been marked as being away
		// Self-confirmation: our own /AWAY request landed.
		out.Message = e.Last()
	case girc.RPL_UNAWAY:
		// 305 mynick :You are no longer marked as being away
		// Self-confirmation: our own /AWAY (empty arg) landed.
		out.Message = e.Last()
	case girc.TOPIC:
		// :setter TOPIC #chan :new topic
		// Live topic change — broadcast to all channel members. Target
		// is the channel, Message is the new topic, From is the nick
		// that issued the change.
		if len(e.Params) >= 1 {
			out.Target = e.Params[0]
		}
		out.Message = e.Last()
	case girc.RPL_TOPIC:
		// 332 mynick #chan :existing topic
		// Sent on JOIN to deliver the current topic.
		if len(e.Params) >= 2 {
			out.Target = e.Params[1]
		}
		out.Message = e.Last()
	case girc.RPL_NOTOPIC:
		// 331 mynick #chan :No topic is set
		// Counterpart to 332 when the channel has no topic. Renderer
		// treats this as an empty-string topic.
		if len(e.Params) >= 2 {
			out.Target = e.Params[1]
		}
		out.Message = ""
	case girc.RPL_TOPICWHOTIME:
		// 333 mynick #chan setter-nick set-at-unix
		// Optional metadata — who last set the topic and when.
		if len(e.Params) >= 4 {
			out.Target = e.Params[1]
			out.Args = []string{e.Params[2], e.Params[3]}
		}
	case girc.RPL_NAMREPLY:
		// 353 mynick = #channel :@op +voice nick3 nick4
		// Channel is the third param; the trailing parameter is the
		// space-separated names (with prefix sigils for op/voice/etc.).
		if len(e.Params) >= 3 {
			out.Target = e.Params[2]
		}
		out.Message = e.Last()
	case girc.RPL_ENDOFNAMES:
		// 366 mynick #channel :End of /NAMES list.
		if len(e.Params) >= 2 {
			out.Target = e.Params[1]
		}
	case girc.RPL_WELCOME, girc.RPL_MOTD, girc.RPL_ENDOFMOTD:
		out.Message = e.Last()
		// 001 mynick :Welcome… — the nick the server actually registered
		// us under (a collision gets the client a suffixed one). The
		// renderer adopts it as its own nick from Target.
		if e.Command == girc.RPL_WELCOME && len(e.Params) >= 2 {
			out.Target = e.Params[0]
		}
	case girc.RPL_MYINFO:
		// 004 mynick <servername> <version> <usermodes> <chanmodes>
		// Send the server's hostname + version as Args so the renderer can
		// show "Solanum 1.0-dev" next to the connection status. Target is
		// our nick (the renderer's backstop for the 001 sync).
		if len(e.Params) >= 1 {
			out.Target = e.Params[0]
		}
		if len(e.Params) >= 3 {
			out.Args = []string{e.Params[1], e.Params[2]}
		}
	case girc.RPL_ISUPPORT:
		// 005 mynick <TOKEN=value>... :are supported by this server
		// Forward the tokens verbatim; the renderer cherry-picks NETWORK= for
		// the badge and ignores the rest.
		if len(e.Params) > 2 {
			out.Args = append([]string(nil), e.Params[1:len(e.Params)-1]...)
		}
		out.Message = e.Last()
	case "TAGMSG":
		// TAGMSG carries no body — only tags. Target (channel or nick) is
		// param 0. Used for typing indicators today.
		if len(e.Params) >= 1 {
			out.Target = e.Params[0]
		}
	case girc.CAP:
		// CAP <target> <subcommand> [...args...] [:trailing-list]
		// Forward subcommand + the trailing capability list so the renderer
		// can surface which IRCv3 caps the server actually ACKed for this
		// session. Useful to confirm `message-tags` (required for +typing)
		// is live on an unfamiliar server.
		if len(e.Params) >= 2 {
			out.Args = append([]string(nil), e.Params[1:]...)
		}
		out.Message = e.Last()
	case "REDACT":
		// IRCv3 draft/message-redaction: REDACT <target> <msgid> [:reason].
		// Target is the channel (or, in a DM, whoever it was sent to); the
		// msgid goes in Args, the optional reason in Message.
		if len(e.Params) >= 2 {
			out.Target = e.Params[0]
			out.Args = []string{e.Params[1]}
		}
		if len(e.Params) >= 3 {
			out.Message = e.Params[2]
		}
	case "FAIL":
		// IRCv3 standard replies: FAIL <command> <code> [context…] :text —
		// e.g. Ergo's FAIL * ACCOUNT_REQUIRED when a network allows no
		// guests (accounts.require-sasl), which the renderer turns into a
		// sign-in prompt.
		if len(e.Params) >= 1 {
			out.Args = append([]string(nil), e.Params[:len(e.Params)-1]...)
		}
		out.Message = e.Last()
	case girc.PONG:
		// The answer to a delivery check (PrivmsgAck): everything sent
		// before it reached the server. Other PONGs (keepalive, Probe) are
		// the engine's business.
		if n, ok := strings.CutPrefix(e.Last(), ackTokenPrefix); ok {
			return Event{Kind: KindAck, Message: n}
		}
		return Event{}
	default:
		// Forward every 3-digit numeric reply — the explicit cases
		// above handle the ones that need parsing (welcome, ISUPPORT,
		// NAMES, TOPIC, MOTD, WHO, AWAY); everything else (the bulk
		// of RPL_*/ERR_* — LUSERS 251-255, VERSION 351, ADMIN 256-259,
		// TIME 391, LINKS 364/365, WHOIS 311-319, WHOWAS 314/369,
		// INFO 371/374, plus all 4xx/5xx error numerics) flows
		// through with just Message populated. The renderer treats
		// them all uniformly: surface in the ~server log and capture
		// inline in the Advanced panel.
		//
		// Without this, slash commands like /lusers, /version, /admin,
		// /time, /links, /whois, /whowas just silently swallow their
		// reply — the engine drops it, the renderer shows nothing.
		if len(e.Command) == 3 && e.Command[0] >= '0' && e.Command[0] <= '9' {
			out.Message = e.Last()
			// Carry remaining params too — some replies pack data
			// across multiple positional params (e.g. RPL_WHOISUSER
			// is `<mynick> <nick> <user> <host> * :realname`). The
			// renderer can stringify Args when Message alone isn't
			// enough.
			if len(e.Params) > 1 {
				out.Args = append([]string(nil), e.Params[1:]...)
			}
			return out
		}
		return Event{}
	}
	return out
}

// isUpstreamEvidence reports a line that only the real network could have
// sent through a bouncer right now, which proves the upstream is connected.
// It is the main way the engine learns that: ZNC's *status text is
// translatable and partly hosting-specific, and the USERHOST probe can sit
// behind ZNC's flood queue for many seconds while a join burst drains.
//
// Counts:
//   - a numeric reply from the network's server (source isn't ZNC):
//     NAMES, TOPIC, WHO, MODE, USERHOST, … ZNC answers for itself as
//     irc.znc.in. 001 is left to onWelcome, which also re-arms the
//     per-session welcome work.
//   - anything from another user (nick!user@host, not on znc.in): their
//     messages, joins, parts, quits, mode/topic/nick changes, away, …
//   - our own JOIN: the network echoes it; ZNC never makes one up.
//
// Doesn't count:
//   - buffer playback (ZNC wraps it in a batch; we always ask for batch);
//   - ZNC itself (irc.znc.in) and its modules (*status!status@znc.in, …);
//   - another client of the same ZNC network talking to a module: ZNC
//     relays `:<nick>!<user>@irc.znc.in PRIVMSG *status :…` even offline,
//     and anything addressed to a `*module`;
//   - our own messages, nick changes, parts, quits and away: with
//     echo-message ZNC echoes those itself, connected or not;
//   - server-sourced non-numerics (NOTICE, MODE): kept out to stay safe.
func isUpstreamEvidence(e girc.Event, self string) bool {
	if _, batched := e.Tags.Get("batch"); batched {
		return false
	}
	if e.Source == nil || e.Source.Name == "" {
		return false
	}
	if isZncHost(e.Source.Name) || isZncHost(e.Source.Host) {
		return false
	}
	if len(e.Params) > 0 && strings.HasPrefix(e.Params[0], "*") {
		return false
	}
	numeric := len(e.Command) == 3 && e.Command[0] >= '0' && e.Command[0] <= '9'
	if e.Source.Ident == "" && e.Source.Host == "" {
		// A server. Only its numeric replies count.
		return numeric && e.Command != girc.RPL_WELCOME
	}
	if girc.ToRFC1459(e.Source.Name) == girc.ToRFC1459(self) {
		return e.Command == girc.JOIN
	}
	return true
}

// isZncHost: irc.znc.in (ZNC's own replies) or znc.in (its modules).
func isZncHost(h string) bool {
	return strings.EqualFold(h, zncServerName) || strings.EqualFold(h, zncStatusHost)
}

// bouncerNetworksCap is soju's bouncer-networks extension:
// https://codeberg.org/emersion/soju/src/branch/master/doc/ext/bouncer-networks.md
const bouncerNetworksCap = "soju.im/bouncer-networks"

// isSojuCapLS reports a `CAP * LS` line offering a soju.im/ capability: a
// bouncer speaking soju's protocol (soju itself, or one like evrd).
func isSojuCapLS(e girc.Event) bool {
	return len(e.Params) >= 2 && e.Params[1] == "LS" && strings.Contains(e.Last(), "soju.im/")
}
