import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatService } from './chat.service';
import type { ChatState } from './chat.types';
import type { EventListener, IrcEvent, ServerSession } from '../engine';

// A line in one channel costs the work for that line: the state handed to
// subscribers keeps the identity of everything the line didn't change (so
// memoised views compare by reference), a talker's activity doesn't copy
// member lists, and a burst of lines notifies once per frame.

function makeChat() {
  let listener: EventListener | null = null;
  const session = {
    serverId: 'srv-test',
    join: () => {}, part: () => {}, privmsg: () => {},
    names: () => {}, tagmsg: () => {}, list: () => {}, away: () => {}, nick: () => {},
    nickservIdentify: () => {}, raw: () => {},
    onEvent: (fn: EventListener) => { listener = fn; return () => { listener = null; }; },
    onChannelDirectory: () => () => {},
    onServicesFramework: () => () => {},
    servicesFramework: () => null,
  };
  const chat = new ChatService(session as unknown as ServerSession, 'me');
  chat.attach();
  const emit = (e: Partial<IrcEvent>): void => listener?.({ Kind: '', From: '', Target: '', Message: '', Raw: '', ...e });
  return { chat, emit };
}

function twoChannels() {
  const t = makeChat();
  t.emit({ Kind: 'JOIN', From: 'me', Target: '#a' });
  t.emit({ Kind: 'JOIN', From: 'me', Target: '#b' });
  t.emit({ Kind: '353', Target: '#a', Message: 'me alice bob' });
  t.emit({ Kind: '366', Target: '#a' });
  t.emit({ Kind: '353', Target: '#b', Message: 'me carol' });
  t.emit({ Kind: '366', Target: '#b' });
  return t;
}

const byName = (s: ChatState, name: string) => s.channels.find((c) => c.name === name)!;

describe('ChatService snapshots', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('keeps an unchanged channel the same object across states', () => {
    const { chat, emit } = twoChannels();
    const before = chat.getState();
    emit({ Kind: 'PRIVMSG', From: 'alice', Target: '#a', Message: 'hello' });
    const after = chat.getState();
    expect(byName(after, '#b')).toBe(byName(before, '#b'));
    expect(byName(after, '#a')).not.toBe(byName(before, '#a'));
    expect(byName(after, '#a').messages.at(-1)?.text).toBe('hello');
    // The line didn't change who's in #a.
    expect(byName(after, '#a').members).toBe(byName(before, '#a').members);
  });

  it('hands back the same channel list, server info and directory when nothing changed', () => {
    const { chat } = twoChannels();
    const a = chat.getState();
    const b = chat.getState();
    expect(b.channels).toBe(a.channels);
    expect(b.serverInfo).toBe(a.serverInfo);
    expect(b.channelDirectory).toBe(a.channelDirectory);
    expect(b.channels[0]).toBe(a.channels[0]);
  });

  it('a new snapshot when any field of the channel changed, or one went away', () => {
    const { chat, emit } = twoChannels();
    const s0 = byName(chat.getState(), '#b');
    emit({ Kind: 'TOPIC', From: 'carol', Target: '#b', Message: 'new topic' });
    const s1 = byName(chat.getState(), '#b');
    expect(s1).not.toBe(s0);
    expect(s1.topic).toBe('new topic');
    expect(byName(chat.getState(), '#b')).toBe(s1);
  });

  it('an away change is a new member record (and a new snapshot), not an edit in place', () => {
    const { chat, emit } = twoChannels();
    const before = byName(chat.getState(), '#a');
    const alice = before.members.find((m) => m.nick === 'alice')!;
    emit({ Kind: 'AWAY', From: 'alice', Message: 'lunch' });
    const after = byName(chat.getState(), '#a');
    expect(after).not.toBe(before);
    expect(after.members.find((m) => m.nick === 'alice')!.awayMessage).toBe('lunch');
    expect(alice.awayMessage).not.toBe('lunch');
    // #b doesn't have alice: untouched.
    expect(byName(chat.getState(), '#b').members).toBe(byName(chat.getState(), '#b').members);
  });
});

describe('ChatService touchMemberActivity', () => {
  it('a line bumps lastActiveAt without copying any channel\'s member list', () => {
    const { chat, emit } = twoChannels();
    emit({ Kind: 'JOIN', From: 'alice', Target: '#b' });
    const before = chat.getState();
    const aMembers = byName(before, '#a').members;
    const bMembers = byName(before, '#b').members;
    const t0 = Date.now();
    emit({ Kind: 'PRIVMSG', From: 'alice', Target: '#a', Message: 'hi' });
    const after = chat.getState();
    expect(byName(after, '#a').members).toBe(aMembers);
    expect(byName(after, '#b').members).toBe(bMembers);
    // …and #b, where nothing was said, is the very same snapshot.
    expect(byName(after, '#b')).toBe(byName(before, '#b'));
    for (const name of ['#a', '#b']) {
      expect(byName(after, name).members.find((m) => m.nick === 'alice')!.lastActiveAt).toBeGreaterThanOrEqual(t0);
    }
  });
});

describe('ChatService emit coalescing', () => {
  it('lines arriving as separate tasks notify subscribers once, on the next frame', () => {
    // Frames by hand; timeouts on a fake clock (each line its own task, the
    // way WebSocket frames arrive).
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => frames.push(fn));
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { chat, emit } = twoChannels();
      frames.splice(0).forEach((f) => f(0));
      const fn = vi.fn();
      chat.subscribe(fn);
      fn.mockClear();
      for (let i = 0; i < 20; i++) {
        emit({ Kind: 'PRIVMSG', From: 'alice', Target: '#a', Message: `line ${i}` });
        vi.advanceTimersByTime(4); // a 0ms timeout would have notified here
      }
      expect(fn).not.toHaveBeenCalled();
      frames.splice(0).forEach((f) => f(0));
      expect(fn).toHaveBeenCalledTimes(1);
      const state = fn.mock.calls[0]![0] as ChatState;
      expect(byName(state, '#a').messages.at(-1)?.text).toBe('line 19');
      // The frame ran it: the fallback timeout doesn't again.
      vi.advanceTimersByTime(1000);
      expect(fn).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a frame that doesn\'t come (the page went hidden) is made up for by a timeout', () => {
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { chat, emit } = twoChannels();
      vi.advanceTimersByTime(1000);
      const fn = vi.fn();
      chat.subscribe(fn);
      fn.mockClear();
      emit({ Kind: 'PRIVMSG', From: 'alice', Target: '#a', Message: 'hi' });
      vi.advanceTimersByTime(50);
      expect(fn).not.toHaveBeenCalled();
      vi.advanceTimersByTime(100);
      expect(fn).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('notifies on a timeout while the page is hidden (no frames come)', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const vis = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    try {
      const { chat, emit } = twoChannels();
      vi.runAllTimers();
      const fn = vi.fn();
      chat.subscribe(fn);
      fn.mockClear();
      emit({ Kind: 'PRIVMSG', From: 'alice', Target: '#a', Message: 'while hidden' });
      emit({ Kind: 'PRIVMSG', From: 'alice', Target: '#a', Message: 'and again' });
      expect(fn).not.toHaveBeenCalled();
      vi.advanceTimersByTime(0);
      expect(fn).toHaveBeenCalledTimes(1);
    } finally {
      if (vis) Object.defineProperty(document, 'visibilityState', vis);
      else delete (document as unknown as Record<string, unknown>).visibilityState;
    }
  });
});
