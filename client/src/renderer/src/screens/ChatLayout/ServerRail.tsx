import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { ConfirmDialog, Count, Menu, MenuItem, StatusDot } from '@boson/shared';
import { createPortal } from 'preact/compat';
import type { BouncerUpstreamState, EngineState } from '../../modules/engine';
import { isNarrow, useNarrow } from '../../shared/narrow';
import { BottomSheet, type SheetAction } from './BottomSheet';
import { useLongPress } from './long-press';
import './ServerRail.css';
import './NetworkPanes.css';

export interface ServerRailTile {
  serverId: string;
  name: string;
  // The server's IRC host (voice channels are per host).
  host?: string;
  engineState: EngineState;
  // Aggregated unread / mention counts across all channels in this server.
  // Drives the tile's notification dot + accent treatment. Optional so
  // legacy callers that don't compute them still render fine.
  unread?: number;
  mentions?: number;
  // CDN URL of the server's directory icon, when the owner set one. Shown
  // in place of the initials tile; absent → initials fallback.
  iconUrl?: string;
  // Bouncer connections only: whether the bouncer is connected to the real
  // network. Null/absent for direct connections (and until reported).
  // Drives the "Connect / Disconnect network" context-menu items.
  bouncerUpstream?: BouncerUpstreamState | null;
  // The network has a theme of its own (network themes): `enabled` is the
  // user's "Use this network's theme" for it. Absent: no theme, no menu item.
  networkTheme?: { enabled: boolean };
}

interface ServerRailProps {
  servers?: readonly ServerRailTile[];
  activeServerId?: string | null;
  // Legacy single-server prop, retained so tests + callers that haven't been
  // migrated to multi-server continue to work. Ignored when `servers` is set.
  activeServerName?: string;
  onSelectServer?: (serverId: string) => void;
  onBrowseServers: () => void;
  // Open the Server settings full-page view for `serverId`. Wired to the
  // tile's contextmenu (right-click) handler. Without it, the context menu
  // doesn't appear and tiles behave as before.
  onOpenServerSettings?: (serverId: string) => void;
  // Disconnect + drop the named server from the active session AND the
  // saved-session set (i.e. it won't re-restore next launch). Wired to
  // the "Leave server" item in the right-click menu. Optional: when
  // absent, the menu item is hidden.
  onLeaveServer?: (serverId: string) => void;
  // Mark everything on the server read. Shown for a tile with unread.
  onMarkServerRead?: (serverId: string) => void;
  // Ask a bouncer server's bouncer to connect / disconnect its upstream
  // network. Shown in the context menu only for tiles that report a
  // `bouncerUpstream` state.
  onBouncerConnect?: (serverId: string) => void;
  onBouncerDisconnect?: (serverId: string) => void;
  // Tiles can be dragged into a new order; called with every tile's server
  // id, top to bottom, after a drop that moved one. Without it tiles don't drag.
  onReorderServers?: (serverIds: string[]) => void;
  // "Use this network's theme" toggled for a tile's network.
  onToggleNetworkTheme?: (serverId: string, on: boolean) => void;
  // Above the servers: MY (your avatar) and the SERVERS divider.
  top?: ComponentChildren;
}

// Where a dragged tile will land: beside `serverId`, above it or below it.
interface DropTarget { serverId: string; after: boolean }

// The rail's order after dropping `dragged` beside `target`.
export function reorderedIds(ids: readonly string[], dragged: string, target: DropTarget): string[] {
  const rest = ids.filter((id) => id !== dragged);
  const at = rest.indexOf(target.serverId);
  if (at === -1 || rest.length === ids.length) return [...ids];
  rest.splice(target.after ? at + 1 : at, 0, dragged);
  return rest;
}

