import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { createPortal, memo } from 'preact/compat';
import type { JSX } from 'preact';
import { AtomLoader, Button, EmptyState, ListRow, StatusDot } from '@boson/shared';
import { ArrowLeft } from 'lucide-preact';
import type { ChatChannel, ChatMember } from '../../modules/chat';
import { Avatar } from '../../shared/Avatar/Avatar';
import { NickContextMenu } from './NickContextMenu';
import { NickSheet } from './NickSheet';
import { NickProfileCard, RoleBadge, anchorOf, memberActivity, prefixClass, primaryRows, profileRows, useFitInWindow, type ProfileAnchor } from './nick-profile';
import { isNarrow, useNarrow } from '../../shared/narrow';
import { buildNickContextActions, type NickActions } from './nick-actions';
import { indexMembers, isHeaderRow, type MemberIndex } from './member-groups';
import { Layout, type RowHeights } from './virtual-list';
import './UserPanel.css';

export type { NickActions };

interface UserPanelProps {
  channel: ChatChannel | null;
  /** Phone layout: the member list is its own pane; this returns to the chat. */
  onBack?: () => void;
  /** Optional callbacks the right-click context menu binds to. When all
   *  are absent the menu is suppressed (right-click falls back to native
   *  browser behaviour). */
  nickActions?: NickActions;
  /** Resolve a nick to its profile-image URL (Boson members). Returns
   *  undefined for non-members → the nick-colored initial fallback. */
  avatarFor?: (nick: string) => string | undefined;
  /** User-set width (px) from the drag handle; falls back to the CSS default. */
  width?: number;
}

// Coordinates captured from mouseenter on a member row so the portal-
// rendered hover card can sit next to that exact row. We hold a snapshot
// of the row's bounding rect rather than a DOM ref so React/Preact owns
// the lifecycle and we don't need to re-measure on every render.
interface HoverState {
  member: ChatMember;
  rowTop: number;     // viewport-relative top of the hovered row
  rowLeft: number;    // viewport-relative left of the hovered row
}

// Discord-style: members grouped by role with a small header per group.
// Hover tooltip carries role + activity data. Right-click context menu
// (whois / PM / ignore) is wired separately when onContextNick is set.
// Open-delay for the hover card. Short enough that an intentional
// hover lands instantly to the eye, long enough that a mouse just
// passing through a row doesn't flash a card.
const HOVER_OPEN_DELAY_MS = 150;

// Only channels have members; a DM (a person, a service, ~server) has none to load.
const isChannelName = (name: string): boolean => name.startsWith('#') || name.startsWith('&');

const NO_MEMBERS: readonly ChatMember[] = [];

// ---- the windowed list ----
//
// A big channel has a thousand members or more; only the rows in (and just
// around) the viewport are in the DOM, with spacers standing in for the
// rest (virtual-list.ts does the math, as for the message list). Rows come
// in three fixed heights: a member, the first group's header, and a later
// group's header (with the gap above it). Each is measured off a rendered
// one (the defaults are what the CSS gives, for the first paint).

// Rendered beyond each edge of the viewport, in px.
const OVERSCAN = 320;

interface RowSizes { row: number; head: number; gapHead: number }

const DEFAULT_SIZES: Record<'md' | 'lg', RowSizes> = {
  md: { row: 32, head: 26, gapHead: 38 },
  lg: { row: 44, head: 26, gapHead: 38 },
};

function rowHeights(sizes: RowSizes): RowHeights {
  return {
    get: (key) => (key.startsWith(' f') ? sizes.head : key.startsWith(' g') ? sizes.gapHead : sizes.row),
    estimate: () => sizes.row,
  };
}

// What a member row does, bound once per panel (a row gets the same object
// every render, so an unchanged member's row isn't rendered again).
interface RowHandlers {
  click(e: MouseEvent, m: ChatMember): void;
  enter(e: MouseEvent, m: ChatMember): void;
  leave(m: ChatMember): void;
  context(e: MouseEvent, m: ChatMember): void;
}

