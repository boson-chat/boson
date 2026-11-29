import { useEffect, useState } from 'preact/hooks';
import { Button, WarningBanner } from '@boson/shared';
import { useOptionalAuthService } from '../modules/auth';
import { getMoveState, type MovedInfo } from '../modules/netauth/account-move';

// "This account moved to bob@boson.chat": shown above the directory when the
// signed-in account moved to another Boson server, with the way there.
export function MovedNotice({ onManage }: { onManage?: () => void }) {
  const auth = useOptionalAuthService();
  const session = auth?.getState().session ?? null;
  const [moved, setMoved] = useState<MovedInfo | null>(null);
  const userId = session?.user.id ?? '';
  useEffect(() => {
    setMoved(null);
    if (!auth || !userId || session?.federated || typeof auth.request !== 'function') return;
    let cancelled = false;
    void getMoveState(auth).then((s) => { if (!cancelled) setMoved(s.moved); }).catch(() => {});
    return () => { cancelled = true; };
  }, [auth, userId]);
  if (!moved) return null;
  return (
    <WarningBanner tone="info" title={`This account moved to ${moved.moved_to}`}>
      <span class="moved-notice">
        <span>
          {moved.old_account === 'keep'
            ? 'It still works here. Your profile and settings are on the new account too.'
            : 'It stays here as a pointer. Use your new account to chat with your profile and settings.'}
        </span>
        <span class="moved-notice-actions">
          <Button size="sm" variant="primary" onClick={() => { window.open(`https://${moved.domain}`, '_blank', 'noopener'); }}>
            Switch to {moved.moved_to}
          </Button>
          {onManage && <Button size="sm" variant="ghost" onClick={onManage}>Manage</Button>}
        </span>
      </span>
    </WarningBanner>
  );
}
