import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/preact';
import { BouncerNetworksPanel } from './DirectoryScreen';
import { BOUNCER_DISCOVERY_CANCELLED, type DirectoryBloc } from './DirectoryBloc';
import type { SavedServer } from '../../modules/session';
import { SecureBouncerStore, setBouncerStore } from '../../modules/chat/bouncer.store';
import { InMemorySecureStorage } from '../../shared/secure-storage';

async function enableBouncer() {
  const s = new SecureBouncerStore(new InMemorySecureStorage(), { probeIntervalMs: 1, probeTimeoutMs: 5 });
  await s.whenHydrated();
  s.set({ enabled: true, host: 'znc.host', port: 6697, tls: true, tlsInsecure: false, username: 'me', password: 'pw' });
  setBouncerStore(s);
}

function stubBloc(over: Partial<DirectoryBloc> = {}): DirectoryBloc {
  return {
    bouncerNetworks: () => [] as SavedServer[],
    addBouncerNetwork: vi.fn(),
    discoverBouncerNetworks: vi.fn(async () => []),
    connectBouncerNetwork: vi.fn(),
    removeBouncerNetwork: vi.fn(),
    cancelBouncerDiscovery: vi.fn(),
    ...over,
  } as unknown as DirectoryBloc;
}

beforeEach(async () => { await enableBouncer(); });

