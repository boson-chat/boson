import { describe, it, expect } from 'vitest';
import type { ChatMember, MemberPrefix } from '../../modules/chat';
import { compareNicks, indexMembers, isHeaderRow, type MemberIndex } from './member-groups';

const m = (nick: string, prefix: MemberPrefix = '', extra: Partial<ChatMember> = {}): ChatMember => ({ nick, prefix, ...extra });

// The rows as text: "# Label n" for a header, the nick for a member.
const show = (ix: MemberIndex): string[] =>
  ix.rows.map((r) => (isHeaderRow(r) ? `# ${r.label} ${r.count}` : r.nick));

// What sorting from scratch gives (the reference the incremental path must match).
const fresh = (members: ChatMember[]): string[] => show(indexMembers(members));

describe('indexMembers', () => {
  it('groups by status (founders → members) and sorts A→Z within each, case-insensitively', () => {
    const ix = indexMembers([
      m('zed'), m('Bob', '@'), m('alice', '@'), m('root', '~'), m('carol', '+'), m('Dave', '%'), m('admin', '&'), m('Aaron'), m('bea'),
    ]);
    expect(show(ix)).toEqual([
      '# Founders 1', 'root',
      '# Admins 1', 'admin',
      '# Operators 2', 'alice', 'Bob',
      '# Half-ops 1', 'Dave',
      '# Voiced 1', 'carol',
      '# Members 3', 'Aaron', 'bea', 'zed',
    ]);
  });

  it('marks only the first group as first, and keys rows (headers apart from nicks)', () => {
    const ix = indexMembers([m('a', '@'), m('b')]);
    const headers = ix.rows.filter(isHeaderRow);
    expect(headers.map((h) => h.first)).toEqual([true, false]);
    expect(ix.keys).toEqual([' f@', 'a', ' g', 'b']);
  });

  it('sorts as localeCompare did, with one order for every pair', () => {
    const nicks = ['b', 'B', 'a', 'A', '_x', '[x]', 'x1', 'x10', 'x2', 'Ünal', 'Uwe', 'zz'];
    const want = [...nicks].sort((a, b) => a.localeCompare(b));
    expect([...nicks].sort(compareNicks)).toEqual(want);
    expect(compareNicks('é', 'é')).not.toBe(0);
  });

  it('returns the same index for the same members array', () => {
    const members = [m('a'), m('b')];
    const ix = indexMembers(members);
    expect(indexMembers(members, ix)).toBe(ix);
  });

  it('updates from the previous order: joins, parts, renames, status changes', () => {
    const base = Array.from({ length: 300 }, (_, i) => m(`user${i}`, i % 50 === 0 ? '@' : i % 7 === 0 ? '+' : ''));
    let ix = indexMembers(base);
    let cur = base;
    const step = (next: ChatMember[]): void => {
      ix = indexMembers(next, ix);
      cur = next;
      expect(show(ix)).toEqual(fresh(next));
    };
    step([...cur, m('Zelda'), m('aardvark', '+')]);                 // joins
    step(cur.filter((x) => x.nick !== 'user3' && x.nick !== 'user0')); // a part, an op quits
    step(cur.map((x) => (x.nick === 'user5' ? { ...x, nick: 'Alpha' } : x))); // nick change
    step(cur.map((x) => (x.nick === 'user8' ? { ...x, prefix: '@' } : x)));   // +o
    step(cur.map((x) => (x.nick === 'user50' ? { ...x, prefix: '' } : x)));   // -o
    step(cur.map((x) => (x.nick === 'user9' ? { ...x, awayMessage: 'brb' } : x))); // away: same order, new record
    expect(ix.byNick.get('user9')!.awayMessage).toBe('brb');
    expect(ix.rows.find((r) => !isHeaderRow(r) && r.nick === 'user9')).toBe(ix.byNick.get('user9'));
    step(Array.from({ length: 200 }, (_, i) => m(`other${i}`, i % 3 === 0 ? '+' : ''))); // another channel
    step([]);
  });

  it('copes with a nick listed twice', () => {
    const ix = indexMembers([m('a'), m('b')]);
    // (The service never lists a nick twice; if it did, the later record wins.)
    const next = indexMembers([m('a'), m('b'), m('b', '@')], ix);
    expect(show(next)).toEqual(['# Operators 1', 'b', '# Members 1', 'a']);
  });
});
