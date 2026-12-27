import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/preact';
import { UserPanel } from './UserPanel';
import type { ChatChannel, ChatMember } from '../../modules/chat';

// UserPanel debounces the hover card open by 150ms (see HOVER_OPEN_DELAY_MS
// in UserPanel.tsx). Tests run with fake timers and flush that delay
// after mouseEnter so the card mounts synchronously for assertions.
const HOVER_OPEN_DELAY_MS = 150;
function hoverRow(row: Element): void {
  fireEvent.mouseEnter(row);
  act(() => {
    vi.advanceTimersByTime(HOVER_OPEN_DELAY_MS);
  });
}

function makeChannel(overrides: Partial<ChatChannel> = {}): ChatChannel {
  return {
    name: '#general',
    messages: [],
    joined: true,
    members: [],
    typing: [],
    unread: 0,
    mentions: 0,
    topic: '',
    ...overrides,
  };
}

function makeMember(overrides: Partial<ChatMember> = {}): ChatMember {
  return { nick: 'alice', prefix: '', ...overrides };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  // The hover card portals into document.body — clean up between tests
  // so a stale card from the previous test doesn't pollute the next.
  document.body.querySelectorAll('.nick-hovercard').forEach((n) => n.remove());
});

describe('UserPanel custom hover card', () => {
  it('does NOT set a native `title` attribute on member rows', () => {
    // Native title pops a yellow OS tooltip after ~1s with no styling
    // control. The custom hover card replaces it entirely.
    render(
      <UserPanel
        channel={makeChannel({
          members: [makeMember({ nick: 'bob', prefix: '@' })],
        })}
      />,
    );
    const row = document.querySelector('.user-panel-item');
    expect(row).not.toBeNull();
    expect(row?.getAttribute('title')).toBeNull();
  });

  it('does not render any hover card until a member row is hovered', () => {
    render(
      <UserPanel
        channel={makeChannel({
          members: [makeMember({ nick: 'alice' }), makeMember({ nick: 'bob', prefix: '@' })],
        })}
      />,
    );
    expect(document.querySelectorAll('.nick-hovercard')).toHaveLength(0);
  });

  it('mouseenter on a row portals a single hover card for that member', () => {
    render(
      <UserPanel
        channel={makeChannel({
          members: [
            makeMember({ nick: 'alice', prefix: '@' }),
            makeMember({ nick: 'bob', prefix: '+' }),
          ],
        })}
      />,
    );
    const aliceRow = Array.from(document.querySelectorAll('.user-panel-item'))
      .find((el) => el.textContent?.includes('alice'))!;
    hoverRow(aliceRow);
    const card = screen.getByRole('tooltip');
    expect(card.textContent).toContain('alice');
    expect(card.textContent).toContain('Operator');
  });

  it('mouseleave on the hovered row dismisses the card', () => {
    render(
      <UserPanel
        channel={makeChannel({
          members: [makeMember({ nick: 'alice', prefix: '@' })],
        })}
      />,
    );
    const row = document.querySelector('.user-panel-item')!;
    hoverRow(row);
    expect(document.querySelectorAll('.nick-hovercard')).toHaveLength(1);
    fireEvent.mouseLeave(row);
    expect(document.querySelectorAll('.nick-hovercard')).toHaveLength(0);
  });

  it.each([
    ['~', 'Founder'],
    ['&', 'Admin'],
    ['@', 'Operator'],
    ['%', 'Half-op'],
    ['+', 'Voiced'],
    ['',  'Member'],
  ] as const)('prefix %s shows role label %s in the hovered card', (prefix, label) => {
    render(
      <UserPanel
        channel={makeChannel({
          members: [makeMember({ nick: 'alice', prefix })],
        })}
      />,
    );
    hoverRow(document.querySelector('.user-panel-item')!);
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('hovered card shows the activity line built from joinedAt / lastActiveAt', () => {
    // Fake timers are already installed by the suite-level `beforeEach`,
    // so we just pin the wall clock — the hover-card open delay flushes
    // through the same fake-timer queue.
    vi.setSystemTime(new Date('2026-05-27T12:00:00Z'));
    render(
      <UserPanel
        channel={makeChannel({
          members: [makeMember({ nick: 'alice', lastActiveAt: Date.now() - 120_000 })],
        })}
      />,
    );
    hoverRow(document.querySelector('.user-panel-item')!);
    expect(screen.getByText('Last spoke 2m ago')).toBeInTheDocument();
  });

  it('hovered card lists the person-facing fields, not the IRC mask or server', () => {
    render(
      <UserPanel
        channel={makeChannel({
          members: [
            makeMember({
              nick: 'alice',
              account: 'alice!ircaccount',
              user: '~alice',
              hostname: 'unaffiliated/alice',
              realname: 'Alice Liddell',
              server: 'tantalum.libera.chat',
              awayMessage: 'bbiab',
            }),
          ],
        })}
      />,
    );
    hoverRow(document.querySelector('.user-panel-item')!);
    expect(screen.getByText('alice!ircaccount')).toBeInTheDocument();
    expect(screen.queryByText('alice!~alice@unaffiliated/alice')).toBeNull();
    expect(screen.queryByText('tantalum.libera.chat')).toBeNull();
    expect(screen.getByText('Alice Liddell')).toBeInTheDocument();
    expect(screen.getByText('bbiab')).toBeInTheDocument();
  });

  it('hovered card omits the meta list entirely when no WHOIS data is known', () => {
    // Common case for a brand-new join before WHO/WHOIS comes back.
    render(
      <UserPanel
        channel={makeChannel({
          members: [makeMember({ nick: 'alice' })],
        })}
      />,
    );
    hoverRow(document.querySelector('.user-panel-item')!);
    const card = screen.getByRole('tooltip');
    expect(card.querySelector('.nick-hovercard-meta')).toBeNull();
  });

  it('quick mouseEnter → mouseLeave does NOT open the card (dwell-debounce)', () => {
    // Moving the cursor diagonally across the member list shouldn't
    // strobe a hover card for every row it brushes — the 150ms dwell
    // gate exists to suppress that.
    render(
      <UserPanel
        channel={makeChannel({
          members: [makeMember({ nick: 'alice', prefix: '@' })],
        })}
      />,
    );
    const row = document.querySelector('.user-panel-item')!;
    fireEvent.mouseEnter(row);
    // Leave well before the open delay expires.
    act(() => { vi.advanceTimersByTime(HOVER_OPEN_DELAY_MS - 1); });
    fireEvent.mouseLeave(row);
    // Now run past where the open WOULD have fired — verify it never did.
    act(() => { vi.advanceTimersByTime(HOVER_OPEN_DELAY_MS * 2); });
    expect(document.querySelectorAll('.nick-hovercard')).toHaveLength(0);
  });

  it('moving between rows replaces the card with the new member', () => {
    render(
      <UserPanel
        channel={makeChannel({
          members: [
            makeMember({ nick: 'alice', prefix: '@' }),
            makeMember({ nick: 'bob', prefix: '+' }),
          ],
        })}
      />,
    );
    const rows = Array.from(document.querySelectorAll('.user-panel-item'));
    hoverRow(rows[0]!);
    expect(screen.getByRole('tooltip').textContent).toContain('alice');
    // Cursor moves to the next row: leave the first, enter the second.
    fireEvent.mouseLeave(rows[0]!);
    hoverRow(rows[1]!);
    const card = screen.getByRole('tooltip');
    expect(card.textContent).toContain('bob');
    expect(card.textContent).not.toContain('alice');
  });
});

describe('UserPanel on a phone', () => {
  let matchMedia: typeof window.matchMedia;
  beforeEach(() => {
    matchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: true, media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {},
      addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    })) as typeof window.matchMedia;
  });
  afterEach(() => {
    window.matchMedia = matchMedia;
    document.body.querySelectorAll('.bds-sheet-backdrop').forEach((n) => n.remove());
  });

  it('opens the nick sheet on tap instead of the hover card', () => {
    const onSendMessage = vi.fn();
    render(
      <UserPanel
        channel={makeChannel({ members: [makeMember({ nick: 'bob', prefix: '@', account: 'bobacct' })] })}
        nickActions={{ onSendMessage }}
      />,
    );
    const row = document.querySelector('.user-panel-item')!;
    hoverRow(row);
    expect(document.querySelector('.nick-hovercard')).toBeNull();

    fireEvent.click(row);
    const sheet = document.querySelector('.bds-sheet');
    expect(sheet).not.toBeNull();
    expect(sheet!.textContent).toContain('Operator');
    expect(sheet!.textContent).toContain('bobacct');

    fireEvent.click(screen.getByRole('menuitem', { name: 'Send message' }));
    expect(onSendMessage).toHaveBeenCalledWith('bob');
    // Slides out, then unmounts.
    act(() => { vi.advanceTimersByTime(400); });
    expect(document.querySelector('.bds-sheet')).toBeNull();
  });

  it('closes when the backdrop is tapped', () => {
    render(<UserPanel channel={makeChannel({ members: [makeMember({ nick: 'bob' })] })} />);
    fireEvent.click(document.querySelector('.user-panel-item')!);
    fireEvent.click(document.querySelector('.bds-sheet-backdrop')!);
    act(() => { vi.advanceTimersByTime(400); });
    expect(document.querySelector('.bds-sheet')).toBeNull();
  });
});

