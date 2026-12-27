import { describe, it, expect, afterEach, vi } from 'vitest';
import { screen } from '@testing-library/preact';
import { mountChat } from './helpers';

// A new line in the open conversation renders that line — not every row
// already on screen again. (Each re-render of every visible row per line was
// most of the main thread's time in a busy channel.) Rows are counted by
// their per-render hook (useMessageExtras runs once per MessageRow render).

const { renders } = vi.hoisted(() => ({ renders: new Map<string, number>() }));
vi.mock('../screens/ChatLayout/reactions', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../screens/ChatLayout/reactions')>();
  return {
    ...mod,
    useMessageExtras: (...args: Parameters<typeof mod.useMessageExtras>) => {
      const text = args[0].text;
      renders.set(text, (renders.get(text) ?? 0) + 1);
      return mod.useMessageExtras(...args);
    },
  };
});

// A few frames and timeouts: whatever the last line set off has run.
async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
    await new Promise((r) => setTimeout(r, 0));
  }
}

describe('chat render cost', () => {
  let cleanup: (() => void) | null = null;
  afterEach(() => { cleanup?.(); cleanup = null; renders.clear(); });

  it('a new line doesn\'t re-render the rows already shown', async () => {
    const { chat, ws, unmount } = await mountChat({ myNick: 'me' });
    cleanup = unmount;
    const receive = (event: Record<string, unknown>): void => {
      ws._receive({ type: 'event', event: { Message: '', Raw: '', ...event } });
    };
    chat.join('#general');
    receive({ Kind: 'JOIN', From: 'me', Target: '#general' });
    receive({ Kind: '353', Target: '#general', Message: 'me alice bob' });
    receive({ Kind: '366', Target: '#general' });
    for (let i = 0; i < 5; i++) receive({ Kind: 'PRIVMSG', From: i % 2 ? 'alice' : 'bob', Target: '#general', Message: `line ${i}` });
    expect(await screen.findByText('line 4')).toBeInTheDocument();
    await settle();
    const before = new Map(renders);
    for (let i = 0; i < 5; i++) expect(before.get(`line ${i}`)).toBeGreaterThan(0);

    // More lines — from members (their activity is noted), one at a time.
    for (let i = 5; i < 8; i++) {
      receive({ Kind: 'PRIVMSG', From: 'alice', Target: '#general', Message: `line ${i}` });
      expect(await screen.findByText(`line ${i}`)).toBeInTheDocument();
      await settle();
    }
    for (let i = 0; i < 5; i++) expect(renders.get(`line ${i}`)).toBe(before.get(`line ${i}`));
    // The new ones rendered, and not over and over.
    for (let i = 5; i < 8; i++) expect(renders.get(`line ${i}`)).toBeLessThanOrEqual(2);
  });
});
