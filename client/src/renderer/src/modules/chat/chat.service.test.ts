import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AUTO_LIST_GRACE_MS, CHANNEL_LIST_TIMEOUT_MS, ChatService, parseCtcp } from './chat.service';
import type { NotifyEvent } from '../ui/notifier';
import { SERVICE_CHANNEL } from './services';
import type { EventListener, IrcEvent, ServerSession } from '../engine';
import { MemoryChatHistoryStore } from '../history';

// FakeServerSession mirrors the ServerSession surface ChatService consumes.
// Tests drive incoming events via emit() and inspect outgoing commands via
// the *Calls fields.
interface FakeServerSession extends Pick<ServerSession, 'join' | 'part' | 'privmsg' | 'names' | 'tagmsg' | 'list' | 'away' | 'nick' | 'nickservIdentify' | 'raw' | 'onEvent' | 'onChannelDirectory' | 'onServicesFramework' | 'servicesFramework' | 'serverId'> {
  emit(e: IrcEvent): void;
  emitDirectory(entries: { name: string; userCount: number; topic: string }[]): void;
  emitServicesFramework(fw: 'atheme' | 'anope' | 'ergo' | 'unknown'): void;
  joinCalls: string[];
  partCalls: string[];
  privmsgCalls: Array<{ target: string; message: string }>;
  namesCalls: string[];
  tagmsgCalls: Array<{ target: string; tags: Record<string, string> }>;
  listCalls: number;
  awayCalls: Array<{ message: string }>;
  nickCalls: string[];
  nickservIdentifyCalls: string[];
  rawCalls: string[];
}

function fakeSession(serverId = 'srv-test'): FakeServerSession {
  let listener: EventListener | null = null;
  let directoryListener: ((entries: { name: string; userCount: number; topic: string }[]) => void) | null = null;
  let servicesListener: ((fw: 'atheme' | 'anope' | 'ergo' | 'unknown') => void) | null = null;
  let currentFramework: 'atheme' | 'anope' | 'ergo' | 'unknown' | null = null;
  const f: FakeServerSession = {
    serverId,
    joinCalls: [],
    partCalls: [],
    privmsgCalls: [],
    namesCalls: [],
    tagmsgCalls: [],
    listCalls: 0,
    awayCalls: [],
    nickCalls: [],
    nickservIdentifyCalls: [],
    rawCalls: [],
    join: (channel: string) => { f.joinCalls.push(channel); },
    part: (channel: string) => { f.partCalls.push(channel); },
    privmsg: (target: string, message: string) => { f.privmsgCalls.push({ target, message }); },
    names: (channel: string) => { f.namesCalls.push(channel); },
    tagmsg: (target: string, tags: Record<string, string>) => { f.tagmsgCalls.push({ target, tags }); },
    list: () => { f.listCalls += 1; },
    away: (message: string) => { f.awayCalls.push({ message }); },
    nick: (nick: string) => { f.nickCalls.push(nick); },
    nickservIdentify: (password: string) => { f.nickservIdentifyCalls.push(password); },
    raw: (line: string) => { f.rawCalls.push(line); },
    onEvent: (fn: EventListener) => { listener = fn; return () => { listener = null; }; },
    onChannelDirectory: (fn) => { directoryListener = fn; return () => { directoryListener = null; }; },
    onServicesFramework: (fn) => {
      servicesListener = fn;
      if (currentFramework !== null) fn(currentFramework);
      return () => { servicesListener = null; };
    },
    servicesFramework: () => currentFramework,
    emit: (e) => listener?.(e),
    emitDirectory: (entries) => directoryListener?.(entries),
    emitServicesFramework: (fw) => { currentFramework = fw; servicesListener?.(fw); },
  };
  return f;
}
let fakeSessionInstance: FakeServerSession;

function makeEvent(partial: Partial<IrcEvent>): IrcEvent {
  return { Kind: '', From: '', Target: '', Message: '', Raw: '', ...partial };
}

function makeChat(nick = 'me'): { chat: ChatService; engine: FakeServerSession } {
  fakeSessionInstance = fakeSession();
  const chat = new ChatService(fakeSessionInstance as unknown as ServerSession, nick);
  chat.attach();
  return { chat, engine: fakeSessionInstance };
}