export function UserPanel({ channel, nickActions, avatarFor, width, onBack }: UserPanelProps) {
  const [hover, setHover] = useState<HoverState | null>(null);
  const [menu, setMenu] = useState<{ nick: string; x: number; y: number } | null>(null);
  // A click opens the nick's profile: a card beside the list, or on a
  // phone the nick sheet (in place of hover + menu).
  const [sheet, setSheet] = useState<string | null>(null);
  const [card, setCard] = useState<{ nick: string; anchor: ProfileAnchor } | null>(null);
  const cardOpen = useRef(false);
  cardOpen.current = card !== null;
  // Debounce the hover-card open: we capture the row's bounding box on
  // mouseenter (which has to happen synchronously while the event still
  // owns the element) but defer flipping the state until the cursor has
  // dwelled for HOVER_OPEN_DELAY_MS. mouseleave clears the timer so
  // moving through rows doesn't flash a card.
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelPendingOpen = () => {
    if (openTimer.current !== null) {
      clearTimeout(openTimer.current);
      openTimer.current = null;
    }
  };

  const handlers = useMemo<RowHandlers>(() => ({
    click: (e, m) => {
      if (isNarrow()) { setSheet(m.nick); return; }
      cancelPendingOpen();
      setHover(null);
      setCard({ nick: m.nick, anchor: anchorOf(e.currentTarget as Element) });
    },
    enter: (e, m) => {
      // A tap on a phone emulates mouseenter; the sheet covers it.
      if (isNarrow() || cardOpen.current) return;
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const snapshot: HoverState = { member: m, rowTop: r.top, rowLeft: r.left };
      cancelPendingOpen();
      openTimer.current = setTimeout(() => {
        setHover(snapshot);
        openTimer.current = null;
      }, HOVER_OPEN_DELAY_MS);
    },
    leave: (m) => {
      cancelPendingOpen();
      setHover((prev) => (prev && prev.member.nick === m.nick ? null : prev));
    },
    context: (e, m) => {
      e.preventDefault();
      if (isNarrow()) return;
      setMenu({ nick: m.nick, x: e.clientX, y: e.clientY });
    },
  }), []);

  // Grouped and sorted, updated from the last order (member-groups.ts):
  // only when the members array itself changes, not on every snapshot.
  const members = channel?.members ?? NO_MEMBERS;
  const lastIndex = useRef<MemberIndex | null>(null);
  const index = useMemo(() => (lastIndex.current = indexMembers(members, lastIndex.current)), [members]);

  const narrow = useNarrow();
  const size = narrow ? 'lg' : 'md';
  const total = channel?.members.length ?? 0;

  // Measured per row size (md ↔ lg: the phone layout's bigger rows).
  const [measured, setMeasured] = useState<Partial<Record<'md' | 'lg', RowSizes>>>({});
  const sizes = measured[size] ?? DEFAULT_SIZES[size];
  const heights = useMemo(() => rowHeights(sizes), [sizes]);
  const layout = useMemo(() => new Layout(index.keys, heights), [index, heights]);

  // The viewport: the list's scrollTop (from the first row's top) and
  // height. Kept only as precise as the rows it puts in the DOM.
  const listRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const [port, setPort] = useState({ top: 0, height: 0 });
  const viewport = port.height || (typeof window !== 'undefined' ? window.innerHeight : 800);
  const { start, end } = layout.range(port.top, viewport, OVERSCAN);
  const shown = useRef({ start, end, layout });
  shown.current = { start, end, layout };

  const sync = () => {
    const list = listRef.current;
    if (!list) return;
    const rowsTop = rowsRef.current?.offsetTop ?? 0;
    const top = Math.max(0, list.scrollTop - rowsTop);
    const height = list.clientHeight;
    const cur = shown.current;
    const next = cur.layout.range(top, height || viewport, OVERSCAN);
    if (next.start !== cur.start || next.end !== cur.end || (height > 0 && port.height === 0)) {
      setPort({ top, height });
    }
  };
  const syncRef = useRef(sync);
  syncRef.current = sync;

  const onScroll = () => {
    // The hovered row may scroll out (and out of the DOM, so no mouseleave).
    cancelPendingOpen();
    setHover(null);
    syncRef.current();
  };

  // New rows, a new channel (the browser clamps scrollTop to what's left),
  // or the panel resized: what's in view may have changed.
  useLayoutEffect(() => { syncRef.current(); }, [layout]);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => syncRef.current());
    ro.observe(list);
    return () => ro.disconnect();
  }, []);

  // Measure the row heights off rendered rows (once they differ from what
  // the layout assumed: the first render, a font that loaded, md ↔ lg).
  useLayoutEffect(() => {
    const rows = rowsRef.current;
    if (!rows) return;
    const h = (sel: string): number => (rows.querySelector(sel) as HTMLElement | null)?.offsetHeight ?? 0;
    const row = h('.user-panel-item');
    const head = h('.user-panel-group-header-first');
    const gapHead = h('.user-panel-group-header-gap');
    const next = {
      row: row > 0 ? row : sizes.row,
      head: head > 0 ? head : sizes.head,
      gapHead: gapHead > 0 ? gapHead : sizes.gapHead,
    };
    if (next.row !== sizes.row || next.head !== sizes.head || next.gapHead !== sizes.gapHead) setMeasured((m) => ({ ...m, [size]: next }));
  });

  const topPad = layout.offsetOf(start);
  const bottomPad = layout.total - layout.offsetOf(end);
  const visible: JSX.Element[] = [];
  for (let i = start; i < end; i++) {
    const row = index.rows[i]!;
    const key = index.keys[i]!;
    visible.push(isHeaderRow(row)
      ? <GroupHeader key={key} label={row.label} count={row.count} first={row.first} />
      : <MemberRow key={key} member={row} size={size} avatarUrl={avatarFor?.(row.nick)} handlers={handlers} />);
  }

  return (
    <aside class="user-panel" aria-label="Members" style={width ? { width: `${width}px` } : undefined}>
      <div class="user-panel-header">
        {onBack && (
          <Button variant="ghost" size="lg" class="chat-pane-back" onClick={onBack} aria-label="Back to chat"
            icon={<ArrowLeft aria-hidden="true" />} />
        )}
        <div class="user-panel-title">
          Members{total > 0 ? ` — ${total}` : ''}
        </div>
      </div>
      <div class="user-panel-list" ref={listRef} onScroll={onScroll}>
        {!channel && (
          <EmptyState class="user-panel-placeholder">No channel selected.</EmptyState>
        )}
        {channel && !isChannelName(channel.name) && (
          <EmptyState class="user-panel-placeholder">A direct message has no member list.</EmptyState>
        )}
        {channel && isChannelName(channel.name) && total === 0 && (
          <div class="user-panel-loading">
            <AtomLoader size={26} label="Loading members" />
            <span>Loading members…</span>
          </div>
        )}
        {index.rows.length > 0 && (
          <div class="user-panel-rows" ref={rowsRef}>
            {topPad > 0 && <div class="user-panel-spacer" style={{ height: `${topPad}px` }} aria-hidden="true" />}
            {visible}
            {bottomPad > 0 && <div class="user-panel-spacer" style={{ height: `${bottomPad}px` }} aria-hidden="true" />}
          </div>
        )}
      </div>
      {hover && createPortal(
        <NickHoverCard
          member={hover.member}
          rowTop={hover.rowTop}
          rowLeft={hover.rowLeft}
        />,
        document.body,
      )}
      {menu && (
        <NickContextMenu
          x={menu.x}
          y={menu.y}
          title={menu.nick}
          account={index.byNick.get(menu.nick)?.account}
          actions={buildNickContextActions(menu.nick, nickActions)}
          onClose={() => setMenu(null)}
        />
      )}
      {sheet && (
        <NickSheet
          nick={sheet}
          member={index.byNick.get(sheet) ?? null}
          avatarUrl={avatarFor?.(sheet)}
          actions={buildNickContextActions(sheet, nickActions)}
          profiles={nickActions?.profiles}
          onClose={() => setSheet(null)}
        />
      )}
      {card && (
        <NickProfileCard
          nick={card.nick}
          member={index.byNick.get(card.nick) ?? null}
          avatarUrl={avatarFor?.(card.nick)}
          anchor={card.anchor}
          side="left"
          actions={buildNickContextActions(card.nick, nickActions)}
          profiles={nickActions?.profiles}
          onClose={() => setCard(null)}
        />
      )}
    </aside>
  );
}

