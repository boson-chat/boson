import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import type { AuthService } from '../../modules/auth';
import { AuthError } from '../../modules/auth/auth.service';
import type { DirectoryService } from '../../modules/directory';
import { MoveError } from '../../modules/netauth/account-move';
import type { MoveFlow, MoveResult, OldAccount } from '../../modules/netauth/move-flow';
import { MoveAccountDialog, MoveAccountSettings } from './MoveAccount';

const OLD: OldAccount = {
  domain: 'ircforever.org', name: 'IRC Forever', identity: 'alice@ircforever.org',
  summary: { displayName: 'Alice', picture: true, servers: 3, channels: 12, networks: 2, settings: true },
};

const RESULT: MoveResult = {
  identity: 'bob@boson.chat',
  report: { serversAdded: 3, channelsAdded: 12, networksAdded: 2, settings: true, picture: 'failed' },
};

function fakeFlow(over: Partial<MoveFlow> = {}): MoveFlow & { [K in 'start' | 'send' | 'importFile']: ReturnType<typeof vi.fn> } {
  return {
    domain: 'boson.chat',
    start: vi.fn(async () => OLD),
    send: vi.fn(async () => RESULT),
    readFile: (text: string) => {
      const v = JSON.parse(text) as { from: string };
      return { format: 'boson-move', version: 1, from: v.from, to: 'boson.chat', audience: '', expires_at: '', bundle: 'a.b.c' };
    },
    importFile: vi.fn(async () => ({ identity: 'alice@ircforever.org', report: { ...RESULT.report, picture: 'copied' } })),
    ...over,
  } as never;
}