describe('ChatService', () => {
  beforeEach(() => { vi.useRealTimers(); });

  it('starts with no channels and no active channel', () => {
    const { chat } = makeChat();
    expect(chat.getState().channels).toEqual([]);
    expect(chat.getState().activeChannel).toBeNull();
  });

  it('join() forwards to engine and prepends # if missing', () => {
    const { chat, engine } = makeChat();
    chat.join('general');
    expect(engine.joinCalls).toEqual(['#general']);
  });

  it('join() preserves a leading #', () => {
    const { chat, engine } = makeChat();
    chat.join('#dev');
    expect(engine.joinCalls).toEqual(['#dev']);
  });

  it('input() routes plain text to the active channel', () => {
    const { chat, engine } = makeChat('me');
    chat.join('#general');
    engine.privmsgCalls.length = 0;
    chat.input('hello world');
    expect(engine.privmsgCalls).toEqual([{ target: '#general', message: 'hello world' }]);
  });

  it('input() with leading // sends a literal line starting with /', () => {
    const { chat, engine } = makeChat('me');
    chat.join('#general');
    engine.privmsgCalls.length = 0;
    chat.input('//join');
    expect(engine.privmsgCalls).toEqual([{ target: '#general', message: '/join' }]);
  });

  it('/join command joins a channel', () => {
    const { chat, engine } = makeChat('me');
    chat.input('/join #help');
    expect(engine.joinCalls).toEqual(['#help']);
    expect(chat.getState().activeChannel).toBe('#help');
  });

  it('/part with no arg parts the active channel', () => {
    const { chat, engine } = makeChat('me');
    chat.join('#general');
    chat.input('/part');
    expect(engine.partCalls).toEqual(['#general']);
  });

  it('/msg <nick> <text> opens a DM and sends', () => {
    const { chat, engine } = makeChat('me');
    chat.input('/msg alice hello there');
    expect(engine.privmsgCalls).toEqual([{ target: 'alice', message: 'hello there' }]);
    expect(chat.getState().activeChannel).toBe('alice');
  });

  it('/me wraps text as CTCP ACTION and echoes with kind=action', () => {
    const { chat, engine } = makeChat('me');
    chat.join('#general');
    engine.privmsgCalls.length = 0;
    chat.input('/me waves');
    const stx = String.fromCharCode(1);
    expect(engine.privmsgCalls).toEqual([{ target: '#general', message: `${stx}ACTION waves${stx}` }]);
    const echo = chat.getState().channels[0]!.messages.at(-1)!;
    expect(echo.kind).toBe('action');
    expect(echo.text).toBe('waves');
  });

  it('/clear empties the active channel\'s message buffer', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'alice', Target: '#general', Message: 'hi' }));
    expect(chat.getState().channels[0]!.messages.length).toBeGreaterThan(0);
    chat.input('/clear');
    expect(chat.getState().channels[0]!.messages).toEqual([]);
  });

  it('unknown /command emits an error feedback event (not a chat message)', () => {
    const { chat, engine } = makeChat('me');
    chat.join('#general');
    const events: Array<{ kind: string; text?: string }> = [];
    chat.onFeedback((f) => events.push(f));
    chat.input('/sploosh');
    expect(events).toHaveLength(1);
    expect(events[0]!.kind).toBe('error');
    expect(events[0]!.text).toContain('Unknown command');
    // Chat log stays clean — feedback is out-of-band.
    expect(chat.getState().channels[0]!.messages.find((m) => m.kind === 'system' && m.text.includes('Unknown'))).toBeUndefined();
    expect(engine.privmsgCalls).toEqual([]);
  });

  it('/help emits a help feedback event with the full command list', () => {
    const { chat } = makeChat('me');
    chat.join('#general');
    const events: Array<{ kind: string }> = [];
    chat.onFeedback((f) => events.push(f));
    chat.input('/help');
    const help = events.find((e) => e.kind === 'help');
    expect(help).toBeDefined();
  });

  it('incoming CTCP ACTION is decoded into kind=action', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    const stx = String.fromCharCode(1);
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'alice', Target: '#general', Message: `${stx}ACTION dances${stx}` }));
    const last = chat.getState().channels[0]!.messages.at(-1)!;
    expect(last.kind).toBe('action');
    expect(last.text).toBe('dances');
    expect(last.from).toBe('alice');
  });

  it('NAMREPLY + ENDOFNAMES populate a channel\'s member list with prefixes', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    engine.emit(makeEvent({ Kind: '353', Target: '#general', Message: '@alice +bob charlie' }));
    expect(chat.getState().channels[0]!.members).toEqual([]); // not committed yet
    engine.emit(makeEvent({ Kind: '366', Target: '#general' }));
    expect(chat.getState().channels[0]!.members).toEqual([
      { nick: 'alice', prefix: '@' },
      { nick: 'bob',   prefix: '+' },
      { nick: 'charlie', prefix: '' },
    ]);
  });

  it('NAMREPLY strips userhost-in-names suffix and multi-prefix sigils', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    engine.emit(makeEvent({
      Kind: '353',
      Target: '#general',
      Message: '~&james!james@host1 @alice!alice@host2 +bob',
    }));
    engine.emit(makeEvent({ Kind: '366', Target: '#general' }));
    const members = chat.getState().channels[0]!.members;
    expect(members).toEqual([
      { nick: 'james', prefix: '~', user: 'james', hostname: 'host1' },
      { nick: 'alice', prefix: '@', user: 'alice', hostname: 'host2' },
      { nick: 'bob',   prefix: '+' },
    ]);
  });

  it('NAMREPLY for two channels populates both independently', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#alpha' }));
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#beta' }));
    // Interleave NAMREPLY for both — burst delivery from the server.
    engine.emit(makeEvent({ Kind: '353', Target: '#alpha', Message: '@ann alice' }));
    engine.emit(makeEvent({ Kind: '353', Target: '#beta',  Message: '+bob beth' }));
    engine.emit(makeEvent({ Kind: '366', Target: '#alpha' }));
    engine.emit(makeEvent({ Kind: '366', Target: '#beta' }));
    const channels = chat.getState().channels;
    const alpha = channels.find((c) => c.name === '#alpha')!;
    const beta  = channels.find((c) => c.name === '#beta')!;
    expect(alpha.members.map((m) => m.nick).sort()).toEqual(['alice', 'ann']);
    expect(beta.members.map((m) => m.nick).sort()).toEqual(['beth', 'bob']);
  });

  it('NAMREPLY with server-canonical casing lands on the user-typed channel (case-insensitive key)', () => {
    const { chat, engine } = makeChat('me');
    chat.join('#General'); // user types mixed case
    // Server echoes JOIN + NAMREPLY using its canonical case, which can differ.
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    engine.emit(makeEvent({ Kind: '353', Target: '#general', Message: '@alice bob' }));
    engine.emit(makeEvent({ Kind: '366', Target: '#general' }));
    const channels = chat.getState().channels;
    expect(channels).toHaveLength(1); // not two records under different casings
    expect(channels[0]!.members.map((m) => m.nick).sort()).toEqual(['alice', 'bob']);
  });

  it('NAMREPLY accumulates across multiple chunks for the same channel', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#big' }));
    engine.emit(makeEvent({ Kind: '353', Target: '#big', Message: '@op1 user1' }));
    engine.emit(makeEvent({ Kind: '353', Target: '#big', Message: '+voice1 user2' }));
    engine.emit(makeEvent({ Kind: '366', Target: '#big' }));
    expect(chat.getState().channels[0]!.members.map((m) => m.nick).sort())
      .toEqual(['op1', 'user1', 'user2', 'voice1']);
  });

  it('JOIN from another user adds them to the channel\'s member list', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'alice', Target: '#general' }));
    const members = chat.getState().channels[0]!.members;
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({ nick: 'alice', prefix: '' });
    expect(members[0]!.joinedAt).toEqual(expect.any(Number));
  });

  it('PRIVMSG from a member bumps their lastActiveAt across channels', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#b' }));
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'alice', Target: '#a' }));
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'alice', Target: '#b' }));
    const before = Date.now() - 1;
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'alice', Target: '#a', Message: 'hi' }));
    const channels = chat.getState().channels;
    const aliceInA = channels.find((c) => c.name === '#a')!.members.find((m) => m.nick === 'alice')!;
    const aliceInB = channels.find((c) => c.name === '#b')!.members.find((m) => m.nick === 'alice')!;
    expect(aliceInA.lastActiveAt).toBeGreaterThanOrEqual(before);
    expect(aliceInB.lastActiveAt).toBeGreaterThanOrEqual(before);
  });

  it('PART from another user removes them from the member list', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'alice', Target: '#general' }));
    engine.emit(makeEvent({ Kind: 'PART', From: 'alice', Target: '#general' }));
    expect(chat.getState().channels[0]!.members).toEqual([]);
  });

  it('QUIT removes the user from every channel\'s member list', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#b' }));
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'alice', Target: '#a' }));
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'alice', Target: '#b' }));
    engine.emit(makeEvent({ Kind: 'QUIT', From: 'alice', Message: 'gone' }));
    const channels = chat.getState().channels;
    expect(channels.find((c) => c.name === '#a')!.members).toEqual([]);
    expect(channels.find((c) => c.name === '#b')!.members).toEqual([]);
  });

  it('NICK renames the user across every channel\'s member list', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    engine.emit(makeEvent({ Kind: '353', Target: '#a', Message: '@oldnick alice' }));
    engine.emit(makeEvent({ Kind: '366', Target: '#a' }));
    engine.emit(makeEvent({ Kind: 'NICK', From: 'oldnick', Message: 'newnick' }));
    const members = chat.getState().channels[0]!.members;
    expect(members.find((m) => m.nick === 'newnick')).toEqual({ nick: 'newnick', prefix: '@' });
    expect(members.find((m) => m.nick === 'oldnick')).toBeUndefined();
  });

  it('join() auto-switches activeChannel to the joined channel', () => {
    const { chat, engine } = makeChat('me');
    // First channel becomes active on first join.
    chat.join('#first');
    expect(chat.getState().activeChannel).toBe('#first');
    // Joining a second channel switches focus to the new one even though
    // #first is already active — matches Discord/Slack expectations.
    chat.join('#second');
    expect(chat.getState().activeChannel).toBe('#second');
    expect(engine.joinCalls).toEqual(['#first', '#second']);
  });

  it('JOIN event from our own nick creates a joined channel and sets it active', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    const state = chat.getState();
    expect(state.channels).toHaveLength(1);
    expect(state.channels[0]!.name).toBe('#general');
    expect(state.channels[0]!.joined).toBe(true);
    expect(state.activeChannel).toBe('#general');
  });

  it('JOIN event from another user appears in the channel log', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'alice', Target: '#general' }));

    const ch = chat.getState().channels[0]!;
    const joinMsg = ch.messages.find((m) => m.kind === 'join' && m.from === 'alice');
    expect(joinMsg).toBeDefined();
  });

  it('PRIVMSG to a channel is logged with kind=message', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'alice', Target: '#general', Message: 'hi' }));

    const messages = chat.getState().channels[0]!.messages;
    const m = messages.find((x) => x.kind === 'message');
    expect(m).toBeDefined();
    expect(m!.from).toBe('alice');
    expect(m!.text).toBe('hi');
  });

  it('PRIVMSG directed at our nick lands in a channel keyed by sender (DM)', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'alice', Target: 'me', Message: 'psst' }));

    const state = chat.getState();
    const dm = state.channels.find((c) => c.name === 'alice');
    expect(dm).toBeDefined();
    expect(dm!.messages.at(-1)!.text).toBe('psst');
  });

  it('NOTICE from a service lands in the ~server log, not a DM-shaped channel', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'NOTICE', From: 'NickServ', Target: 'me', Message: 'identified' }));

    // Service chatter (other than MemoServ memos) is transactional: it goes to
    // the quiet ~server pseudo-channel, NOT a per-service DM-shaped channel and
    // NOT the global Inbox (the Inbox is MemoServ memos + real DMs only — see
    // chat.service.memos.test.ts).
    const chans = chat.getState().channels;
    expect(chans.find((c) => c.name === 'NickServ')).toBeUndefined();
    const serverCh = chans.find((c) => c.name === SERVICE_CHANNEL);
    expect(serverCh?.messages.some((m) => m.from === 'NickServ' && m.text === 'identified')).toBe(true);
  });

  it('NOTICE with target="*" lands in ~server, NOT a real chat channel', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'NOTICE', From: 'server.example', Target: '*', Message: 'Looking up your hostname...' }));
    const chans = chat.getState().channels;
    // Only the ~server pseudo-channel should exist; no real # or & channels
    // and no DM-shaped virtual channels.
    expect(chans.map((c) => c.name)).toEqual(['~server']);
  });

  it('PRIVMSG with target="*" also routes to ~server (pre-reg bogus)', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'server.example', Target: '*', Message: 'bogus' }));
    expect(chat.getState().channels.map((c) => c.name)).toEqual(['~server']);
  });

  it('PRIVMSG with a target that\'s neither us, a channel, nor a wildcard is dropped entirely', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'someone', Target: 'someoneelse', Message: 'not for me' }));
    expect(chat.getState().channels).toEqual([]);
  });

  it('~server pseudo-channel does NOT bump unread or mention counters', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    chat.setActive('#general');
    chat.setForeground(true);
    // A server-wildcard notice populates ~server (service messages addressed
    // to us now route to the Inbox, so use the wildcard path here).
    engine.emit(makeEvent({ Kind: 'NOTICE', From: 'server.example', Target: '*', Message: 'hi' }));
    const ch = chat.getState().channels.find((c) => c.name === '~server')!;
    expect(ch.unread).toBe(0);
    expect(ch.mentions).toBe(0);
  });

  it('send() optimistically echoes our own message', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    chat.send('#general', 'hello');

    expect(engine.privmsgCalls).toEqual([{ target: '#general', message: 'hello' }]);
    const messages = chat.getState().channels[0]!.messages;
    const mine = messages.find((m) => m.kind === 'message' && m.from === 'me');
    expect(mine).toBeDefined();
    expect(mine!.text).toBe('hello');
  });

  it('send() ignores empty or whitespace-only messages', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    chat.send('#general', '   ');
    expect(engine.privmsgCalls).toEqual([]);
  });

  it('input() keeps a pasted line\'s indentation, a blank line and an escaped slash', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    chat.setActive('#general');
    for (const line of ['```go', '    fmt.Println()  ', ' ', '//usr/bin/env', '  //tmp', '```']) chat.input(line);
    expect(engine.privmsgCalls.map((c) => c.message)).toEqual(['```go', '    fmt.Println()', ' ', '/usr/bin/env', '  /tmp', '```']);
  });

  it('input() still ignores whitespace that is not the blank-line marker', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    chat.setActive('#general');
    chat.input('   ');
    chat.input('');
    expect(engine.privmsgCalls).toEqual([]);
  });

  it('PART from our nick removes the channel', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    expect(chat.getState().channels).toHaveLength(1);
    engine.emit(makeEvent({ Kind: 'PART', From: 'me', Target: '#general' }));
    expect(chat.getState().channels).toHaveLength(0);
  });

  it('our own PART in another nick case (another client on the bouncer) still removes the channel', () => {
    const { chat, engine } = makeChat('Me');
    const left: string[] = [];
    chat.onSelfMembership((e) => { if (e.kind === 'part') left.push(e.channel); });
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'Me', Target: '#General' }));
    engine.emit(makeEvent({ Kind: 'PART', From: 'me', Target: '#General' }));
    expect(chat.getState().channels).toHaveLength(0);
    expect(left).toEqual(['#general']);
  });

  it('a KICK of our nick in another case removes the channel', () => {
    const { chat, engine } = makeChat('Me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'Me', Target: '#general' }));
    engine.emit(makeEvent({ Kind: 'KICK', From: 'op', Target: '#general', Args: ['ME'] }));
    expect(chat.getState().channels).toHaveLength(0);
  });

  it('PART from another user just logs in the channel', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    engine.emit(makeEvent({ Kind: 'PART', From: 'alice', Target: '#general' }));
    const ch = chat.getState().channels[0]!;
    expect(ch.messages.find((m) => m.kind === 'part' && m.from === 'alice')).toBeDefined();
  });

  it('QUIT appears only in channels where the quitting nick was a member', () => {
    const { chat, engine } = makeChat('me');
    // Two joined channels, both with our user; only #general also has alice.
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#dev' }));
    engine.emit(makeEvent({ Kind: '353', Target: '#general', Message: 'me alice' }));
    engine.emit(makeEvent({ Kind: '366', Target: '#general' }));
    engine.emit(makeEvent({ Kind: '353', Target: '#dev',     Message: 'me bob' }));
    engine.emit(makeEvent({ Kind: '366', Target: '#dev' }));
    engine.emit(makeEvent({ Kind: 'QUIT', From: 'alice', Message: 'goodbye' }));

    const channels = chat.getState().channels;
    const general = channels.find((c) => c.name === '#general')!;
    const dev = channels.find((c) => c.name === '#dev')!;
    expect(general.messages.some((m) => m.kind === 'quit' && m.from === 'alice')).toBe(true);
    expect(dev.messages.some((m) => m.kind === 'quit' && m.from === 'alice')).toBe(false);
  });

  it('QUIT still removes the nick from every channel member list (even ones without the quit message)', () => {
    // Defensive: presence-tracking has to stay correct even when we
    // skip the visible system message. A stale "alice" in #dev's member
    // list would surface as a ghost.
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    engine.emit(makeEvent({ Kind: '353', Target: '#general', Message: 'me alice' }));
    engine.emit(makeEvent({ Kind: '366', Target: '#general' }));
    engine.emit(makeEvent({ Kind: 'QUIT', From: 'alice', Message: '' }));

    const general = chat.getState().channels.find((c) => c.name === '#general')!;
    expect(general.members.some((m) => m.nick === 'alice')).toBe(false);
  });

  it('setActive() updates the active channel and notifies subscribers', async () => {
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#b' }));

    const observed: Array<string | null> = [];
    chat.subscribe((s) => observed.push(s.activeChannel));

    chat.setActive('#b');
    expect(chat.getState().activeChannel).toBe('#b');
    // Subscriber notifications are coalesced onto a macrotask (see emit()).
    await new Promise((r) => setTimeout(r, 0));
    expect(observed).toContain('#b');
  });

  it('part() removes the channel and clears activeChannel if it was active', () => {
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    expect(chat.getState().activeChannel).toBe('#a');

    chat.part('#a');
    expect(chat.getState().channels).toHaveLength(0);
    expect(chat.getState().activeChannel).toBeNull();
  });

  it('detach() stops processing engine events', () => {
    const { chat, engine } = makeChat();
    chat.detach();
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    expect(chat.getState().channels).toHaveLength(0);
  });

  it('subscribe() fires immediately with current state', () => {
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));

    let received: { channels: number; active: string | null } | null = null;
    chat.subscribe((s) => { received = { channels: s.channels.length, active: s.activeChannel }; });
    expect(received).toEqual({ channels: 1, active: '#a' });
  });
});

