import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/preact';
import { AuthProvider, type AuthService } from '../modules/auth';
import { MovedNotice } from './MovedNotice';

function auth(moved: unknown) {
  return {
    getState: () => ({ session: { user: { id: 'usr_1' } }, loading: false, error: null }),
    subscribe: () => () => {},
    request: vi.fn(async () => ({ moved, moved_from: null })),
  } as unknown as AuthService;
}

describe('MovedNotice', () => {
  it('says where the account went and offers the switch', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    render(<AuthProvider service={auth({ moved_to: 'bob@boson.chat', domain: 'boson.chat', old_account: 'pointer' })}><MovedNotice /></AuthProvider>);
    expect(await screen.findByText('This account moved to bob@boson.chat')).toBeTruthy();
    expect(screen.getByText(/stays here as a pointer/)).toBeTruthy();
    screen.getByRole('button', { name: 'Switch to bob@boson.chat' }).click();
    expect(open).toHaveBeenCalledWith('https://boson.chat', '_blank', 'noopener');
    open.mockRestore();
  });

  it('shows nothing for an account that did not move', async () => {
    const a = auth(null);
    const { container } = render(<AuthProvider service={a}><MovedNotice /></AuthProvider>);
    await vi.waitFor(() => expect((a.request as ReturnType<typeof vi.fn>)).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });
});