// ServerRail renders one tile per connected server, plus a `+` button that
// opens the directory modal. When `servers` is provided the rail is fully
// multi-tile (Discord/Slack-style); otherwise it falls back to a single-tile
// view driven by `activeServerName` for legacy callers.
export function ServerRail({
  servers, activeServerId, activeServerName, onSelectServer, onBrowseServers, onOpenServerSettings, onLeaveServer, onMarkServerRead,
  onBouncerConnect, onBouncerDisconnect, onReorderServers, onToggleNetworkTheme, top,
}: ServerRailProps) {
  // Right-click context menu state. Anchored to the tile, positioned at the
  // event's client coords so the menu pops up under the cursor.
  const [menu, setMenu] = useState<{ serverId: string; x: number; y: number } | null>(null);
  // Phone layout: a long press on a tile opens the same actions in a sheet.
  const [sheet, setSheet] = useState<string | null>(null);
  // Leave server asks first (it disconnects and forgets the server).
  const [leaving, setLeaving] = useState<string | null>(null);
  const longPress = useLongPress(isNarrow);
  const hasActions = !!(onOpenServerSettings || onLeaveServer || onMarkServerRead || onBouncerConnect || onBouncerDisconnect);
  const handleContextMenu = (e: MouseEvent, serverId: string): void => {
    if (!hasActions) return;
    e.preventDefault();
    if (isNarrow()) return;
    setMenu({ serverId, x: e.clientX, y: e.clientY });
  };
  const closeMenu = (): void => setMenu(null);
  // Hover name-flyout: the full server name shown beside the hovered tile.
  // position:fixed (set from the tile's rect) so the narrow, overflow-clipped
  // rail doesn't cut it off.
  const [hovered, setHovered] = useState<{ name: string; top: number; left: number } | null>(null);
  const tiles: ServerRailTile[] = servers && servers.length > 0
    ? Array.from(servers)
    : activeServerName
      ? [{ serverId: '__legacy', name: activeServerName, engineState: 'connected' }]
      : [];

  // Drag to reorder. `dragging` is the tile being moved; `drop` is where it
  // would land, shown as a line between tiles. The tiles stay put until the
  // drop, so nothing jumps around under the pointer.
  const [dragging, setDragging] = useState<string | null>(null);
  const [drop, setDrop] = useState<DropTarget | null>(null);
  // Not on a phone: there a held tile would start the browser's own drag
  // (lifting the tile's image) instead of opening the long-press sheet.
  const narrow = useNarrow();
  const canReorder = !narrow && !!(servers && onSelectServer && onReorderServers) && tiles.length > 1;
  const endDrag = (): void => { setDragging(null); setDrop(null); };
  const dragOverTile = (e: DragEvent, serverId: string): void => {
    if (!dragging) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const after = e.clientY > r.top + r.height / 2;
    if (drop?.serverId !== serverId || drop.after !== after) setDrop({ serverId, after });
  };
  const onRailDragOver = (e: DragEvent): void => {
    // Between tiles and on the + button: keep the move cursor; the line
    // stays where the last tile put it (the + button puts it at the end).
    if (!dragging) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  };
  const onRailDrop = (e: DragEvent): void => {
    if (!dragging) return;
    e.preventDefault();
    const ids = tiles.map((t) => t.serverId);
    const next = drop ? reorderedIds(ids, dragging, drop) : ids;
    endDrag();
    if (next.some((id, i) => id !== ids[i])) onReorderServers?.(next);
  };

  return (
    <>
    <nav
      class={`server-rail${dragging ? ' server-rail-dragging' : ''}`}
      aria-label="Servers"
      onDragOver={onRailDragOver}
      onDrop={onRailDrop}
    >
      {top}
      {tiles.map((t) => {
        const isActive = (activeServerId ?? '__legacy') === t.serverId;
        // Icon when the owner set one; otherwise the initials tile. alt="" —
        // the tile's title/aria already names the server, so the image is
        // decorative and shouldn't be announced twice.
        const face = t.iconUrl
          ? <img class="server-item-icon" src={t.iconUrl} alt="" draggable={false} />
          : serverInitials(t.name);
        const unread = t.unread ?? 0;
        const mentions = t.mentions ?? 0;
        // Notification badge sits in the tile's top-right corner. Active tile
        // doesn't show a badge — switching to it clears the counters anyway.
        const showBadge = !isActive && unread > 0;
        const hasMention = mentions > 0;
        const cls = [
          'server-item',
          isActive ? 'server-item-active' : '',
          `server-item-state-${t.engineState}`,
          showBadge ? 'server-item-unread' : '',
          hasMention ? 'server-item-mention' : '',
          t.iconUrl ? 'server-item-has-icon' : '',
          dragging === t.serverId ? 'server-item-dragging' : '',
          drop?.serverId === t.serverId && dragging !== t.serverId
            ? (drop.after ? 'server-item-drop-after' : 'server-item-drop-before')
            : '',
        ].filter(Boolean).join(' ');
        // A bouncer tile whose bouncer is up but not attached to the network
        // reads "connected" by engine state alone — say what's really going on.
        const titleSuffix = t.engineState !== 'connected'
          ? ` (${t.engineState})`
          : t.bouncerUpstream === 'disconnected'
            ? ' (network offline)'
            : t.bouncerUpstream === 'connecting'
              ? ' (network connecting)'
              : '';
        // Ambient unread = small neutral dot. Mention = amber counter badge
        // with the number. Mentions are louder so they win when both apply.
        const badge = hasMention ? (
          <Count
            value={mentions}
            overlay
            class="server-item-mention-count"
            label={`${mentions} mention${mentions === 1 ? '' : 's'} in ${t.name}`}
          />
        ) : showBadge ? (
          <StatusDot
            status="unread"
            size={8}
            ring
            class="server-item-unread-dot"
            label={`${unread} unread message${unread === 1 ? '' : 's'} in ${t.name}`}
          />
        ) : null;
        // Hover name-flyout. The rail clips horizontal overflow (overflow-y
        // auto coerces overflow-x), so the tooltip can't be a normal child —
        // we render ONE position:fixed bubble (below) positioned from the
        // hovered tile's rect.
        const showName = (e: MouseEvent): void => {
          // No hover on a phone; a tap's emulated mouseenter would strand it.
          if (isNarrow()) return;
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          // Center the flyout on the tile's vertical midpoint; the CSS
          // translateY(-50%) does the rest. left = just past the tile's right edge.
          setHovered({ name: `${t.name}${titleSuffix}`, top: r.top + r.height / 2, left: r.right + 8 });
        };
        const hideName = (): void => setHovered(null);
        // Single legacy tile is rendered as a div for backward compatibility
        // with existing tests that don't expect it to be a button. The
        // multi-tile case always uses a button so it's keyboard-clickable.
        if (servers && onSelectServer) {
          return (
            <button
              type="button"
              key={t.serverId}
              class={cls}
              // No native `title` — the custom hover flyout below is the
              // tooltip. (A title here showed a SECOND, off-centre popup.)
              aria-label={`${t.name}${titleSuffix}`}
              aria-current={isActive ? 'true' : undefined}
              onClick={() => onSelectServer(t.serverId)}
              {...(hasActions ? longPress(() => setSheet(t.serverId)) : {})}
              onContextMenu={(e) => handleContextMenu(e, t.serverId)}
              onMouseEnter={showName}
              onMouseLeave={hideName}
              draggable={canReorder}
              onDragStart={canReorder ? (e) => {
                if (e.dataTransfer) {
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/x-boson-server', t.serverId);
                }
                setHovered(null);
                setMenu(null);
                setDragging(t.serverId);
              } : undefined}
              onDragOver={(e) => dragOverTile(e, t.serverId)}
              onDragEnd={endDrag}
            >
              {face}
              {badge}
            </button>
          );
        }
        return (
          <div
            key={t.serverId}
            class={cls}
            aria-label={t.name}
            aria-current={isActive ? 'true' : undefined}
            {...(hasActions ? longPress(() => setSheet(t.serverId)) : {})}
            onContextMenu={(e) => handleContextMenu(e, t.serverId)}
            onMouseEnter={showName}
            onMouseLeave={hideName}
          >
            {face}
            {badge}
          </div>
        );
      })}
      <button
        class="server-item server-item-add"
        type="button"
        title="Browse / switch servers"
        onClick={onBrowseServers}
        onDragOver={() => {
          const last = tiles[tiles.length - 1];
          if (dragging && last && !(drop?.serverId === last.serverId && drop.after)) {
            setDrop({ serverId: last.serverId, after: true });
          }
        }}
        aria-label="Browse / switch servers"
      >
        +
      </button>

      {sheet && (() => {
        const tile = tiles.find((t) => t.serverId === sheet);
        if (!tile) return null;
        const upstream = tile.engineState === 'connected' ? tile.bouncerUpstream ?? null : null;
        const id = tile.serverId;
        const actions: SheetAction[] = [];
        if (onOpenServerSettings) actions.push({ label: 'Server details', onClick: () => onOpenServerSettings(id) });
        if (onMarkServerRead && ((tile.unread ?? 0) > 0 || (tile.mentions ?? 0) > 0)) actions.push({ label: 'Mark as read', onClick: () => onMarkServerRead(id) });
        if (upstream === 'disconnected' && onBouncerConnect) actions.push({ label: 'Connect network', onClick: () => onBouncerConnect(id) });
        if ((upstream === 'connected' || upstream === 'connecting') && onBouncerDisconnect) {
          actions.push({ label: 'Disconnect network', onClick: () => onBouncerDisconnect(id) });
        }
        if (tile.networkTheme && onToggleNetworkTheme) {
          const on = tile.networkTheme.enabled;
          actions.push({ label: on ? "Don't use this network's theme" : "Use this network's theme", onClick: () => onToggleNetworkTheme(id, !on) });
        }
        if (onLeaveServer) actions.push({ label: 'Leave server', danger: true, onClick: () => setLeaving(id) });
        return (
          <BottomSheet
            label={tile.name}
            header={<div class="server-rail-sheet-title">{tile.name}</div>}
            actions={actions}
            onClose={() => setSheet(null)}
          />
        );
      })()}

      {menu && (() => {
        const tile = tiles.find((t) => t.serverId === menu.serverId);
        const upstream = tile?.engineState === 'connected' ? tile.bouncerUpstream ?? null : null;
        return (
        <ServerRailContextMenu
          x={menu.x}
          y={menu.y}
          onClose={closeMenu}
          onDetails={onOpenServerSettings ? () => { onOpenServerSettings(menu.serverId); closeMenu(); } : undefined}
          onMarkRead={onMarkServerRead && tile && ((tile.unread ?? 0) > 0 || (tile.mentions ?? 0) > 0)
            ? () => { onMarkServerRead(menu.serverId); closeMenu(); }
            : undefined}
          onLeave={onLeaveServer ? () => { setLeaving(menu.serverId); closeMenu(); } : undefined}
          onBouncerConnect={upstream === 'disconnected' && onBouncerConnect
            ? () => { onBouncerConnect(menu.serverId); closeMenu(); }
            : undefined}
          onBouncerDisconnect={(upstream === 'connected' || upstream === 'connecting') && onBouncerDisconnect
            ? () => { onBouncerDisconnect(menu.serverId); closeMenu(); }
            : undefined}
          networkTheme={tile?.networkTheme && onToggleNetworkTheme
            ? { enabled: tile.networkTheme.enabled, onToggle: () => { onToggleNetworkTheme(menu.serverId, !tile.networkTheme!.enabled); closeMenu(); } }
            : undefined}
        />
        );
      })()}
      {onLeaveServer && (() => {
        const tile = leaving ? tiles.find((t) => t.serverId === leaving) : undefined;
        return (
          <ConfirmDialog
            open={!!tile}
            title={`Leave ${tile?.name ?? 'server'}?`}
            confirmLabel="Leave server"
            onConfirm={() => { if (leaving) onLeaveServer(leaving); setLeaving(null); }}
            onCancel={() => setLeaving(null)}
          >
            <p>You'll disconnect and it comes off your server list, with its channels. To come back, connect to it again from the directory.</p>
          </ConfirmDialog>
        );
      })()}
    </nav>
    {hovered && createPortal(
      <div
        class="server-rail-tooltip"
        role="tooltip"
        // `top` is the tile's vertical centre; CSS translateY(-50%) pulls the
        // bubble up by half its own height so it sits centred beside the tile.
        // Portaled to <body> so position:fixed resolves against the viewport —
        // an ancestor with `transform` would otherwise offset it (verified).
        style={`top: ${hovered.top}px; left: ${hovered.left}px;`}
      >
        {hovered.name}
      </div>,
      document.body,
    )}
    </>
  );
}