// ---------------------------------------------------------------------------
// IRCv3 +typing client-tag. Receive side: TAGMSG with `+typing=active` adds
// the sender to that channel's typing list; `done`/`paused` removes them;
// auto-expires after 6s with no refresh; arriving PRIVMSG clears them too.
// Send side: sendTyping() emits a TAGMSG, with `active` throttled to one
// per 3s and `done` always firing.
describe('ChatService typing indicator', () => {
  beforeEach(() => { vi.useRealTimers(); });

  function joinChannel(chat: ChatService, engine: FakeServerSession, channel: string) {
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: channel }));
    // Lets the channel record settle.
    void chat;
  }

  it('marks a remote nick typing on +typing=active TAGMSG', () => {
    const { chat, engine } = makeChat();
    joinChannel(chat, engine, '#a');
    engine.emit(makeEvent({
      Kind: 'TAGMSG', From: 'alice', Target: '#a',
      Tags: { '+typing': 'active' },
    }));
    expect(chat.getState().channels[0]!.typing).toEqual(['alice']);
  });

  it('clears the typer on +typing=done', () => {
    const { chat, engine } = makeChat();
    joinChannel(chat, engine, '#a');
    engine.emit(makeEvent({ Kind: 'TAGMSG', From: 'alice', Target: '#a', Tags: { '+typing': 'active' } }));
    engine.emit(makeEvent({ Kind: 'TAGMSG', From: 'alice', Target: '#a', Tags: { '+typing': 'done' } }));
    expect(chat.getState().channels[0]!.typing).toEqual([]);
  });

  it('does NOT add ourselves on echoed TAGMSG (server-echo / loopback)', () => {
    const { chat, engine } = makeChat('me');
    joinChannel(chat, engine, '#a');
    engine.emit(makeEvent({ Kind: 'TAGMSG', From: 'me', Target: '#a', Tags: { '+typing': 'active' } }));
    expect(chat.getState().channels[0]!.typing).toEqual([]);
  });

  it('auto-clears an active typer after the 6s expiry window', () => {
    vi.useFakeTimers();
    const { chat, engine } = makeChat();
    joinChannel(chat, engine, '#a');
    engine.emit(makeEvent({ Kind: 'TAGMSG', From: 'alice', Target: '#a', Tags: { '+typing': 'active' } }));
    expect(chat.getState().channels[0]!.typing).toEqual(['alice']);
    vi.advanceTimersByTime(6_500);
    expect(chat.getState().channels[0]!.typing).toEqual([]);
  });

  it('a PRIVMSG from the typer clears their typing entry', () => {
    const { chat, engine } = makeChat();
    joinChannel(chat, engine, '#a');
    engine.emit(makeEvent({ Kind: 'TAGMSG', From: 'alice', Target: '#a', Tags: { '+typing': 'active' } }));
    expect(chat.getState().channels[0]!.typing).toEqual(['alice']);
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'alice', Target: '#a', Message: 'hi' }));
    expect(chat.getState().channels[0]!.typing).toEqual([]);
  });

  it('sendTyping("active") fires a +typing=active TAGMSG the first time', () => {
    const { chat, engine } = makeChat();
    joinChannel(chat, engine, '#a');
    chat.sendTyping('#a', 'active');
    expect(engine.tagmsgCalls).toEqual([{ target: '#a', tags: { '+typing': 'active' } }]);
  });

  it('sendTyping("active") is throttled — successive calls within 3s are dropped', () => {
    vi.useFakeTimers();
    const { chat, engine } = makeChat();
    joinChannel(chat, engine, '#a');
    chat.sendTyping('#a', 'active');
    chat.sendTyping('#a', 'active');
    vi.advanceTimersByTime(1_000);
    chat.sendTyping('#a', 'active');
    expect(engine.tagmsgCalls).toHaveLength(1);
    vi.advanceTimersByTime(3_500);
    chat.sendTyping('#a', 'active');
    expect(engine.tagmsgCalls).toHaveLength(2);
  });

  it('sendTyping("done") always fires, even right after an active', () => {
    const { chat, engine } = makeChat();
    joinChannel(chat, engine, '#a');
    chat.sendTyping('#a', 'active');
    chat.sendTyping('#a', 'done');
    expect(engine.tagmsgCalls).toEqual([
      { target: '#a', tags: { '+typing': 'active' } },
      { target: '#a', tags: { '+typing': 'done' } },
    ]);
  });
});

// ---------------------------------------------------------------------------
// Server log capture. Every engine event the session forwards is appended to
// ChatState.serverLog before per-kind routing, so the UI can show the IRC
// handshake in real time. Capped at 200 entries; FIFO eviction; cleared via
// clearServerLog() which emits.
// ---------------------------------------------------------------------------
describe('ChatService serverLog', () => {
  it('appends every engine event to serverLog with kind/from/target/message captured', () => {
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({ Kind: 'NOTICE', From: 'server.example', Target: '*', Message: 'looking up your hostname' }));
    engine.emit(makeEvent({ Kind: '001', From: 'server.example', Target: 'me', Message: 'Welcome to the network' }));
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    const log = chat.getState().serverLog;
    expect(log.length).toBe(3);
    expect(log[0]).toMatchObject({ kind: 'NOTICE', from: 'server.example', target: '*', message: 'looking up your hostname' });
    expect(log[1]).toMatchObject({ kind: '001', from: 'server.example', target: 'me', message: 'Welcome to the network' });
    expect(log[2]).toMatchObject({ kind: 'JOIN', from: 'me', target: '#general' });
    // Every entry carries a non-empty id (monotonic from ChatService.id())
    // and a timestamp. Subsequent ids must differ.
    expect(log[0]!.id).not.toBe(log[1]!.id);
    expect(log[1]!.id).not.toBe(log[2]!.id);
    expect(log[0]!.timestamp).toEqual(expect.any(Number));
  });

  it('caps serverLog at 200 entries — oldest evicted first', () => {
    const { chat, engine } = makeChat();
    // Push 220 events; the cap is 200 so the first 20 should fall off.
    for (let i = 0; i < 220; i++) {
      engine.emit(makeEvent({ Kind: 'NOTICE', From: 'srv', Target: 'me', Message: `m${i}` }));
    }
    const log = chat.getState().serverLog;
    expect(log.length).toBe(200);
    // First retained entry should be m20 (since m0..m19 evicted).
    expect(log[0]!.message).toBe('m20');
    expect(log[log.length - 1]!.message).toBe('m219');
  });

  it('clearServerLog() empties the buffer and emits to subscribers', () => {
    const { chat, engine } = makeChat();
    const observed: number[] = [];
    chat.subscribe((s) => observed.push(s.serverLog.length));
    engine.emit(makeEvent({ Kind: 'NOTICE', From: 'srv', Target: 'me', Message: 'one' }));
    engine.emit(makeEvent({ Kind: 'NOTICE', From: 'srv', Target: 'me', Message: 'two' }));
    expect(chat.getState().serverLog.length).toBe(2);

    chat.clearServerLog();
    expect(chat.getState().serverLog).toEqual([]);
    // Subscriber should have observed the clear (last value 0).
    expect(observed.at(-1)).toBe(0);
  });

  it('clearServerLog() is a no-op (no extra emit) when the log is already empty', () => {
    const { chat } = makeChat();
    const observed: number[] = [];
    chat.subscribe((s) => observed.push(s.serverLog.length));
    const beforeCount = observed.length;
    chat.clearServerLog();
    // No new emit since nothing changed.
    expect(observed.length).toBe(beforeCount);
  });

  it('serverLog entries have unique monotonic ids (trivial dedupe by id)', () => {
    const { chat, engine } = makeChat();
    for (let i = 0; i < 10; i++) {
      engine.emit(makeEvent({ Kind: 'NOTICE', From: 'srv', Target: 'me', Message: `m${i}` }));
    }
    const ids = chat.getState().serverLog.map((e) => e.id);
    const uniq = new Set(ids);
    expect(uniq.size).toBe(ids.length);
  });
});

// ---------------------------------------------------------------------------
// Persistence integration. ChatService gains an optional third constructor arg
// (`ChatPersistence`) — when present, joined channels hydrate from the store
// on first observation and every append is mirrored back. Tests below stub the
// store with MemoryChatHistoryStore so they run identically in happy-dom and
// in a real browser.
// ---------------------------------------------------------------------------

async function flushMicrotasks(n = 4): Promise<void> {
  for (let i = 0; i < n; i++) await Promise.resolve();
}

