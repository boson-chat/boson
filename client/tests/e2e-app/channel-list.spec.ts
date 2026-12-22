// The Join browser's channel list, end to end: a raw IRC peer holds a
// channel on the e2e ergo, and the app's "Join or create a channel" dialog
// lists it.
//
// It used to come only from the one automatic LIST the engine sends after
// connecting. When that went missing the dialog said "Waiting for the
// server…" for the rest of the session, with no way to ask again. Now
// opening the dialog asks when the list is empty or old, and Refresh asks on
// demand — the second test needs Refresh, since a channel made after the
// list arrived isn't in it.
//
// The e2e ergo has `channels.list-delay: 0s` (infra/e2e/ergo.yaml), so LIST
// isn't refused for a connection's first 60s as on a stock Ergo; these
// don't wait out a throttle.
import type { Page } from '@playwright/test';
import {
  test, expect, IRC_HOST, IRC_PORT, uid, continueAsGuest, addServerManually, serverCard,
} from './fixtures';
import { expectConnected } from './helpers/directory';
import { sidebar } from './helpers/chat';
import { IrcPeer } from './irc-peer';

async function connectAsGuest(page: Page): Promise<void> {
  const serverName = `E2E Ergo ${uid(4)}`;
  await continueAsGuest(page, `app${uid()}`);
  await addServerManually(page, { hostname: IRC_HOST, port: IRC_PORT, name: serverName, tls: false });
  await serverCard(page, serverName).getByRole('button', { name: 'Connect' }).click();
  await expectConnected(page, serverName);
}

function joinDialog(page: Page) {
  return page.getByRole('dialog', { name: /join (or create )?a channel/i });
}

// A row in the dialog's results. The shared e2e ergo holds every parallel
// run's channels, so search for ours rather than paging.
async function findInList(page: Page, channel: string) {
  const dialog = joinDialog(page);
  await dialog.getByRole('textbox', { name: 'Channel name' }).fill(channel);
  return dialog.locator('.channel-join-result-name', { hasText: new RegExp(`^${channel}$`, 'i') });
}

test('the join dialog lists a channel another user is holding', async ({ launchApp }) => {
  const channel = `#e2e-list-${uid(8)}`;
  const peer = await IrcPeer.connect({ host: IRC_HOST, port: IRC_PORT, nick: `peer${uid()}` });
  try {
    await peer.join(channel);
    const { page } = await launchApp();
    await connectAsGuest(page);

    await sidebar(page).getByRole('button', { name: 'Add channel' }).click();
    const dialog = joinDialog(page);
    await expect(dialog).toBeVisible();
    await expect(await findInList(page, channel)).toBeVisible({ timeout: 20_000 });
    // Never left on the old "waiting" text.
    await expect(dialog.getByText(/Waiting for the server/)).toHaveCount(0);
  } finally {
    await peer.quit();
  }
});

test('Refresh picks up a channel made after the list arrived', async ({ launchApp }) => {
  const first = `#e2e-list-${uid(8)}`;
  const later = `#e2e-list-${uid(8)}`;
  const peer = await IrcPeer.connect({ host: IRC_HOST, port: IRC_PORT, nick: `peer${uid()}` });
  try {
    await peer.join(first);
    const { page } = await launchApp();
    await connectAsGuest(page);

    // The list is in (it has the first channel).
    await sidebar(page).getByRole('button', { name: 'Add channel' }).click();
    const dialog = joinDialog(page);
    await expect(await findInList(page, first)).toBeVisible({ timeout: 20_000 });
    const refresh = dialog.getByRole('button', { name: 'Refresh' });
    await expect(refresh).toBeEnabled();
    // The engine's own LIST goes out 2.5s after connecting and may still be
    // on its way; let it land so only Refresh can bring the next channel in.
    await page.waitForTimeout(4_000);

    // A channel made now isn't in the list we have…
    await peer.join(later);
    await expect(await findInList(page, later)).toHaveCount(0);

    // …until Refresh asks the server again.
    await refresh.click();
    await expect(await findInList(page, later)).toBeVisible({ timeout: 20_000 });
    await expect(refresh).toBeEnabled();
  } finally {
    await peer.quit();
  }
});