// Right-click menu that anchors at the event coordinates. Closes on
// outside-click or Escape. Renders into the rail's relative-positioned
// nav so the menu stays anchored to the page while scrolling the rail.
interface ServerRailContextMenuProps {
  x: number;
  y: number;
  onClose: () => void;
  onDetails?: () => void;
  onMarkRead?: () => void;
  onLeave?: () => void;
  onBouncerConnect?: () => void;
  onBouncerDisconnect?: () => void;
  networkTheme?: { enabled: boolean; onToggle: () => void };
}

function ServerRailContextMenu({
  x, y, onClose, onDetails, onMarkRead, onLeave, onBouncerConnect, onBouncerDisconnect, networkTheme,
}: ServerRailContextMenuProps) {
  return (
    <Menu x={x} y={y} onClose={onClose} class="server-rail-context-menu">
      {onDetails && <MenuItem onClick={onDetails}>Server details</MenuItem>}
      {onMarkRead && <MenuItem onClick={onMarkRead}>Mark as read</MenuItem>}
      {onBouncerConnect && <MenuItem onClick={onBouncerConnect}>Connect network</MenuItem>}
      {onBouncerDisconnect && <MenuItem onClick={onBouncerDisconnect}>Disconnect network</MenuItem>}
      {networkTheme && (
        <MenuItem checkbox checked={networkTheme.enabled} onClick={networkTheme.onToggle}>
          Use this network's theme
        </MenuItem>
      )}
      {onLeave && <MenuItem danger onClick={onLeave}>Leave server</MenuItem>}
    </Menu>
  );
}

function serverInitials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return '?';
  const parts = cleaned.split(/[\s.\-_]+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}