describe('ChatService persistence', () => {
  it('appended messages survive a "restart" via the shared history store', async () => {
    const history = new MemoryChatHistoryStore();
    const scope = { userId: 'u1', serverId: 's1' };

    // --- Session 1: join #a, append a couple of incoming messages.
    fakeSessionInstance = fakeSession();
    const chat1 = new ChatService(
      fakeSessionInstance as unknown as ServerSession,
      'me',
      { history, scope },
    );
    chat1.attach();
    fakeSessionInstance.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    fakeSessionInstance.emit(makeEvent({ Kind: 'PRIVMSG', From: 'alice', Target: '#a', Message: 'hi' }));
    fakeSessionInstance.emit(makeEvent({ Kind: 'PRIVMSG', From: 'bob', Target: '#a', Message: 'yo' }));
    // appendMessage fires the store call inside a microtask; drain it.
    await flushMicrotasks();
    chat1.detach();

    // --- Session 2: brand new ChatService, same history + scope. Rejoin the
    // channel and assert the prior messages reappear via hydration.
    fakeSessionInstance = fakeSession();
    const chat2 = new ChatService(
      fakeSessionInstance as unknown as ServerSession,
      'me',
      { history, scope },
    );
    chat2.attach();
    fakeSessionInstance.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    await flushMicrotasks();
    const messages = chat2.getState().channels[0]!.messages;
    // Expect both PRIVMSGs + the "you joined" system entries from BOTH sessions.
    const userMsgs = messages.filter((m) => m.kind === 'message');
    expect(userMsgs.map((m) => `${m.from}:${m.text}`).sort()).toEqual(['alice:hi', 'bob:yo']);
  });

  it('hydrated messages are prepended before in-session messages, deduped by id', async () => {
    const history = new MemoryChatHistoryStore();
    const scope = { userId: 'u1', serverId: 's1' };
    await history.append({ ...scope, channel: '#a' }, {
      id: 'persisted-1', kind: 'message', from: 'old', text: 'before', timestamp: 100,
    });

    fakeSessionInstance = fakeSession();
    const chat = new ChatService(
      fakeSessionInstance as unknown as ServerSession,
      'me',
      { history, scope },
    );
    chat.attach();
    fakeSessionInstance.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    fakeSessionInstance.emit(makeEvent({ Kind: 'PRIVMSG', From: 'new', Target: '#a', Message: 'after' }));
    await flushMicrotasks();

    const messages = chat.getState().channels[0]!.messages;
    const userMsgs = messages.filter((m) => m.kind === 'message');
    expect(userMsgs.map((m) => m.text)).toEqual(['before', 'after']);
  });

  it('rewrites duplicate persisted ids to unique values on hydrate', async () => {
    // Regression: older sessions wrote a monotonic counter as the message id,
    // so the same logical id ("4") could appear many times in the store after
    // multiple runs. Hydration must yield unique ids so Preact's reconciler
    // doesn't emit "two or more children with the same key" warnings.
    const history = new MemoryChatHistoryStore();
    const scope = { userId: 'u1', serverId: 's1' };
    await history.append({ ...scope, channel: '#a' }, {
      id: '4', kind: 'message', from: 'a', text: 'first', timestamp: 1,
    });
    await history.append({ ...scope, channel: '#a' }, {
      id: '4', kind: 'message', from: 'b', text: 'second', timestamp: 2,
    });
    await history.append({ ...scope, channel: '#a' }, {
      id: '4', kind: 'message', from: 'c', text: 'third', timestamp: 3,
    });

    fakeSessionInstance = fakeSession();
    const chat = new ChatService(
      fakeSessionInstance as unknown as ServerSession,
      'me',
      { history, scope },
    );
    chat.attach();
    fakeSessionInstance.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    await flushMicrotasks();

    const messages = chat.getState().channels[0]!.messages.filter((m) => m.kind === 'message');
    expect(messages.map((m) => m.text)).toEqual(['first', 'second', 'third']);
    const ids = messages.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('/clear wipes the persisted log too, so a restart no longer sees the messages', async () => {
    const history = new MemoryChatHistoryStore();
    const scope = { userId: 'u1', serverId: 's1' };

    fakeSessionInstance = fakeSession();
    const chat = new ChatService(
      fakeSessionInstance as unknown as ServerSession,
      'me',
      { history, scope },
    );
    chat.attach();
    fakeSessionInstance.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    fakeSessionInstance.emit(makeEvent({ Kind: 'PRIVMSG', From: 'alice', Target: '#a', Message: 'hi' }));
    await flushMicrotasks();

    chat.input('/clear');
    await flushMicrotasks();

    const persisted = await history.load({ ...scope, channel: '#a' });
    expect(persisted).toEqual([]);
  });

  it('hydration is suppressed on subsequent ensureChannel calls in the same session', async () => {
    const history = new MemoryChatHistoryStore();
    const scope = { userId: 'u1', serverId: 's1' };
    await history.append({ ...scope, channel: '#a' }, {
      id: 'persisted-1', kind: 'message', from: 'old', text: 'msg', timestamp: 100,
    });

    fakeSessionInstance = fakeSession();
    const chat = new ChatService(
      fakeSessionInstance as unknown as ServerSession,
      'me',
      { history, scope },
    );
    chat.attach();
    fakeSessionInstance.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    fakeSessionInstance.emit(makeEvent({ Kind: 'PRIVMSG', From: 'alice', Target: '#a', Message: 'x' }));
    fakeSessionInstance.emit(makeEvent({ Kind: 'PRIVMSG', From: 'alice', Target: '#a', Message: 'y' }));
    await flushMicrotasks();

    const userMsgs = chat
      .getState().channels[0]!
      .messages.filter((m) => m.kind === 'message');
    // Only one copy of the persisted message; no duplication despite the
    // multiple appendMessage calls that each invoke ensureChannel.
    const olds = userMsgs.filter((m) => m.text === 'msg');
    expect(olds).toHaveLength(1);
  });

  it('legacy 2-arg constructor disables persistence completely', async () => {
    const history = new MemoryChatHistoryStore();
    // Pre-seed the store; chat constructed without the third arg should
    // *not* see this message — proves the legacy code path stays in-memory.
    await history.append({ userId: 'u1', serverId: 's1', channel: '#a' }, {
      id: '1', kind: 'message', from: 'ghost', text: 'unseen', timestamp: 1,
    });
    fakeSessionInstance = fakeSession();
    const chat = new ChatService(fakeSessionInstance as unknown as ServerSession, 'me');
    chat.attach();
    fakeSessionInstance.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    await flushMicrotasks();
    const msgs = chat.getState().channels[0]!.messages;
    expect(msgs.find((m) => m.text === 'unseen')).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Server-software identity. Captured from RPL_MYINFO (004) and the NETWORK=
// token in RPL_ISUPPORT (005). Surfaced via state.serverInfo for the chat
// header badge.
// ---------------------------------------------------------------------------
// Notification indicators: unread + mention counters on each channel,
// surfaced to the channel sidebar and server rail. Bumped on incoming
// PRIVMSG/NOTICE/ACTION when the channel ISN'T the active one; cleared on
// setActive() into the channel; own messages don't count.
describe('ChatService unread + mention tracking', () => {
  function joinAndSwitchAway(chat: ChatService, engine: FakeServerSession, ch: string, other: string) {
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: ch }));
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: other }));
    chat.setActive(other); // make sure `ch` is NOT the active channel
  }

  it('increments unread on a PRIVMSG to an inactive channel from someone else', () => {
    const { chat, engine } = makeChat('me');
    joinAndSwitchAway(chat, engine, '#a', '#b');
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'alice', Target: '#a', Message: 'hello' }));
    const ch = chat.getState().channels.find((c) => c.name === '#a');
    expect(ch?.unread).toBe(1);
    expect(ch?.mentions).toBe(0);
  });

  it('also bumps mentions when the message contains our nick', () => {
    const { chat, engine } = makeChat('me');
    joinAndSwitchAway(chat, engine, '#a', '#b');
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'alice', Target: '#a', Message: 'hey me, are you there?' }));
    const ch = chat.getState().channels.find((c) => c.name === '#a');
    expect(ch?.unread).toBe(1);
    expect(ch?.mentions).toBe(1);
  });

  it('does NOT increment when the channel IS active AND the server is foregrounded', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    chat.setActive('#a');
    chat.setForeground(true);
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'alice', Target: '#a', Message: 'hi me' }));
    const ch = chat.getState().channels.find((c) => c.name === '#a');
    expect(ch?.unread).toBe(0);
    expect(ch?.mentions).toBe(0);
  });

  it('STILL increments on the active channel when the server is NOT foregrounded', () => {
    // Even if this chat service has #a as its active channel, the user is
    // currently looking at a different server — so messages here are unread.
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    chat.setActive('#a');
    // foreground defaults to false; explicit for clarity:
    chat.setForeground(false);
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'alice', Target: '#a', Message: 'hey me' }));
    const ch = chat.getState().channels.find((c) => c.name === '#a');
    expect(ch?.unread).toBe(1);
    expect(ch?.mentions).toBe(1);
  });

  it('does NOT increment for our own messages even when on a different channel', () => {
    const { chat, engine } = makeChat('me');
    joinAndSwitchAway(chat, engine, '#a', '#b');
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'me', Target: '#a', Message: 'self note' }));
    const ch = chat.getState().channels.find((c) => c.name === '#a');
    expect(ch?.unread).toBe(0);
  });

  it('clears unread + mentions when the user switches into the channel on a foregrounded server', () => {
    const { chat, engine } = makeChat('me');
    chat.setForeground(true);
    joinAndSwitchAway(chat, engine, '#a', '#b');
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'alice', Target: '#a', Message: 'hey me' }));
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'alice', Target: '#a', Message: 'still talking' }));
    let ch = chat.getState().channels.find((c) => c.name === '#a');
    expect(ch?.unread).toBe(2);
    expect(ch?.mentions).toBe(1);

    chat.setActive('#a');
    ch = chat.getState().channels.find((c) => c.name === '#a');
    expect(ch?.unread).toBe(0);
    expect(ch?.mentions).toBe(0);
  });

  it('setForeground(true) clears the active channel\'s counters on flip-in', () => {
    const { chat, engine } = makeChat('me');
    joinAndSwitchAway(chat, engine, '#a', '#b'); // foreground=false here
    chat.setActive('#b');
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'alice', Target: '#b', Message: 'hi' }));
    let ch = chat.getState().channels.find((c) => c.name === '#b');
    expect(ch?.unread).toBe(1);
    chat.setForeground(true);
    ch = chat.getState().channels.find((c) => c.name === '#b');
    expect(ch?.unread).toBe(0);
  });

  it('counts a DM from a brand-new sender as unread + mention even before the channel exists', () => {
    // Regression: bumpUnread runs BEFORE appendMessage, so for a DM from a
    // never-seen sender the channel record didn't yet exist and the bump
    // was silently dropped. bumpUnread must ensureChannel itself.
    const { chat, engine } = makeChat('me');
    // No prior interaction with 'stranger'. Send a DM (PRIVMSG to our nick).
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'stranger', Target: 'me', Message: 'hey' }));
    const ch = chat.getState().channels.find((c) => c.name === 'stranger');
    expect(ch).toBeDefined();
    expect(ch?.unread).toBe(1);
    // DMs are always mentions (1:1 conversations are inherently directed),
    // even when the message text doesn't contain our nick.
    expect(ch?.mentions).toBe(1);
  });

  it('every DM is treated as a mention, regardless of message text', () => {
    const { chat, engine } = makeChat('me');
    chat.setForeground(true);
    // Make some other channel active so the DM isn't suppressed.
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    chat.setActive('#general');
    // DM with no mention of "me" in the text.
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'alice', Target: 'me', Message: 'plain text, no name' }));
    const ch = chat.getState().channels.find((c) => c.name === 'alice');
    expect(ch?.unread).toBe(1);
    expect(ch?.mentions).toBe(1);
  });

  it('mention word-boundary check ignores substrings (al inside almost should not count)', () => {
    const { chat, engine } = makeChat('al');
    joinAndSwitchAway(chat, engine, '#a', '#b');
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'alice', Target: '#a', Message: 'almost there' }));
    const ch = chat.getState().channels.find((c) => c.name === '#a');
    expect(ch?.unread).toBe(1);
    expect(ch?.mentions).toBe(0);
  });
});