const GroupHeader = memo(function GroupHeader({ label, count, first }: { label: string; count: number; first: boolean }) {
  return (
    <div class={`user-panel-group-header ${first ? 'user-panel-group-header-first' : 'user-panel-group-header-gap'}`}>
      {label} — {count}
    </div>
  );
});

// One member. Rendered again only when its record (or the row size, or its
// avatar) changes: everything else it gets is the same every time.
const MemberRow = memo(function MemberRow({ member, size, avatarUrl, handlers }: {
  member: ChatMember;
  size: 'md' | 'lg';
  avatarUrl: string | undefined;
  handlers: RowHandlers;
}) {
  const presence = member.awayMessage ? 'away' : 'online';
  const rowProps = useMemo<JSX.HTMLAttributes<HTMLElement>>(() => ({
    onClick: (e) => handlers.click(e, member),
    onMouseEnter: (e) => handlers.enter(e, member),
    onMouseLeave: () => handlers.leave(member),
    onContextMenu: (e) => handlers.context(e, member),
  }), [member, handlers]);
  return (
    <ListRow
      variant="nav"
      size={size}
      class={`user-panel-item user-panel-item-${prefixClass(member.prefix)} user-panel-item-${presence}`}
      leading={<Avatar nick={member.nick} url={avatarUrl} size={22} />}
      title={<span class="user-panel-name">{member.nick}</span>}
      trailing={<StatusDot status={presence} size={8} class="user-panel-presence" label={presence === 'away' ? 'Away' : 'Online'} />}
      rowProps={rowProps}
    />
  );
});

