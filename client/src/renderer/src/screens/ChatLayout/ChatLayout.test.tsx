import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import { ChatLayout } from './ChatLayout';
import type { ChatService, ChatState } from '../../modules/chat';

function buildFakeChat(state: ChatState, overrides: Partial<ChatService> = {}): ChatService {
  const base = {
    getState: vi.fn(() => state),
    subscribe: vi.fn((cb: (s: ChatState) => void) => { cb(state); return () => {}; }),
    onFeedback: vi.fn(() => () => {}),
    join: vi.fn(),
    part: vi.fn(),
    send: vi.fn(),
    input: vi.fn(),
    setActive: vi.fn(),
    attach: vi.fn(),
    detach: vi.fn(),
    setNick: vi.fn(),
    clearServerLog: vi.fn(),
    sendTyping: vi.fn(),
  };
  return { ...base, ...overrides } as unknown as ChatService;
}

const emptyState: ChatState = {
  channels: [],
  activeChannel: null,
  serverLog: [],
  serverInfo: {},
  channelDirectory: { status: 'idle', entries: [], updatedAt: null },
  myNick: 'me',
  myOper: false,
  servicesFramework: null,
};

const populatedState: ChatState = {
  channels: [
    {
      name: '#general',
      joined: true,
      members: [
        { nick: 'alice', prefix: '@' },
        { nick: 'me', prefix: '' },
      ],
      messages: [
        { id: '1', kind: 'message', from: 'alice', text: 'Hello world', timestamp: Date.now() },
      ],
      typing: [],
      unread: 0,
      mentions: 0,
      topic: '',
    },
  ],
  activeChannel: '#general',
  serverLog: [],
  serverInfo: {},
  channelDirectory: { status: 'idle', entries: [], updatedAt: null },
  myNick: 'me',
  myOper: false,
  servicesFramework: null,
};

describe('ChatLayout', () => {
  it('renders all four columns', () => {
    // The member list shows by default in a wide window (MEMBERS_AUTO_WIDTH).
    (window as unknown as { happyDOM: { setInnerWidth(w: number): void } }).happyDOM.setInnerWidth(1400);
    render(
      <ChatLayout
        chat={buildFakeChat(emptyState)}
        serverName="Boson HQ"
        myNick="me"
        onBrowseServers={() => {}}
      />,
    );
    // Server rail (initials of "Boson HQ" = "BH")
    expect(screen.getByText('BH')).toBeInTheDocument();
    // Channel sidebar title
    expect(screen.getAllByText('Boson HQ').length).toBeGreaterThan(0);
    // User panel
    expect(screen.getByText('Members', { exact: false })).toBeInTheDocument();
    (window as unknown as { happyDOM: { setInnerWidth(w: number): void } }).happyDOM.setInnerWidth(1024);
  });

  it('starts without the member list in a narrower desktop window; the header button toggles it', () => {
    (window as unknown as { happyDOM: { setInnerWidth(w: number): void } }).happyDOM.setInnerWidth(1100);
    try {
      render(
        <ChatLayout
          chat={buildFakeChat(populatedState)}
          serverName="Boson HQ"
          myNick="me"
          onBrowseServers={() => {}}
        />,
      );
      expect(document.querySelector('.user-panel')).toBeNull();
      const toggle = screen.getByRole('button', { name: /Show members/ });
      fireEvent.click(toggle);
      expect(document.querySelector('.user-panel')).not.toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /Hide members/ }));
      expect(document.querySelector('.user-panel')).toBeNull();
    } finally {
      (window as unknown as { happyDOM: { setInnerWidth(w: number): void } }).happyDOM.setInnerWidth(1024);
    }
  });

  it('renders active channel header and messages', () => {
    render(
      <ChatLayout
        chat={buildFakeChat(populatedState)}
        serverName="local"
        myNick="me"
        onBrowseServers={() => {}}
      />,
    );
    // "general" appears in both the channel sidebar row and the chat header — assert at least one.
    expect(screen.getAllByText('general').length).toBeGreaterThan(0);
    expect(screen.getByText('Hello world')).toBeInTheDocument();
  });

  it('routes Send button text through chat.input (which parses slash commands)', async () => {
    const input = vi.fn();
    const chat = buildFakeChat(populatedState, { input });
    render(
      <ChatLayout chat={chat} serverName="local" myNick="me" onBrowseServers={() => {}} />,
    );
    const user = userEvent.setup();
    const textarea = screen.getByPlaceholderText('Message #general');
    await user.type(textarea, 'hello');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(input).toHaveBeenCalledWith('hello');
  });

  it('browse-servers button triggers callback', async () => {
    const onBrowseServers = vi.fn();
    render(
      <ChatLayout
        chat={buildFakeChat(emptyState)}
        serverName="local"
        myNick="me"
        onBrowseServers={onBrowseServers}
      />,
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Browse / switch servers' }));
    expect(onBrowseServers).toHaveBeenCalledOnce();
  });

  it('sidebar gear button opens server details for the active server', async () => {
    const onOpenServerSettings = vi.fn();
    render(
      <ChatLayout
        chat={buildFakeChat(emptyState)}
        serverName="Boson HQ"
        myNick="me"
        activeServerId="srv-42"
        onBrowseServers={() => {}}
        onOpenServerSettings={onOpenServerSettings}
      />,
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Server details' }));
    expect(onOpenServerSettings).toHaveBeenCalledWith('srv-42');
  });

  it('hides the sidebar gear button when no server-settings handler is wired', () => {
    render(
      <ChatLayout
        chat={buildFakeChat(emptyState)}
        serverName="Boson HQ"
        myNick="me"
        onBrowseServers={() => {}}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Server details' })).not.toBeInTheDocument();
  });

  it('hides the sidebar gear button when active server id is unknown', () => {
    const onOpenServerSettings = vi.fn();
    render(
      <ChatLayout
        chat={buildFakeChat(emptyState)}
        serverName="Boson HQ"
        myNick="me"
        onBrowseServers={() => {}}
        onOpenServerSettings={onOpenServerSettings}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Server details' })).not.toBeInTheDocument();
  });
});

// The Join browser asks the server for its channel list when it opens with
// none: ChatLayout hands the sidebar the list's status and a way to ask.
describe('ChatLayout channel list for the Join browser', () => {
  it('opening the browser with no list asks the chat service for one', () => {
    const requestChannelList = vi.fn();
    render(
      <ChatLayout chat={buildFakeChat(populatedState, { requestChannelList })} serverName="Boson HQ"
        myNick="me" engineState="connected" onBrowseServers={() => {}} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add channel' }));
    expect(requestChannelList).toHaveBeenCalledTimes(1);
  });

  it('while disconnected it does not (a LIST would only fail), and Refresh is off', () => {
    const requestChannelList = vi.fn();
    render(
      <ChatLayout chat={buildFakeChat(populatedState, { requestChannelList })} serverName="Boson HQ"
        myNick="me" engineState="disconnected" onBrowseServers={() => {}} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add channel' }));
    expect(requestChannelList).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Refresh' })).toHaveProperty('disabled', true);
  });

  it('shows "Loading channels…" while the service is fetching', () => {
    const loading: ChatState = { ...populatedState, channelDirectory: { status: 'loading', entries: [], updatedAt: null } };
    render(
      <ChatLayout chat={buildFakeChat(loading, { requestChannelList: vi.fn() })} serverName="Boson HQ"
        myNick="me" engineState="connected" onBrowseServers={() => {}} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add channel' }));
    expect(screen.getAllByText('Loading channels…').length).toBeGreaterThan(0);
  });
});