describe('ChatService server info capture', () => {
  it('captures server name + version from RPL_MYINFO (004)', () => {
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({
      Kind: '004', From: 'hub.example.org',
      Args: ['hub.example.org', 'solanum-1.0-dev'],
    }));
    expect(chat.getState().serverInfo).toEqual({
      serverName: 'hub.example.org',
      version: 'solanum-1.0-dev',
    });
  });

  it('merges NETWORK from a later RPL_ISUPPORT (005) without losing prior info', () => {
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({
      Kind: '004', From: 'hub.example.org',
      Args: ['hub.example.org', 'solanum-1.0-dev'],
    }));
    engine.emit(makeEvent({
      Kind: '005', From: 'hub.example.org',
      Args: ['CHANTYPES=#&', 'NETWORK=Libera.Chat', 'CASEMAPPING=rfc1459'],
    }));
    expect(chat.getState().serverInfo).toEqual({
      serverName: 'hub.example.org',
      version: 'solanum-1.0-dev',
      network: 'Libera.Chat',
    });
  });

  it('ignores 005 lines that have no NETWORK= token', () => {
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({
      Kind: '005', From: 'hub.example.org',
      Args: ['CHANTYPES=#&', 'CASEMAPPING=rfc1459'],
    }));
    expect(chat.getState().serverInfo).toEqual({});
  });
});

describe('ChatService NAMES self-heal (empty member list fallback)', () => {
  it('keeps re-requesting NAMES on a joined channel with an empty member list, then stops once populated', () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    try {
      const { engine } = makeChat('me');
      engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#x' }));
      engine.namesCalls.length = 0; // ignore any request from the join itself

      // While the list stays empty, the fallback re-issues NAMES over time.
      vi.advanceTimersByTime(8000);
      const after1 = engine.namesCalls.filter((c) => c === '#x').length;
      expect(after1).toBeGreaterThanOrEqual(1);
      vi.advanceTimersByTime(6000);
      expect(engine.namesCalls.filter((c) => c === '#x').length).toBeGreaterThan(after1);

      // NAMES finally arrives → the retry is cancelled, no further requests.
      engine.emit(makeEvent({ Kind: '353', Target: '#x', Message: 'me alice' }));
      engine.emit(makeEvent({ Kind: '366', Target: '#x' }));
      const afterPopulate = engine.namesCalls.length;
      vi.advanceTimersByTime(60000);
      expect(engine.namesCalls.length).toBe(afterPopulate);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up after a bounded number of retries (no infinite polling)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    try {
      const { engine } = makeChat('me');
      engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#y' }));
      // Never populate; run well past the retry budget.
      vi.advanceTimersByTime(120000);
      const total = engine.namesCalls.filter((c) => c === '#y').length;
      // Bounded — a handful of attempts, not unbounded polling.
      expect(total).toBeLessThanOrEqual(7);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('ChatService channel topics', () => {
  function getChannel(chat: ReturnType<typeof makeChat>['chat'], name: string) {
    return chat.getState().channels.find((c) => c.name === name);
  }

  it('captures topic from RPL_TOPIC (332) on join', () => {
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    engine.emit(makeEvent({ Kind: '332', Target: '#general', Message: 'Welcome to general — be nice.' }));
    expect(getChannel(chat, '#general')?.topic).toBe('Welcome to general — be nice.');
  });

  it('RPL_NOTOPIC (331) clears the stored topic', () => {
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#empty' }));
    engine.emit(makeEvent({ Kind: '332', Target: '#empty', Message: 'old topic' }));
    engine.emit(makeEvent({ Kind: '331', Target: '#empty' }));
    expect(getChannel(chat, '#empty')?.topic).toBe('');
    expect(getChannel(chat, '#empty')?.topicSetBy).toBeUndefined();
  });

  it('live TOPIC change updates the topic + records setter + posts a system message', () => {
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    engine.emit(makeEvent({ Kind: '332', Target: '#general', Message: 'old topic' }));
    engine.emit(makeEvent({ Kind: 'TOPIC', From: 'alice', Target: '#general', Message: 'new topic, ratified' }));
    const ch = getChannel(chat, '#general');
    expect(ch?.topic).toBe('new topic, ratified');
    expect(ch?.topicSetBy).toBe('alice');
    expect(ch?.topicSetAt).toBeGreaterThan(0);
    // Inline notice so scrollback shows who changed it.
    const lastMsg = ch?.messages[ch.messages.length - 1];
    expect(lastMsg?.kind).toBe('system');
    expect(lastMsg?.text).toMatch(/alice changed the topic to: new topic, ratified/);
  });

  it('TOPIC clear (empty message) posts a "cleared" system message', () => {
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    engine.emit(makeEvent({ Kind: 'TOPIC', From: 'bob', Target: '#general', Message: '' }));
    const ch = getChannel(chat, '#general');
    expect(ch?.topic).toBe('');
    expect(ch?.topicSetBy).toBe('bob');
    const lastMsg = ch?.messages[ch.messages.length - 1];
    expect(lastMsg?.text).toMatch(/bob cleared the topic/);
  });

  it('RPL_TOPICWHOTIME (333) populates topicSetBy + topicSetAt without altering topic', () => {
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    engine.emit(makeEvent({ Kind: '332', Target: '#general', Message: 'topic body' }));
    engine.emit(makeEvent({ Kind: '333', Target: '#general', Args: ['carol', '1700000000'] }));
    const ch = getChannel(chat, '#general');
    expect(ch?.topic).toBe('topic body');
    expect(ch?.topicSetBy).toBe('carol');
    expect(ch?.topicSetAt).toBe(1700000000_000);
  });

  it('333 with malformed args is a no-op (no crash, fields untouched)', () => {
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#general' }));
    engine.emit(makeEvent({ Kind: '333', Target: '#general', Args: ['carol'] }));
    expect(getChannel(chat, '#general')?.topicSetBy).toBeUndefined();
  });

  it('ignores TOPIC events with no Target', () => {
    const { chat, engine } = makeChat();
    // Should not crash, should not create a phantom channel.
    engine.emit(makeEvent({ Kind: 'TOPIC', From: 'alice', Message: 'orphan' }));
    expect(chat.getState().channels).toEqual([]);
  });
});

describe('ChatService away/online tracking', () => {
  function findMember(chat: ReturnType<typeof makeChat>['chat'], channel: string, nick: string) {
    return chat.getState().channels.find((c) => c.name === channel)?.members.find((m) => m.nick === nick);
  }

  it('AWAY event with a message marks the member as away across every shared channel', () => {
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    engine.emit(makeEvent({ Kind: '353', Target: '#a', Message: 'alice me' }));
    engine.emit(makeEvent({ Kind: '366', Target: '#a' }));
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#b' }));
    engine.emit(makeEvent({ Kind: '353', Target: '#b', Message: 'alice me' }));
    engine.emit(makeEvent({ Kind: '366', Target: '#b' }));

    engine.emit(makeEvent({ Kind: 'AWAY', From: 'alice', Message: 'bbiab' }));
    expect(findMember(chat, '#a', 'alice')?.awayMessage).toBe('bbiab');
    expect(findMember(chat, '#b', 'alice')?.awayMessage).toBe('bbiab');
  });

  it('AWAY event with empty message clears the away flag (i.e. they came back)', () => {
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    engine.emit(makeEvent({ Kind: '353', Target: '#a', Message: 'alice me' }));
    engine.emit(makeEvent({ Kind: '366', Target: '#a' }));
    engine.emit(makeEvent({ Kind: 'AWAY', From: 'alice', Message: 'bbiab' }));
    expect(findMember(chat, '#a', 'alice')?.awayMessage).toBe('bbiab');

    engine.emit(makeEvent({ Kind: 'AWAY', From: 'alice', Message: '' }));
    expect(findMember(chat, '#a', 'alice')?.awayMessage).toBeNull();
  });

  it('RPL_AWAY (301) populates the awayMessage of the targeted nick', () => {
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    engine.emit(makeEvent({ Kind: '353', Target: '#a', Message: 'alice me' }));
    engine.emit(makeEvent({ Kind: '366', Target: '#a' }));
    engine.emit(makeEvent({ Kind: '301', Args: ['alice'], Message: 'on lunch' }));
    expect(findMember(chat, '#a', 'alice')?.awayMessage).toBe('on lunch');
  });

  it('RPL_NOWAWAY (306) emits a system confirmation in the active channel', () => {
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    chat.setActive('#a');
    engine.emit(makeEvent({ Kind: '306', Message: 'You have been marked as being away' }));
    const ch = chat.getState().channels.find((c) => c.name === '#a')!;
    const last = ch.messages[ch.messages.length - 1];
    expect(last?.kind).toBe('system');
    expect(last?.text).toMatch(/marked as away/);
  });

  it('RPL_UNAWAY (305) emits a "no longer away" system confirmation', () => {
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    chat.setActive('#a');
    engine.emit(makeEvent({ Kind: '305', Message: 'You are no longer marked as being away' }));
    const ch = chat.getState().channels.find((c) => c.name === '#a')!;
    const last = ch.messages[ch.messages.length - 1];
    expect(last?.kind).toBe('system');
    expect(last?.text).toMatch(/no longer marked as away/);
  });

  it('/away with a message dispatches AwayParams to the engine', () => {
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    chat.setActive('#a');
    chat.input('/away bbiab');
    expect(engine.awayCalls).toEqual([{ message: 'bbiab' }]);
  });

  it('/back is a /away with no message — clears the away flag', () => {
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    chat.setActive('#a');
    chat.input('/back');
    expect(engine.awayCalls).toEqual([{ message: '' }]);
  });

  it('/nick <new> dispatches a nick change to the engine', () => {
    const { chat, engine } = makeChat('oldnick');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'oldnick', Target: '#a' }));
    chat.setActive('#a');
    chat.input('/nick newnick');
    expect(engine.nickCalls).toEqual(['newnick']);
  });

  it('/nick with no argument surfaces a usage error via feedback and dispatches nothing', () => {
    // Slash-command usage hints come out the feedback channel (transient
    // banner above the input) — they're not persisted as system
    // messages, so we listen on subscribeFeedback rather than poking
    // channel.messages.
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    chat.setActive('#a');
    const feedback: Array<{ kind: string; text?: string }> = [];
    const unsub = chat.onFeedback((f) => feedback.push(f as { kind: string; text?: string }));
    chat.input('/nick   ');
    unsub();
    expect(engine.nickCalls).toEqual([]);
    expect(feedback.find((f) => f.kind === 'error' && /Usage: \/nick/.test(f.text ?? ''))).toBeDefined();
  });

  it('changeNick() routes through the same dispatcher as the slash command', () => {
    // Exposed as a public method so the settings UI can drive a rename
    // without users typing slash syntax. Same end-state either way.
    const { chat, engine } = makeChat('me');
    chat.changeNick('newnick');
    expect(engine.nickCalls).toEqual(['newnick']);
  });

  it('incoming NICK event renames the member across every channel they were in', () => {
    // The server broadcasts a single NICK event when a user renames;
    // the renderer fans it out to every channel that user was in. This
    // test is the regression guard for that fan-out (and for the future
    // case where we might mistake NICK for a per-channel event).
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#b' }));
    engine.emit(makeEvent({ Kind: '353', Target: '#a', Message: 'alice me' }));
    engine.emit(makeEvent({ Kind: '366', Target: '#a' }));
    engine.emit(makeEvent({ Kind: '353', Target: '#b', Message: 'alice bob me' }));
    engine.emit(makeEvent({ Kind: '366', Target: '#b' }));
    engine.emit(makeEvent({ Kind: 'NICK', From: 'alice', Message: 'aliceeee' }));

    const a = chat.getState().channels.find((c) => c.name === '#a')!;
    const b = chat.getState().channels.find((c) => c.name === '#b')!;
    expect(a.members.some((m) => m.nick === 'aliceeee')).toBe(true);
    expect(a.members.some((m) => m.nick === 'alice')).toBe(false);
    expect(b.members.some((m) => m.nick === 'aliceeee')).toBe(true);
    expect(b.members.some((m) => m.nick === 'alice')).toBe(false);
  });

  it('RPL_WHOREPLY (352) with G status flag marks the named member as away', () => {
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    engine.emit(makeEvent({ Kind: '353', Target: '#a', Message: 'alice bob me' }));
    engine.emit(makeEvent({ Kind: '366', Target: '#a' }));
    engine.emit(makeEvent({ Kind: '352', Target: '#a', From: 'alice', Args: ['G@'] }));
    engine.emit(makeEvent({ Kind: '352', Target: '#a', From: 'bob',   Args: ['H'] }));
    const ch = chat.getState().channels.find((c) => c.name === '#a')!;
    expect(ch.members.find((m) => m.nick === 'alice')?.awayMessage).toBe('');
    expect(ch.members.find((m) => m.nick === 'bob')?.awayMessage).toBeFalsy();
  });

  it('RPL_WHOREPLY (352) preserves any awayMessage already set by AWAY push', () => {
    // If we get an AWAY push for the user first (after-join state change),
    // a subsequent WHO for an unrelated channel must not erase the
    // already-known reason. We keep the existing string when WHO confirms
    // away-state but doesn't carry the reason itself.
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    engine.emit(makeEvent({ Kind: '353', Target: '#a', Message: 'alice me' }));
    engine.emit(makeEvent({ Kind: '366', Target: '#a' }));
    engine.emit(makeEvent({ Kind: 'AWAY', From: 'alice', Message: 'gone to lunch' }));
    engine.emit(makeEvent({ Kind: '352', Target: '#a', From: 'alice', Args: ['G@'] }));
    const ch = chat.getState().channels.find((c) => c.name === '#a')!;
    expect(ch.members.find((m) => m.nick === 'alice')?.awayMessage).toBe('gone to lunch');
  });

  it('RPL_WHOREPLY (352) for an unknown channel is a no-op', () => {
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    engine.emit(makeEvent({ Kind: '353', Target: '#a', Message: 'alice me' }));
    engine.emit(makeEvent({ Kind: '366', Target: '#a' }));
    // Channel we never joined — must not throw or create a stray channel.
    engine.emit(makeEvent({ Kind: '352', Target: '#nope', From: 'alice', Args: ['G'] }));
    const state = chat.getState();
    expect(state.channels.find((c) => c.name === '#nope')).toBeUndefined();
    expect(state.channels.find((c) => c.name === '#a')!.members.find((m) => m.nick === 'alice')?.awayMessage).toBeFalsy();
  });
});

describe('ChatService identity (host + account) population', () => {
  const member = (chat: ChatService, chan: string, nick: string) =>
    chat.getState().channels.find((c) => c.name === chan)?.members.find((m) => m.nick === nick);

  it('populates member hostname + account from an extended-join', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'alice', Target: '#a', Host: 'user/alice', Account: 'aliceacct' }));
    expect(member(chat, '#a', 'alice')).toMatchObject({ hostname: 'user/alice', account: 'aliceacct' });
  });

  it('captures our OWN host + account from the self-join (extended-join echo)', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a', Host: 'cloak/me', Account: 'myacct' }));
    expect(chat.selfIdentity()).toMatchObject({ nick: 'me', host: 'cloak/me', account: 'myacct' });
  });

  it('ACCOUNT updates a member account live; logout (empty) clears it', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'bob', Target: '#a' }));
    engine.emit(makeEvent({ Kind: 'ACCOUNT', From: 'bob', Account: 'bobacct' }));
    expect(member(chat, '#a', 'bob')?.account).toBe('bobacct');
    engine.emit(makeEvent({ Kind: 'ACCOUNT', From: 'bob', Account: '' }));
    expect(member(chat, '#a', 'bob')?.account).toBeUndefined();
  });

  it('CHGHOST updates a member hostname live', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'bob', Target: '#a', Host: 'old/host' }));
    engine.emit(makeEvent({ Kind: 'CHGHOST', From: 'bob', Host: 'new/host' }));
    expect(member(chat, '#a', 'bob')?.hostname).toBe('new/host');
  });

  it('refreshes a member account from the account-tag on a channel message', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#a' }));
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'bob', Target: '#a' }));
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'bob', Target: '#a', Message: 'hi', Account: 'bobacct' }));
    expect(member(chat, '#a', 'bob')?.account).toBe('bobacct');
  });
});