// Hover card rendered via portal at document.body so it can extend
// outside the UserPanel's scroll container without being clipped.
// Position is fixed (viewport-relative) — `rowTop` / `rowLeft` come
// from the hovered member row's getBoundingClientRect captured on
// mouseenter. Card is anchored to the LEFT of the row.
function NickHoverCard({ member, rowTop, rowLeft }: {
  member: ChatMember;
  rowTop: number;
  rowLeft: number;
}) {
  const meta = primaryRows(profileRows(member.nick, member));
  const activity = memberActivity(member);
  // Position: card's RIGHT edge sits 8px to the left of the hovered row,
  // vertically aligned at the row's top, and kept inside the window (a row
  // near the bottom pushes it up).
  const CARD_WIDTH = 240;
  const right = Math.max(8, window.innerWidth - rowLeft + 8);
  const top = Math.max(8, rowTop - 4);
  const ref = useRef<HTMLDivElement>(null);
  useFitInWindow(ref, top);
  return (
    <div
      ref={ref}
      class="nick-hovercard nick-hovercard-portal"
      role="tooltip"
      style={`top: ${top}px; right: ${right}px; width: ${CARD_WIDTH}px;`}
    >
      <div class="nick-hovercard-head">
        <span class="nick-hovercard-nick">{member.nick}</span>
        <RoleBadge prefix={member.prefix} class={`nick-hovercard-role nick-hovercard-role-${prefixClass(member.prefix)}`} />
      </div>
      {activity && <div class="nick-hovercard-activity">{activity}</div>}
      {meta.length > 0 && (
        <dl class="nick-hovercard-meta">
          {meta.map((row) => (
            <div key={row.label} class="nick-hovercard-meta-row">
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
