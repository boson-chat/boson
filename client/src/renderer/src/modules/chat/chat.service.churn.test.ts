import { describe, it, expect } from 'vitest';
import { ChatService } from './chat.service';
import type { EventListener, IrcEvent, ServerSession } from '../engine';
import { MemoryChatHistoryStore } from '../history/memory-chat-history.store';

// Joins, parts, quits and nick changes in big channels: each touches only
// the channels the nick is in (an untouched channel keeps its member list,
// the very same array, so nothing downstream re-sorts it), and a quit line
// is kept within the conversation's cap like every other line.

function makeChat(persistence?: ConstructorParameters<typeof ChatService>[2]) {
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
  const chat = new ChatService(session as unknown as ServerSession, 'me', persistence);
  chat.attach();
  const emit = (e: Partial<IrcEvent>): void => listener?.({ Kind: '', From: '', Target: '', Message: '', Raw: '', ...e });
  const channel = (name: string) => chat.getState().channels.find((c) => c.name.toLowerCase() === name.toLowerCase())!;
  const joinWith = (name: string, names: string): void => {
    emit({ Kind: 'JOIN', From: 'me', Target: name });
    emit({ Kind: '353', Target: name, Message: names });
    emit({ Kind: '366', Target: name });
  };
  return { chat, emit, channel, joinWith };
}

describe('member churn touches only the channels the nick is in', () => {
  it('QUIT: a channel without the nick keeps its member list and gets no line', () => {
    const { emit, channel, joinWith } = makeChat();
    joinWith('#a', 'me alice bob');
    joinWith('#b', 'me bob carol');
    const bBefore = channel('#b').members;
    const bLines = channel('#b').messages;
    emit({ Kind: 'QUIT', From: 'alice', Message: 'bye' });
    expect(channel('#a').members.map((m) => m.nick)).toEqual(['me', 'bob']);
    expect(channel('#a').messages.at(-1)).toMatchObject({ kind: 'quit', from: 'alice', text: 'alice quit (bye)' });
    expect(channel('#b').members).toBe(bBefore);
    expect(channel('#b').messages).toBe(bLines);
  });

  it('QUIT from a nick in several channels: removed from each, a line in each', () => {
    const { emit, channel, joinWith } = makeChat();
    joinWith('#a', 'me bob');
    joinWith('#b', 'me @bob');
    joinWith('#c', 'me carol');
    const cBefore = channel('#c').members;
    emit({ Kind: 'QUIT', From: 'bob', Message: '' });
    for (const name of ['#a', '#b']) {
      expect(channel(name).members.some((m) => m.nick === 'bob')).toBe(false);
      expect(channel(name).messages.filter((m) => m.kind === 'quit')).toHaveLength(1);
    }
    expect(channel('#c').members).toBe(cBefore);
  });

  it('NICK: only the channels with the nick get a new member list', () => {
    const { emit, channel, joinWith } = makeChat();
    joinWith('#a', 'me +alice');
    joinWith('#b', 'me bob');
    const bBefore = channel('#b').members;
    emit({ Kind: 'NICK', From: 'alice', Message: 'alice_' });
    expect(channel('#a').members).toEqual([{ nick: 'me', prefix: '' }, { nick: 'alice_', prefix: '+' }]);
    expect(channel('#b').members).toBe(bBefore);
  });

  it('PART by someone not in the list leaves the list as it is', () => {
    const { emit, channel, joinWith } = makeChat();
    joinWith('#a', 'me bob');
    const before = channel('#a').members;
    emit({ Kind: 'PART', From: 'ghost', Target: '#a' });
    expect(channel('#a').members).toBe(before);
    emit({ Kind: 'PART', From: 'bob', Target: '#a' });
    expect(channel('#a').members.map((m) => m.nick)).toEqual(['me']);
  });
});

describe('QUIT lines', () => {
  it('are kept within the in-memory cap', () => {
    const { emit, channel, joinWith } = makeChat();
    joinWith('#a', 'me alice bob');
    for (let i = 0; i < 1500; i++) emit({ Kind: 'PRIVMSG', From: 'bob', Target: '#a', Message: `line ${i}` });
    const before = channel('#a').messages.length;
    emit({ Kind: 'QUIT', From: 'alice', Message: 'bye' });
    const after = channel('#a').messages;
    expect(after.length).toBe(before);
    expect(after.at(-1)).toMatchObject({ kind: 'quit', from: 'alice' });
  });

  it('are stored under the channel key (lowercased), as every other line', async () => {
    const history = new MemoryChatHistoryStore();
    const scope = { userId: 'u1', serverId: 's1' };
    const { emit, joinWith } = makeChat({ history, scope });
    joinWith('#Lobby', 'me alice');
    emit({ Kind: 'QUIT', From: 'alice', Message: 'bye' });
    await new Promise((r) => setTimeout(r, 0));
    const stored = await history.load({ ...scope, channel: '#lobby' });
    expect(stored.some((m) => m.kind === 'quit' && m.from === 'alice')).toBe(true);
  });
});

// The member list keeps a row while the member record and the channel's
// array are the same objects: away and back must come as new ones (an
// edit in place left "away" on screen after the member came back).
describe('away status reaches the member list', () => {
  it('AWAY and back: new member records in new arrays, only where the nick is', () => {
    const { emit, channel, joinWith } = makeChat();
    joinWith('#a', 'me alice');
    joinWith('#b', 'me bob');
    const bBefore = channel('#b').members;

    const a0 = channel('#a').members;
    const alice0 = a0.find((m) => m.nick === 'alice')!;
    emit({ Kind: 'AWAY', From: 'alice', Message: 'lunch' });
    const a1 = channel('#a').members;
    const alice1 = a1.find((m) => m.nick === 'alice')!;
    expect(alice1.awayMessage).toBe('lunch');
    expect(a1).not.toBe(a0);
    expect(alice1).not.toBe(alice0);
    expect(alice0.awayMessage).toBeUndefined(); // the old record is untouched

    emit({ Kind: 'AWAY', From: 'alice', Message: '' });
    const a2 = channel('#a').members;
    const alice2 = a2.find((m) => m.nick === 'alice')!;
    expect(alice2.awayMessage).toBeNull();
    expect(a2).not.toBe(a1);
    expect(alice2).not.toBe(alice1);

    expect(channel('#b').members).toBe(bBefore);
  });

  it('301 (RPL_AWAY) sets the message the same way; unchanged is a no-op', () => {
    const { emit, channel, joinWith } = makeChat();
    joinWith('#a', 'me alice');
    // Args[0] is the away nick in this client's events.
    emit({ Kind: '301', Args: ['alice'], Message: 'brb' });
    const a1 = channel('#a').members;
    expect(a1.find((m) => m.nick === 'alice')!.awayMessage).toBe('brb');
    emit({ Kind: '301', Args: ['alice'], Message: 'brb' });
    expect(channel('#a').members).toBe(a1);
  });
});