describe('ChatService join progress', () => {
  const state = (chat: ChatService, name: string) => chat.getState().channels.find((c) => c.name === name)!;

  it('tracks a channel from join request to fully loaded', () => {
    const { chat, engine } = makeChat('me');
    chat.join('#ai');
    expect(state(chat, '#ai').joined).toBe(false);
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#ai' }));
    expect(state(chat, '#ai')).toMatchObject({ joined: true, namesLoaded: false, whoLoaded: false });
    engine.emit(makeEvent({ Kind: '353', Target: '#ai', Message: 'me lynx' }));
    engine.emit(makeEvent({ Kind: '366', Target: '#ai' }));
    expect(state(chat, '#ai')).toMatchObject({ namesLoaded: true, whoLoaded: false });
    engine.emit(makeEvent({ Kind: '315', Target: '#ai' }));
    expect(state(chat, '#ai')).toMatchObject({ namesLoaded: true, whoLoaded: true });
  });

  it('starts over on a rejoin', () => {
    const { chat, engine } = makeChat('me');
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#ai' }));
    engine.emit(makeEvent({ Kind: '366', Target: '#ai' }));
    engine.emit(makeEvent({ Kind: '315', Target: '#ai' }));
    engine.emit(makeEvent({ Kind: 'JOIN', From: 'me', Target: '#ai' }));
    expect(state(chat, '#ai')).toMatchObject({ namesLoaded: false, whoLoaded: false });
  });
});

// What the chat service offers the desktop notifier (modules/ui/notifier.ts
// decides from settings + window state; these pin the inputs it gets).
describe('ChatService desktop notification events', () => {
  function withNotes(nick = 'me'): { chat: ChatService; engine: FakeServerSession; notes: NotifyEvent[] } {
    const { chat, engine } = makeChat(nick);
    const notes: NotifyEvent[] = [];
    chat.setNotifier((ev) => notes.push(ev));
    engine.emit(makeEvent({ Kind: 'JOIN', From: nick, Target: '#a' }));
    engine.emit(makeEvent({ Kind: 'JOIN', From: nick, Target: '#b' }));
    return { chat, engine, notes };
  }

  it('flags a message in the open conversation (foreground server, active channel)', () => {
    const { chat, engine, notes } = withNotes();
    chat.setForeground(true);
    chat.setActive('#a');
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'alice', Target: '#a', Message: 'me: look' }));
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'alice', Target: '#b', Message: 'me: here too' }));
    expect(notes.map((n) => [n.channel, n.kind, n.open])).toEqual([['#a', 'mention', true], ['#b', 'mention', false]]);
  });

  it('does not flag the active channel of a background server as open', () => {
    const { chat, engine, notes } = withNotes();
    chat.setActive('#a');
    chat.setForeground(false);
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'alice', Target: '#a', Message: 'me: look' }));
    expect(notes[0]!.open).toBe(false);
  });

  it('flags an open DM conversation too', () => {
    const { chat, engine, notes } = withNotes();
    chat.setForeground(true);
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'bob', Target: 'me', Message: 'first' }));
    chat.setActive('bob');
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'bob', Target: 'me', Message: 'second' }));
    expect(notes.map((n) => [n.kind, n.open])).toEqual([['dm', false], ['dm', true]]);
  });

  it.each(['VERSION', 'PING 12345', 'TIME', 'CLIENTINFO', 'FINGER'])(
    'a CTCP %s request opens no DM, bumps nothing and does not notify',
    (req) => {
      const { chat, engine, notes } = withNotes();
      engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'prober', Target: 'me', Message: `\x01${req}\x01` }));
      expect(notes).toEqual([]);
      const state = chat.getState();
      expect(state.channels.find((c) => c.name === 'prober')).toBeUndefined();
      expect(state.channels.some((c) => c.unread > 0 || c.mentions > 0)).toBe(false);
    },
  );

  it('a CTCP reply NOTICE and a channel CTCP are quiet too; ACTION still notifies', () => {
    const { chat, engine, notes } = withNotes();
    chat.setActive('#b');
    engine.emit(makeEvent({ Kind: 'NOTICE', From: 'prober', Target: 'me', Message: '\x01VERSION mIRC v7\x01' }));
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'prober', Target: '#a', Message: '\x01VERSION\x01' }));
    expect(notes).toEqual([]);
    expect(chat.getState().channels.find((c) => c.name === '#a')?.unread).toBe(0);
    expect(chat.getState().channels.find((c) => c.name === 'prober')).toBeUndefined();
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'alice', Target: 'me', Message: '\x01ACTION waves at me\x01' }));
    expect(notes.map((n) => [n.kind, n.text])).toEqual([['dm', 'waves at me']]);
  });

  it('treats our own nick case-insensitively (echo from a bouncer / other device)', () => {
    const { chat, engine, notes } = withNotes('James');
    chat.setActive('#b');
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'james', Target: '#a', Message: 'James: note to self' }));
    expect(notes).toEqual([]);
    expect(chat.getState().channels.find((c) => c.name === '#a')?.unread).toBe(0);
    // …and a DM addressed to a differently-cased target is still for us.
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'bob', Target: 'JAMES', Message: 'hi' }));
    expect(notes.map((n) => n.kind)).toEqual(['dm']);
  });

  it('NOTICEs never notify unless sent to us directly and naming us', () => {
    const { chat, engine, notes } = withNotes();
    chat.setActive('#b');
    engine.emit(makeEvent({ Kind: 'NOTICE', From: 'feedbot', Target: '#a', Message: 'me: new post!' }));
    engine.emit(makeEvent({ Kind: 'NOTICE', From: 'feedbot', Target: 'me', Message: 'your daily digest' }));
    expect(notes).toEqual([]);
    // Still counted in-app.
    expect(chat.getState().channels.find((c) => c.name === '#a')?.unread).toBe(1);
    engine.emit(makeEvent({ Kind: 'NOTICE', From: 'carol', Target: 'me', Message: 'me, ping (notice)' }));
    expect(notes.map((n) => [n.kind, n.from])).toEqual([['dm', 'carol']]);
  });

  it('ZNC buffer playback without server-time is quiet backlog', () => {
    const { chat, engine, notes } = withNotes();
    chat.setActive('#b');
    const znc = (target: string, text: string): void =>
      engine.emit(makeEvent({ Kind: 'PRIVMSG', From: '***', Target: target, Message: text }));
    znc('#a', 'Buffer Playback...');
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'alice', Target: '#a', Message: '[12:00:01] me: old ping' }));
    znc('#a', 'Playback Complete.');
    znc('me', 'Buffer Playback...');
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'bob', Target: 'me', Message: '[12:00:02] old dm' }));
    znc('me', 'Playback Complete.');
    expect(notes).toEqual([]);
    expect(chat.getState().channels.find((c) => c.name === '#a')?.unread).toBe(0);
    expect(chat.getState().channels.find((c) => c.name === 'bob')?.unread ?? 0).toBe(0);
    // Live again after the end marker.
    engine.emit(makeEvent({ Kind: 'PRIVMSG', From: 'alice', Target: '#a', Message: 'me: live ping' }));
    expect(notes.map((n) => n.text)).toEqual(['me: live ping']);
  });
});