describe('BouncerNetworksPanel — discovery', () => {
  it('pulls networks from the bouncer and lists them with Add', async () => {
    const addBouncerNetwork = vi.fn();
    const bloc = stubBloc({
      addBouncerNetwork,
      discoverBouncerNetworks: vi.fn(async () => ['libera', 'oftc']),
    });
    render(<BouncerNetworksPanel bloc={bloc} connections={[]} />);

    fireEvent.click(screen.getByRole('button', { name: /Pull from bouncer/ }));
    await waitFor(() => expect(screen.getByText('libera')).toBeInTheDocument());
    expect(screen.getByText('oftc')).toBeInTheDocument();

    // Add the first discovered network.
    const liberaRow = screen.getByText('libera').closest('.directory-bouncer-row') as HTMLElement;
    fireEvent.click(liberaRow.querySelector('button')!);
    expect(addBouncerNetwork).toHaveBeenCalledWith({ name: 'libera', network: 'libera' });
  });

  it('marks already-added networks as Added (no Add button)', async () => {
    const existing = { id: 'b1', name: 'libera', hostname: 'znc.host', port: 6697, tls: true,
      bouncer: { route: true, network: 'libera' } } as SavedServer;
    const bloc = stubBloc({
      bouncerNetworks: () => [existing],
      discoverBouncerNetworks: vi.fn(async () => ['libera', 'oftc']),
    });
    render(<BouncerNetworksPanel bloc={bloc} connections={[]} />);
    fireEvent.click(screen.getByRole('button', { name: /Pull from bouncer/ }));
    await waitFor(() => expect(screen.getAllByText('libera').length).toBeGreaterThan(0));
    // libera (already added) shows the "Added" badge.
    expect(screen.getByText('Added')).toBeInTheDocument();
  });

  it('shows the link while the bouncer waits for the sign-in to be allowed, and cancels', async () => {
    let fail: (e: Error) => void = () => {};
    const cancelBouncerDiscovery = vi.fn(() => fail(new Error(BOUNCER_DISCOVERY_CANCELLED)));
    const bloc = stubBloc({
      cancelBouncerDiscovery,
      discoverBouncerNetworks: vi.fn((onApproval?: (a: { message: string; url: string }) => void) => new Promise<string[]>((_, reject) => {
        fail = reject;
        onApproval?.({ message: 'Sign in on the website…', url: 'https://evrd.example/irc/approve/tok' });
      })),
    });
    render(<BouncerNetworksPanel bloc={bloc} connections={[]} />);
    fireEvent.click(screen.getByRole('button', { name: /Pull from bouncer/ }));
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    fireEvent.click(await screen.findByRole('button', { name: 'Open the link' }));
    expect(open).toHaveBeenCalledWith('https://evrd.example/irc/approve/tok', '_blank', 'noopener');
    open.mockRestore();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(cancelBouncerDiscovery).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Open the link' })).not.toBeInTheDocument());
    expect(screen.queryByText(/Couldn't reach your bouncer/)).not.toBeInTheDocument(); // cancelling isn't an error
  });

  it('surfaces a discovery error', async () => {
    const bloc = stubBloc({
      discoverBouncerNetworks: vi.fn(async () => { throw new Error('Bouncer did not respond'); }),
    });
    render(<BouncerNetworksPanel bloc={bloc} connections={[]} />);
    fireEvent.click(screen.getByRole('button', { name: /Pull from bouncer/ }));
    await waitFor(() => expect(screen.getByText(/Bouncer did not respond/)).toBeInTheDocument());
  });
});

describe('BouncerNetworksPanel — search', () => {
  const saved = (id: string, name: string, network: string) =>
    ({ id, name, hostname: 'znc.host', port: 6697, tls: true, bouncer: { route: true, network } }) as SavedServer;

  async function pullWith(found: string[], over: Partial<DirectoryBloc> = {}) {
    const bloc = stubBloc({ discoverBouncerNetworks: vi.fn(async () => found), ...over });
    render(<BouncerNetworksPanel bloc={bloc} connections={[]} />);
    fireEvent.click(screen.getByRole('button', { name: /Pull from bouncer/ }));
    await waitFor(() => expect(screen.getByText(found[0]!)).toBeInTheDocument());
    return bloc;
  }

  const search = () => screen.getByRole('searchbox', { name: 'Search networks' });

  it('is hidden until there is something to filter', () => {
    render(<BouncerNetworksPanel bloc={stubBloc()} connections={[]} />);
    expect(screen.queryByRole('searchbox', { name: 'Search networks' })).toBeNull();
  });

  it('filters discovered networks case-insensitively and shows a count', async () => {
    await pullWith(['libera', 'oftc', 'LiberaTest', '2600net']);
    fireEvent.input(search(), { target: { value: 'LIB' } });

    expect(screen.getByText('libera')).toBeInTheDocument();
    expect(screen.getByText('LiberaTest')).toBeInTheDocument();
    expect(screen.queryByText('oftc')).toBeNull();
    expect(screen.queryByText('2600net')).toBeNull();
    expect(screen.getByText('Found on your bouncer: 2 of 4')).toBeInTheDocument();
  });

  it('"Add N matching" adds only the visible, not-yet-added networks', async () => {
    const addBouncerNetwork = vi.fn();
    await pullWith(['libera', 'oftc', 'liberachat'], {
      addBouncerNetwork,
      bouncerNetworks: () => [saved('b1', 'libera', 'libera')],
    });
    fireEvent.input(search(), { target: { value: 'libera' } });

    fireEvent.click(screen.getByRole('button', { name: 'Add 1 matching' }));
    expect(addBouncerNetwork).toHaveBeenCalledTimes(1);
    expect(addBouncerNetwork).toHaveBeenCalledWith({ name: 'liberachat', network: 'liberachat' });
  });

  it('filters saved networks by display name or ZNC network', () => {
    const bloc = stubBloc({
      bouncerNetworks: () => [saved('b1', 'Libera Chat', 'libera'), saved('b2', 'My OFTC', 'oftc')],
    });
    render(<BouncerNetworksPanel bloc={bloc} connections={[]} />);

    fireEvent.input(search(), { target: { value: 'oftc' } });
    expect(screen.getByText('My OFTC')).toBeInTheDocument();
    expect(screen.queryByText('Libera Chat')).toBeNull();

    fireEvent.input(search(), { target: { value: 'nomatch' } });
    expect(screen.getByText(/None of your networks match/)).toBeInTheDocument();
  });

  it('Escape clears the search', async () => {
    await pullWith(['libera', 'oftc']);
    fireEvent.input(search(), { target: { value: 'oftc' } });
    expect(screen.queryByText('libera')).toBeNull();

    fireEvent.keyDown(search(), { key: 'Escape' });
    expect(screen.getByText('libera')).toBeInTheDocument();
  });
});

describe('BouncerNetworksPanel — saved network status', () => {
  const saved = { id: 'b1', name: 'Libera', hostname: 'znc.host', port: 6697, tls: true,
    bouncer: { route: true, network: 'libera' } } as SavedServer;
  type Conn = Parameters<typeof BouncerNetworksPanel>[0]['connections'][number];
  const conn = (over: Partial<Conn>): Conn => ({
    serverId: 'b1', server: saved, chat: {} as Conn['chat'], engineState: 'connected',
    error: null, reconnect: { active: false }, bouncerUpstream: null, ...over,
  });
  const row = () => screen.getByText('Libera').closest('.directory-bouncer-row') as HTMLElement;

  it('not connected: shows Connect (connects through the bouncer)', () => {
    const connectBouncerNetwork = vi.fn();
    render(<BouncerNetworksPanel bloc={stubBloc({ bouncerNetworks: () => [saved], connectBouncerNetwork })} connections={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(connectBouncerNetwork).toHaveBeenCalledWith('b1');
  });

  it('bouncer attached but upstream offline: "Network offline" + Connect network', () => {
    const bouncerConnect = vi.fn();
    render(<BouncerNetworksPanel
      bloc={stubBloc({ bouncerNetworks: () => [saved], bouncerConnect })}
      connections={[conn({ bouncerUpstream: 'disconnected' })]}
    />);
    expect(row()).toHaveTextContent('Network offline');
    expect(row()).not.toHaveTextContent(/^Connected$/);
    fireEvent.click(screen.getByRole('button', { name: 'Connect network' }));
    expect(bouncerConnect).toHaveBeenCalledWith('b1');
  });

  it('upstream connecting: "Connecting…", no connect buttons', () => {
    render(<BouncerNetworksPanel
      bloc={stubBloc({ bouncerNetworks: () => [saved] })}
      connections={[conn({ bouncerUpstream: 'connecting' })]}
    />);
    expect(row()).toHaveTextContent('Connecting…');
    expect(screen.queryByRole('button', { name: /^Connect/ })).toBeNull();
  });

  it('upstream connected: "Connected"', () => {
    render(<BouncerNetworksPanel
      bloc={stubBloc({ bouncerNetworks: () => [saved] })}
      connections={[conn({ bouncerUpstream: 'connected' })]}
    />);
    expect(screen.getByText('Connected')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Connect/ })).toBeNull();
  });
});