describe('MoveAccountDialog', () => {
  it('asks for the old server, shows its consent, sends with the choice and reports', async () => {
    const flow = fakeFlow();
    const user = userEvent.setup();
    render(<MoveAccountDialog open flow={flow} onClose={() => {}} />);
    await user.type(screen.getByLabelText('Your old server'), 'https://IRCForever.org/');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(flow.start).toHaveBeenCalledWith('ircforever.org');

    expect(await screen.findByText('Send your profile, settings and networks to boson.chat?')).toBeTruthy();
    expect(screen.getByText('IRC Forever asks')).toBeTruthy();
    expect(screen.getByText('Profile: your name (Alice) and your picture')).toBeTruthy();
    expect(screen.getByText('3 saved servers, with 12 channels')).toBeTruthy();
    expect(screen.getByText('2 networks you added')).toBeTruthy();
    expect(screen.getByText('Nicks and channels you registered on its IRC')).toBeTruthy();
    expect(screen.getByText('Chat history')).toBeTruthy();
    // Pointer is the default; the user picks delete.
    expect((screen.getByLabelText(/Leave a pointer/) as HTMLInputElement).checked).toBe(true);
    await user.click(screen.getByLabelText(/Delete it in 30 days/));
    await user.click(screen.getByRole('button', { name: 'Send to boson.chat' }));
    expect(flow.send).toHaveBeenCalledWith('delete');

    expect(await screen.findByText('bob@boson.chat')).toBeTruthy();
    expect(screen.getByText('alice@ircforever.org now points here.')).toBeTruthy();
    expect(screen.getByText('Added 3 servers and 12 channels.')).toBeTruthy();
    expect(screen.getByText('Added 2 networks.')).toBeTruthy();
    expect(screen.getByText('Brought your settings.')).toBeTruthy();
    expect(screen.getByText("Couldn't copy your picture. Set one in Profile.")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload now' })).toBeTruthy();
  });

  it('says why when the move can not start or send', async () => {
    const flow = fakeFlow({
      start: vi.fn(async () => { throw new AuthError('domain_not_trusted', 'this server only works with verified servers', 403); }) as never,
    });
    const user = userEvent.setup();
    render(<MoveAccountDialog open flow={flow} onClose={() => {}} />);
    await user.click(screen.getByRole('button', { name: 'Continue' })).catch(() => {});
    await user.type(screen.getByLabelText('Your old server'), 'not a domain!');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByRole('alert').textContent).toBe('Enter your old server, like ircforever.org.');
    await user.clear(screen.getByLabelText('Your old server'));
    await user.type(screen.getByLabelText('Your old server'), 'ircforever.org');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect((await screen.findByRole('alert')).textContent).toBe('This server only works with verified servers.');

    const refusing = fakeFlow({ send: vi.fn(async () => { throw new MoveError('refused', 'boson.chat refused the move: no'); }) as never });
    render(<MoveAccountDialog open flow={refusing} onClose={() => {}} />);
    const inputs = screen.getAllByLabelText('Your old server');
    await user.type(inputs[inputs.length - 1]!, 'ircforever.org');
    const cont = screen.getAllByRole('button', { name: 'Continue' });
    await user.click(cont[cont.length - 1]!);
    await user.click(await screen.findByRole('button', { name: 'Send to boson.chat' }));
    // Still on the consent screen, with the reason.
    await waitFor(() => expect(screen.getAllByRole('alert').some((a) => a.textContent === 'boson.chat refused the move: no.')).toBe(true));
    expect(screen.getByRole('button', { name: 'Send to boson.chat' })).toBeTruthy();
  });

  it('an expired request goes back to the start', async () => {
    const flow = fakeFlow({ send: vi.fn(async () => { throw new MoveError('bad_ticket', ''); }) as never });
    const user = userEvent.setup();
    render(<MoveAccountDialog open flow={flow} onClose={() => {}} />);
    await user.type(screen.getByLabelText('Your old server'), 'ircforever.org');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(await screen.findByRole('button', { name: 'Send to boson.chat' }));
    expect((await screen.findByRole('alert')).textContent).toBe('The move took too long and expired. Start again.');
    expect(screen.getByLabelText('Your old server')).toBeTruthy();
  });

  it('takes a move file instead', async () => {
    const flow = fakeFlow();
    const user = userEvent.setup();
    render(<MoveAccountDialog open flow={flow} onClose={() => {}} />);
    const input = screen.getByLabelText('Move file') as HTMLInputElement;
    const file = new File([JSON.stringify({ from: 'alice@ircforever.org' })], 'alice.boson-move.json', { type: 'application/json' });
    fireEvent.change(input, { target: { files: [file] } });
    expect(await screen.findByText("Bring alice@ircforever.org's profile, settings and networks into your boson.chat account?")).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Bring it in' }));
    expect(flow.importFile).toHaveBeenCalled();
    expect(await screen.findByText('Copied your picture.')).toBeTruthy();
    expect(screen.queryByText(/now points here/)).toBeNull();
  });

  it('a file that is not a move file says so', async () => {
    const flow = fakeFlow({ readFile: () => { throw new MoveError('bad_file', "That isn't a Boson move file."); } });
    render(<MoveAccountDialog open flow={flow} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Move file'), { target: { files: [new File(['x'], 'x.txt')] } });
    expect((await screen.findByRole('alert')).textContent).toBe("That isn't a Boson move file.");
  });
});

function authWith(responses: Record<string, unknown>) {
  return {
    getState: () => ({ session: null, loading: false, error: null }),
    request: vi.fn(async (method: string, path: string) => {
      const v = responses[`${method} ${path}`];
      if (v instanceof Error) throw v;
      return v;
    }),
  } as unknown as AuthService & { request: ReturnType<typeof vi.fn> };
}

describe('MoveAccountSettings', () => {
  const directory = {} as DirectoryService;

  it('offers the move in and the file, and opens the dialog', async () => {
    const auth = authWith({ 'GET /v1/me/move': { moved: null, moved_from: 'carol@old.example' } });
    const user = userEvent.setup();
    render(<MoveAccountSettings auth={auth} directory={directory} open accounts={null} makeFlow={() => fakeFlow()} />);
    expect(await screen.findByText('carol@old.example')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Move your account here' }));
    expect(await screen.findByLabelText('Your old server')).toBeTruthy();
  });

  it('a moved account shows its pointer, changes it and undoes it', async () => {
    const moved = { moved_to: 'bob@boson.chat', domain: 'boson.chat', old_account: 'pointer', moved_at: 'x', delete_after: null };
    const auth = authWith({
      'GET /v1/me/move': { moved, moved_from: null },
      'PATCH /v1/me/move': { moved: { ...moved, old_account: 'delete', delete_after: '2026-12-28T00:00:00Z' } },
      'DELETE /v1/me/move': null,
    });
    const user = userEvent.setup();
    render(<MoveAccountSettings auth={auth} directory={directory} open accounts={null} />);
    expect(await screen.findByText('bob@boson.chat')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Switch to bob@boson.chat' })).toBeTruthy();
    expect(screen.getByText(/It only points to bob@boson.chat/)).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: 'Delete later' }));
    expect(auth.request).toHaveBeenCalledWith('PATCH', '/v1/me/move', { old_account: 'delete' });
    expect(await screen.findByText(/It's deleted on/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(auth.request).toHaveBeenCalledWith('DELETE', '/v1/me/move');
    expect(await screen.findByRole('button', { name: 'Move your account here' })).toBeTruthy();
  });

  it('says when changing it fails', async () => {
    const moved = { moved_to: 'bob@boson.chat', domain: 'boson.chat', old_account: 'keep', moved_at: 'x', delete_after: null };
    const auth = authWith({ 'GET /v1/me/move': { moved, moved_from: null }, 'DELETE /v1/me/move': new AuthError('network', 'offline', 0) });
    const user = userEvent.setup();
    render(<MoveAccountSettings auth={auth} directory={directory} open accounts={null} />);
    expect(await screen.findByText(/It works as before/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Offline.');
  });
});
