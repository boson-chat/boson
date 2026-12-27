import { useCallback, useEffect, useState } from 'preact/hooks';
import { getAvatar, subscribeAvatars } from '../../modules/chat/avatar-cache';

// Returns a `(nick) => url | undefined` resolver for the given server,
// re-rendering the caller when the avatar cache changes. One subscription
// per list (member list / message list) rather than one per row. The
// resolver is a new function when the cache changed (and only then), so
// memoised rows that take it re-render for a new avatar and not otherwise.
export function useAvatarFor(serverId: string | null): (nick: string) => string | undefined {
  const [version, bump] = useState(0);
  useEffect(() => subscribeAvatars(() => bump((n) => n + 1)), []);
  return useCallback(
    (nick: string) => (serverId ? getAvatar(serverId, nick) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version: a new resolver per cache change
    [serverId, version],
  );
}