describe('parseCtcp', () => {
  it('parses CTCP framing and ignores plain text', () => {
    expect(parseCtcp('\x01VERSION\x01')).toEqual({ command: 'VERSION', args: '' });
    expect(parseCtcp('\x01ping 123\x01')).toEqual({ command: 'PING', args: '123' });
    expect(parseCtcp('\x01ACTION waves')).toEqual({ command: 'ACTION', args: 'waves' });
    expect(parseCtcp('hello')).toBeNull();
    expect(parseCtcp('\x01\x01')).toBeNull();
    expect(parseCtcp(undefined)).toBeNull();
  });
});

describe('ChatService — getting our nick back after a fallback', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('asks for the nick again on a backoff, says so once, and says when it worked', () => {
    const { chat, engine } = makeChat('a-b');
    const feedback: string[] = [];
    chat.onFeedback((f) => { if (f.kind === 'error') feedback.push(f.text); });
    // The old session still holds a-b: registered as a-b_.
    engine.emit(makeEvent({ Kind: '433', From: 'srv', Target: '*', Args: ['*', 'a-b'], Message: 'Nickname is already in use' }));
    engine.emit(makeEvent({ Kind: '001', From: 'srv', Target: 'a-b_', Message: 'Welcome' }));
    expect(engine.nickCalls).toEqual([]);
    vi.advanceTimersByTime(5_000);
    expect(engine.nickCalls).toEqual(['a-b']);
    expect(feedback.join(' ')).toMatch(/“a-b” is still in use.*“a-b_” for now/);
    vi.advanceTimersByTime(15_000);
    expect(engine.nickCalls).toEqual(['a-b', 'a-b']);
    // The server accepts it.
    engine.emit(makeEvent({ Kind: 'NICK', From: 'a-b_', Message: 'a-b' }));
    expect(chat.getState().myNick).toBe('a-b');
    expect(feedback.at(-1)).toBe("You're “a-b” again.");
    vi.advanceTimersByTime(600_000);
    expect(engine.nickCalls).toEqual(['a-b', 'a-b']);
  });

  it('asks right away when the holder quits', () => {
    const { engine } = makeChat('a-b');
    engine.emit(makeEvent({ Kind: '433', From: 'srv', Target: '*', Args: ['*', 'a-b'], Message: 'Nickname is already in use' }));
    engine.emit(makeEvent({ Kind: '001', From: 'srv', Target: 'a-b_', Message: 'Welcome' }));
    engine.emit(makeEvent({ Kind: 'QUIT', From: 'a-b', Message: 'Ping timeout' }));
    expect(engine.nickCalls).toEqual(['a-b']);
  });

  it("does nothing when we got the nick, and stops when the user picks another", () => {
    const { chat, engine } = makeChat('a-b');
    engine.emit(makeEvent({ Kind: '001', From: 'srv', Target: 'a-b', Message: 'Welcome' }));
    vi.advanceTimersByTime(60_000);
    expect(engine.nickCalls).toEqual([]);

    const second = makeChat('c-d');
    second.engine.emit(makeEvent({ Kind: '433', From: 'srv', Target: '*', Args: ['*', 'c-d'], Message: 'Nickname is already in use' }));
    second.engine.emit(makeEvent({ Kind: '001', From: 'srv', Target: 'c-d_', Message: 'Welcome' }));
    second.chat.changeNick('other');
    vi.advanceTimersByTime(60_000);
    expect(second.engine.nickCalls).toEqual(['other']);
    void chat;
  });
});

describe('ChatService — the nick the server (a bouncer) has, and the one the user picks', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function withChoice(nick: string): { chat: ChatService; engine: FakeServerSession; saved: string[] } {
    const engine = fakeSession();
    const saved: string[] = [];
    const chat = new ChatService(engine as unknown as ServerSession, nick, undefined, { nickChoice: { save: (n) => saved.push(n) } });
    chat.attach();
    return { chat, engine, saved };
  }

  it('takes the nick a bouncer welcomes us under, and never asks for the requested one back', () => {
    // The app signs in with its handle-derived nick; the bridge keeps the
    // connection on the nick the user picked before and says so.
    const { chat, engine, saved } = withChoice('TheLion-windows-');
    engine.emit(makeEvent({ Kind: '001', From: 'irc.example.org', Target: 'TheLion', Message: 'Welcome' }));
    engine.emit(makeEvent({ Kind: 'NICK', From: 'TheLion-windows-', Message: 'TheLion' }));
    expect(chat.getState().myNick).toBe('TheLion');
    vi.advanceTimersByTime(600_000);
    expect(engine.nickCalls).toEqual([]);
    // the bouncer's nick is this device's nick for the server now
    expect(saved).toEqual(['TheLion']);
  });

  it('remembers the nick the user changes to once the server takes it', () => {
    const { chat, engine, saved } = withChoice('me');
    engine.emit(makeEvent({ Kind: '001', From: 'srv', Target: 'me', Message: 'Welcome' }));
    chat.changeNick('TheLion');
    expect(engine.nickCalls).toEqual(['TheLion']);
    expect(saved).toEqual([]);
    engine.emit(makeEvent({ Kind: 'NICK', From: 'me', Message: 'TheLion' }));
    expect(saved).toEqual(['TheLion']);
    // a rename nobody asked for (services' Guest…) isn't the user's pick
    engine.emit(makeEvent({ Kind: 'NICK', From: 'TheLion', Message: 'Guest4242' }));
    expect(saved).toEqual(['TheLion']);
  });

  it('a /nick typed in the composer is remembered too', () => {
    const { chat, engine, saved } = withChoice('me');
    engine.emit(makeEvent({ Kind: '001', From: 'srv', Target: 'me', Message: 'Welcome' }));
    chat.input('/nick Lion');
    engine.emit(makeEvent({ Kind: 'NICK', From: 'me', Message: 'lion' }));
    expect(saved).toEqual(['lion']);
  });

  it("doesn't remember a nick the server refused", () => {
    const { chat, engine, saved } = withChoice('me');
    engine.emit(makeEvent({ Kind: '001', From: 'srv', Target: 'me', Message: 'Welcome' }));
    chat.changeNick('taken');
    engine.emit(makeEvent({ Kind: '433', From: 'srv', Target: 'me', Args: ['me', 'taken'], Message: 'Nickname is already in use' }));
    // our nick changing later (to something else) isn't that pick either
    engine.emit(makeEvent({ Kind: 'NICK', From: 'me', Message: 'taken' }));
    expect(saved).toEqual([]);
  });

  it('a rename following the Boson handle is not remembered', () => {
    const { chat, engine, saved } = withChoice('old-handle');
    engine.emit(makeEvent({ Kind: '001', From: 'srv', Target: 'old-handle', Message: 'Welcome' }));
    chat.changeNick('new-handle', { remember: false });
    engine.emit(makeEvent({ Kind: 'NICK', From: 'old-handle', Message: 'new-handle' }));
    expect(chat.getState().myNick).toBe('new-handle');
    expect(saved).toEqual([]);
  });

  it('still gets the nick back after an in-use fallback', () => {
    const { engine } = withChoice('a-b');
    engine.emit(makeEvent({ Kind: '433', From: 'srv', Target: '*', Args: ['*', 'a-b'], Message: 'Nickname is already in use' }));
    engine.emit(makeEvent({ Kind: '001', From: 'srv', Target: 'a-b_', Message: 'Welcome' }));
    vi.advanceTimersByTime(5_000);
    expect(engine.nickCalls).toEqual(['a-b']);
  });
});