describe('UserPanel outside channels', () => {
  it('a DM (here a service) has no member list, so nothing loads forever', () => {
    render(<UserPanel channel={makeChannel({ name: 'NickServ' })} />);
    expect(screen.queryByText('Loading members…')).toBeNull();
    expect(screen.getByText('A direct message has no member list.')).toBeTruthy();
  });

  it('a channel still waiting for its NAMES shows the loader', () => {
    render(<UserPanel channel={makeChannel({ name: '#general' })} />);
    expect(screen.getByText('Loading members…')).toBeTruthy();
  });
});

describe('UserPanel in a big channel', () => {
  const big = (n: number): ChatMember[] => Array.from({ length: n }, (_, i) => makeMember({
    nick: `user${String(i).padStart(4, '0')}`,
    prefix: i < 5 ? '@' : i < 40 ? '+' : '',
  }));
  const names = (): string[] => Array.from(document.querySelectorAll('.user-panel-name')).map((n) => n.textContent ?? '');
  const spacers = (): number => Array.from(document.querySelectorAll<HTMLElement>('.user-panel-spacer'))
    .reduce((sum, s) => sum + parseFloat(s.style.height), 0);

  it('renders a window of rows, not all thousand, with spacers for the rest', () => {
    render(<UserPanel channel={makeChannel({ members: big(1000) })} />);
    const rows = document.querySelectorAll('.user-panel-item');
    expect(rows.length).toBeGreaterThan(10);
    expect(rows.length).toBeLessThan(100);
    expect(screen.getByText('Members — 1000')).toBeTruthy();
    // The groups start at the top: the ops' header, then the ops A→Z.
    expect(document.querySelector('.user-panel-group-header')!.textContent).toBe('Operators — 5');
    expect(names().slice(0, 5)).toEqual(['user0000', 'user0001', 'user0002', 'user0003', 'user0004']);
    // Below the window, a spacer stands in for the remaining rows.
    expect(spacers()).toBeGreaterThan(900 * 30);
  });

  it('scrolling brings the rows there into the DOM (and drops the ones at the top)', () => {
    render(<UserPanel channel={makeChannel({ members: big(1000) })} />);
    const list = document.querySelector<HTMLElement>('.user-panel-list')!;
    list.scrollTop = 500 * 32;
    fireEvent.scroll(list);
    const shown = names();
    expect(shown).not.toContain('user0000');
    expect(shown.some((n) => n >= 'user0480' && n <= 'user0520')).toBe(true);
    expect(shown.length).toBeLessThan(100);
    // The later groups' headers are rows of their own (here off screen).
    expect(Array.from(document.querySelectorAll('.user-panel-group-header')).map((h) => h.textContent)).toEqual([]);
  });

  it('a member joining, leaving or getting voice updates the list and the counts', () => {
    const members = big(1000);
    const { rerender } = render(<UserPanel channel={makeChannel({ members })} />);
    // The same members, a new channel object (every snapshot): nothing changes.
    rerender(<UserPanel channel={makeChannel({ members, unread: 3 })} />);
    expect(document.querySelector('.user-panel-group-header')!.textContent).toBe('Operators — 5');
    // user0000 loses op, aaa joins as op.
    const next = [makeMember({ nick: 'aaa', prefix: '@' }), { ...members[0]!, prefix: '' as const }, ...members.slice(1)];
    rerender(<UserPanel channel={makeChannel({ members: next })} />);
    expect(screen.getByText('Members — 1001')).toBeTruthy();
    expect(document.querySelector('.user-panel-group-header')!.textContent).toBe('Operators — 5');
    expect(names().slice(0, 5)).toEqual(['aaa', 'user0001', 'user0002', 'user0003', 'user0004']);
    // Away: the row's presence follows.
    const away = next.map((m) => (m.nick === 'aaa' ? { ...m, awayMessage: 'lunch' } : m));
    rerender(<UserPanel channel={makeChannel({ members: away })} />);
    const row = Array.from(document.querySelectorAll('.user-panel-item')).find((r) => r.textContent?.includes('aaa'))!;
    expect(row.className).toContain('user-panel-item-away');
  });
});
