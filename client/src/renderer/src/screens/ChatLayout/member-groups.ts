// The member list's order (pure; UserPanel does the DOM): members grouped by
// channel status (founders first, plain members last), A→Z within a group,
// flattened into rows (a header per group, then its members) for the
// windowed list.
//
// A big channel's list changes a member at a time (a join, a part, a quit,
// a nick change, a +v) or not at all in order (someone went away, spoke):
// so each update starts from the previous order, keeps every member whose
// nick and status are the same (refreshing their record), and inserts only
// the new or changed ones, instead of sorting the whole channel again.

import type { ChatMember, MemberPrefix } from '../../modules/chat';

// One collator for every comparison: String.prototype.localeCompare builds
// (or looks up) one per call, which a 1000-member sort pays ~10 000 times.
// Same order localeCompare gave (default locale and options).
const collator = new Intl.Collator();

export function compareNicks(a: string, b: string): number {
  // Two nicks the collator ties (different Unicode forms of the same text)
  // still get one order.
  return collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}

export const MEMBER_GROUPS: readonly { label: string; prefix: MemberPrefix }[] = [
  { label: 'Founders', prefix: '~' },
  { label: 'Admins', prefix: '&' },
  { label: 'Operators', prefix: '@' },
  { label: 'Half-ops', prefix: '%' },
  { label: 'Voiced', prefix: '+' },
  { label: 'Members', prefix: '' },
];

const RANK: Record<MemberPrefix, number> = { '~': 0, '&': 1, '@': 2, '%': 3, '+': 4, '': 5 };

const byGroupThenNick = (a: ChatMember, b: ChatMember): number =>
  RANK[a.prefix] - RANK[b.prefix] || compareNicks(a.nick, b.nick);

export interface GroupHeaderRow {
  kind: 'header';
  label: string;
  prefix: MemberPrefix;
  count: number;
  // The list's first group (no gap above it).
  first: boolean;
}

export type MemberListRow = GroupHeaderRow | ChatMember;

export const isHeaderRow = (row: MemberListRow): row is GroupHeaderRow => 'kind' in row && row.kind === 'header';

// Row keys: a member's is their nick; a header's starts with a space, which
// no nick has. The first header's differs from the others' (it is shorter:
// no gap above it).
export function headerKey(prefix: MemberPrefix, first: boolean): string {
  return `${first ? ' f' : ' g'}${prefix}`;
}

export interface MemberIndex {
  // The channel's members array this was built from.
  readonly source: readonly ChatMember[];
  // Grouped and sorted.
  readonly sorted: readonly ChatMember[];
  readonly byNick: ReadonlyMap<string, ChatMember>;
  // Headers and members, in display order, and their keys.
  readonly rows: readonly MemberListRow[];
  readonly keys: readonly string[];
}

// Past this many new or changed members (a NAMES reply, another channel),
// sorting the lot beats inserting one at a time.
const INSERT_MAX = 64;

// The index for `members`, from `prev` (the last one built, for any
// channel) when there is one.
export function indexMembers(members: readonly ChatMember[], prev?: MemberIndex | null): MemberIndex {
  if (prev && prev.source === members) return prev;
  const byNick = new Map<string, ChatMember>();
  for (const m of members) byNick.set(m.nick, m);

  let sorted: ChatMember[] | null = null;
  if (prev) {
    const kept: ChatMember[] = [];
    for (const p of prev.sorted) {
      const now = byNick.get(p.nick);
      if (now && now.prefix === p.prefix) kept.push(now);
    }
    const added: ChatMember[] = [];
    for (const m of members) {
      const p = prev.byNick.get(m.nick);
      if (!p || p.prefix !== m.prefix) added.push(m);
    }
    // (A nick listed twice upsets the count: sort from scratch.)
    if (added.length <= INSERT_MAX && kept.length + added.length === byNick.size) {
      for (const m of added) kept.splice(insertionPoint(kept, m), 0, m);
      sorted = kept;
    }
  }
  sorted ??= Array.from(byNick.values()).sort(byGroupThenNick);

  const rows: MemberListRow[] = [];
  const keys: string[] = [];
  let header: GroupHeaderRow | null = null;
  for (const m of sorted) {
    if (!header || header.prefix !== m.prefix) {
      const first: boolean = header === null;
      header = { kind: 'header', label: labelOf(m.prefix), prefix: m.prefix, count: 0, first };
      rows.push(header);
      keys.push(headerKey(m.prefix, first));
    }
    header.count++;
    rows.push(m);
    keys.push(m.nick);
  }
  return { source: members, sorted, byNick, rows, keys };
}

function insertionPoint(sorted: readonly ChatMember[], m: ChatMember): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (byGroupThenNick(sorted[mid]!, m) <= 0) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function labelOf(prefix: MemberPrefix): string {
  return MEMBER_GROUPS[RANK[prefix]]!.label;
}