// One Boson account on two phones, both attached to the same evrd bridge
// account: one upstream IRC connection, one nick. Device A changed it; device
// B, signing in for the first time, has no nick saved for the server.
describe('ChatService — a second device on a shared bouncer connection never renames it', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  type Choice = { saved: string[]; pending: Array<string | null> };
  function device(nick: string, deps: { bouncer?: boolean; pendingNick?: string } = {}): { chat: ChatService; engine: FakeServerSession } & Choice {
    const engine = fakeSession();
    const saved: string[] = [];
    const pending: Array<string | null> = [];
    const chat = new ChatService(engine as unknown as ServerSession, nick, undefined, {
      ...deps,
      nickChoice: { save: (n) => saved.push(n), pending: (n) => pending.push(n) },
    });
    chat.attach();
    return { chat, engine, saved, pending };
  }

  // What evrd's managed bridge sends a client attaching to a running
  // connection: 001 under the connection's nick, then its registration
  // nick renamed to it.
  function bridgeWelcome(engine: FakeServerSession, registeredAs: string, nick: string): void {
    engine.emit(makeEvent({ Kind: '001', From: 'irc.ircforever.org', Target: nick, Message: 'Welcome to the IRCForever IRC Network' }));
    engine.emit(makeEvent({ Kind: '004', From: 'irc.ircforever.org', Target: nick, Args: ['irc.ircforever.org', 'irc.ircforever.org'] }));
    engine.emit(makeEvent({ Kind: '422', From: 'irc.ircforever.org', Target: nick, Message: 'MOTD File is missing' }));
    engine.emit(makeEvent({ Kind: 'NICK', From: registeredAs, Message: nick }));
  }

  it('device A sets the nick, device B connects fresh: no NICK, the bridge nick is adopted and saved', () => {
    // Device A: /nick TheLion on the shared connection.
    const a = device('TheLion-windows');
    bridgeWelcome(a.engine, 'TheLion-windows', 'TheLion-windows');
    a.chat.input('/nick TheLion');
    expect(a.engine.nickCalls).toEqual(['TheLion']);
    a.engine.emit(makeEvent({ Kind: 'NICK', From: 'TheLion-windows', Message: 'TheLion' }));
    expect(a.saved).toEqual(['TheLion']);

    // Device B: nothing saved, so it registers with its handle default.
    const b = device('TheLion-windows');
    bridgeWelcome(b.engine, 'TheLion-windows', 'TheLion');
    // The other device's old nick going by (a QUIT, a NICK) is not ours to take.
    b.engine.emit(makeEvent({ Kind: 'NICK', From: 'TheLion-windows', Message: 'TheLion' }));
    b.engine.emit(makeEvent({ Kind: 'QUIT', From: 'TheLion-windows', Message: 'Quit' }));
    vi.advanceTimersByTime(30 * 60_000);
    expect(b.engine.nickCalls).toEqual([]);
    expect(b.chat.getState().myNick).toBe('TheLion');
    expect(b.saved).toEqual(['TheLion']);
    expect(b.chat.nickOwnedByServer()).toBe(true);
  });

  it('a bridge that welcomes under the registration nick, then renames to the shared one, is not fought', () => {
    // (the connection's nick arrives after the welcome: the upstream was
    // still registering when the client attached)
    const b = device('TheLion-windows');
    b.engine.emit(makeEvent({ Kind: '001', From: 'srv', Target: 'TheLion-windows', Message: 'Welcome' }));
    b.engine.emit(makeEvent({ Kind: 'NICK', From: 'TheLion-windows', Message: 'TheLion' }));
    b.engine.emit(makeEvent({ Kind: 'NICK', From: 'TheLion-windows', Message: 'TheLion' }));
    b.engine.emit(makeEvent({ Kind: 'QUIT', From: 'TheLion-windows', Message: 'Quit' }));
    vi.advanceTimersByTime(30 * 60_000);
    expect(b.engine.nickCalls).toEqual([]);
    expect(b.chat.getState().myNick).toBe('TheLion');
  });

  it("the saved nick doesn't override the bouncer's on a later connect: the bouncer wins and the copy is updated", () => {
    const b = device('TheLion', { bouncer: true });
    bridgeWelcome(b.engine, 'TheLion', 'Lion');
    vi.advanceTimersByTime(30 * 60_000);
    expect(b.engine.nickCalls).toEqual([]);
    expect(b.saved).toEqual(['Lion']);
  });

  it('another device renaming the shared connection is followed and saved', () => {
    const b = device('TheLion', { bouncer: true });
    bridgeWelcome(b.engine, 'TheLion', 'TheLion');
    b.engine.emit(makeEvent({ Kind: 'NICK', From: 'TheLion', Message: 'Lion' }));
    vi.advanceTimersByTime(30 * 60_000);
    expect(b.engine.nickCalls).toEqual([]);
    expect(b.saved).toEqual(['TheLion', 'Lion']);
  });

  it("a refused /nick doesn't leave the engine or the app asking again", () => {
    const b = device('TheLion', { bouncer: true });
    bridgeWelcome(b.engine, 'TheLion', 'TheLion');
    b.chat.changeNick('Taken');
    expect(b.pending).toEqual(['Taken']);
    b.engine.emit(makeEvent({ Kind: '433', From: 'srv', Target: 'TheLion', Args: ['TheLion', 'Taken'], Message: 'Nickname is already in use' }));
    expect(b.pending).toEqual(['Taken', null]);
    b.engine.emit(makeEvent({ Kind: 'QUIT', From: 'Taken', Message: 'Quit' }));
    vi.advanceTimersByTime(30 * 60_000);
    expect(b.engine.nickCalls).toEqual(['Taken']);
  });

  it("the user's change still unanswered when the link dropped is made on the next connection", () => {
    const b = device('Lion', { bouncer: true, pendingNick: 'Lion' });
    bridgeWelcome(b.engine, 'Lion', 'TheLion');
    expect(b.engine.nickCalls).toEqual(['Lion']);
    expect(b.saved).toEqual([]);
    b.engine.emit(makeEvent({ Kind: 'NICK', From: 'TheLion', Message: 'Lion' }));
    expect(b.saved).toEqual(['Lion']);
    vi.advanceTimersByTime(30 * 60_000);
    expect(b.engine.nickCalls).toEqual(['Lion']);
  });

  it('a soju.im/bouncer-networks bouncer owns the nick', () => {
    const b = device('me');
    b.engine.emit(makeEvent({ Kind: 'CAP', From: 'soju', Message: 'soju.im/bouncer-networks soju.im/bouncer-networks-notify' }));
    expect(b.chat.nickOwnedByServer()).toBe(true);
  });

  it('a direct server that welcomes us under the nick we asked for is not a bouncer', () => {
    const b = device('me');
    b.engine.emit(makeEvent({ Kind: '001', From: 'srv', Target: 'me', Message: 'Welcome' }));
    expect(b.chat.nickOwnedByServer()).toBe(false);
    expect(b.saved).toEqual([]);
  });
});

// The Join browser's channel list. It once stayed empty for a whole session
// when the single automatic LIST after connecting went missing; these pin
// how a request, its answer and a lost answer move the status.
describe('ChatService channel directory', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const dir = [{ name: '#general', userCount: 40, topic: 'chat' }, { name: '#dev', userCount: 3, topic: '' }];

  it('starts idle and empty', () => {
    const { chat } = makeChat();
    expect(chat.getState().channelDirectory).toEqual({ status: 'idle', entries: [], updatedAt: null });
  });

  it('requestChannelList sets loading and sends LIST', () => {
    const { chat, engine } = makeChat();
    chat.requestChannelList();
    expect(chat.getState().channelDirectory.status).toBe('loading');
    expect(engine.listCalls).toBe(1);
  });

  it('a channel-directory result sets ready with its entries', () => {
    vi.setSystemTime(new Date('2026-12-21T12:00:00Z'));
    const { chat, engine } = makeChat();
    chat.requestChannelList();
    engine.emitDirectory(dir);
    const d = chat.getState().channelDirectory;
    expect(d.status).toBe('ready');
    expect(d.entries.map((e) => e.name)).toEqual(['#general', '#dev']);
    expect(d.updatedAt).toBe(Date.parse('2026-12-21T12:00:00Z'));
  });

  it('an empty result is ready, not loading (the server lists no channels)', () => {
    const { chat, engine } = makeChat();
    chat.requestChannelList();
    engine.emitDirectory([]);
    expect(chat.getState().channelDirectory.status).toBe('ready');
    expect(chat.getState().channelDirectory.entries).toEqual([]);
  });

  it('an automatic (engine-initiated) result lands while idle', () => {
    const { chat, engine } = makeChat();
    engine.emitDirectory(dir);
    expect(chat.getState().channelDirectory.status).toBe('ready');
    expect(chat.getState().channelDirectory.entries).toHaveLength(2);
    expect(engine.listCalls).toBe(0);
  });

  it('no answer within the timeout goes back to idle, so Refresh works again', () => {
    const { chat, engine } = makeChat();
    chat.requestChannelList();
    vi.advanceTimersByTime(CHANNEL_LIST_TIMEOUT_MS - 1);
    expect(chat.getState().channelDirectory.status).toBe('loading');
    vi.advanceTimersByTime(1);
    expect(chat.getState().channelDirectory.status).toBe('idle');
    chat.requestChannelList();
    expect(chat.getState().channelDirectory.status).toBe('loading');
    expect(engine.listCalls).toBe(2);
  });

  it('a timed-out refresh keeps the list it had and goes back to ready', () => {
    const { chat, engine } = makeChat();
    engine.emitDirectory(dir);
    chat.requestChannelList();
    vi.advanceTimersByTime(CHANNEL_LIST_TIMEOUT_MS);
    const d = chat.getState().channelDirectory;
    expect(d.status).toBe('ready');
    expect(d.entries).toHaveLength(2);
  });

  it('covers the engine retry after a throttled LIST (75s, not 60s)', () => {
    expect(CHANNEL_LIST_TIMEOUT_MS).toBeGreaterThan(65_000);
  });

  it('a result clears the timeout, so a later expiry does not touch a newer request', () => {
    const { chat, engine } = makeChat();
    chat.requestChannelList();
    vi.advanceTimersByTime(CHANNEL_LIST_TIMEOUT_MS - 1_000);
    engine.emitDirectory(dir);
    // A second request starts its own full window.
    chat.requestChannelList();
    vi.advanceTimersByTime(2_000);
    expect(chat.getState().channelDirectory.status).toBe('loading');
    vi.advanceTimersByTime(CHANNEL_LIST_TIMEOUT_MS);
    expect(chat.getState().channelDirectory.status).toBe('ready');
  });

  // Opening the Join dialog right after connecting used to send a second
  // LIST on top of the engine's automatic one; the extra line held the
  // first typing notice in the send queue until it went stale.
  it('just after the welcome it waits for the automatic LIST instead of sending one', () => {
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({ Kind: '001', From: 'srv', Target: 'me', Message: 'Welcome' }));
    vi.advanceTimersByTime(AUTO_LIST_GRACE_MS - 1_000);
    chat.requestChannelList();
    expect(chat.getState().channelDirectory.status).toBe('loading');
    expect(engine.listCalls).toBe(0);
    engine.emitDirectory(dir);
    expect(chat.getState().channelDirectory.status).toBe('ready');
  });

  it('waiting on the automatic LIST still times out', () => {
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({ Kind: '001', From: 'srv', Target: 'me', Message: 'Welcome' }));
    chat.requestChannelList();
    vi.advanceTimersByTime(CHANNEL_LIST_TIMEOUT_MS);
    expect(chat.getState().channelDirectory.status).toBe('idle');
    chat.requestChannelList();
    expect(engine.listCalls).toBe(1);
  });

  it('sends LIST once the welcome is older than the grace, or a list already came', () => {
    const { chat, engine } = makeChat();
    engine.emit(makeEvent({ Kind: '001', From: 'srv', Target: 'me', Message: 'Welcome' }));
    engine.emitDirectory(dir);
    chat.requestChannelList();
    expect(engine.listCalls).toBe(1);
    const second = makeChat();
    second.engine.emit(makeEvent({ Kind: '001', From: 'srv', Target: 'me', Message: 'Welcome' }));
    vi.advanceTimersByTime(AUTO_LIST_GRACE_MS);
    second.chat.requestChannelList();
    expect(second.engine.listCalls).toBe(1);
  });

  it('detach clears the timeout', () => {
    const { chat } = makeChat();
    chat.requestChannelList();
    chat.detach();
    vi.advanceTimersByTime(CHANNEL_LIST_TIMEOUT_MS);
    // Left as it was: nothing fired into the detached service.
    expect(chat.getState().channelDirectory.status).toBe('loading');
  });
});
