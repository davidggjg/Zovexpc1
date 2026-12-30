import { useCallback, useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';
import { Button, IconButton, ProgressBar } from '@/components/ui/primitives';
import { formatBytes } from '@/lib/format';
import { Logo } from './Logo';
import './update.css';

interface UpdateInfo {
  version: string;
  mandatory: boolean;
  notes: string;
  url: string;
  outdated: boolean;
  current: string;
}

/**
 * Offers the update, and stands in the way when the release is marked
 * mandatory: an old build talking to a server that has moved on fails in ways
 * nobody can explain, so it is better to spend a minute installing.
 */
export function UpdateGate() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState({ received: 0, total: 0 });
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const look = (force: boolean) => {
      void window.zovex.update.check(force).then((next) => { if (alive) setInfo(next); });
    };
    look(false);
    const timer = window.setInterval(() => look(true), 60 * 60 * 1000);
    return () => { alive = false; window.clearInterval(timer); };
  }, []);

  useEffect(() => window.zovex.update.onProgress(setProgress), []);

  const install = useCallback(async () => {
    setInstalling(true);
    setFailed(null);
    const result = await window.zovex.update.install();
    if (!result.ok) {
      setInstalling(false);
      setFailed(result.error ?? 'ההתקנה נכשלה');
    }
    // On success the app closes itself once the installer starts.
  }, []);

  if (!info?.outdated) return null;

  const percent = progress.total > 0 ? (progress.received / progress.total) * 100 : 0;
  const body = (
    <>
      <div className="update__head">
        <Logo size={34} />
        <div>
          <div className="update__title">
            {info.mandatory ? 'נדרש עדכון כדי להמשיך' : `גרסה ${info.version} זמינה`}
          </div>
          <div className="update__sub">
            {info.mandatory
              ? `הגרסה שמותקנת אצלך (${info.current}) כבר אינה נתמכת.`
              : `מותקנת אצלך ${info.current}`}
          </div>
        </div>
        {!info.mandatory && !installing && (
          <IconButton label="לא עכשיו" onClick={() => setDismissed(true)} style={{ marginInlineStart: 'auto' }}>
            <X size={16} />
          </IconButton>
        )}
      </div>

      {info.notes && <p className="update__notes">{info.notes}</p>}

      {installing ? (
        <div className="update__progress">
          <ProgressBar percent={percent} />
          <span>
            {progress.total > 0
              ? `${formatBytes(progress.received)} מתוך ${formatBytes(progress.total)}`
              : 'מוריד…'}
          </span>
        </div>
      ) : (
        <div className="update__actions">
          <Button variant="primary" size="lg" icon={<Download size={17} />} onClick={() => void install()}>
            התקן עכשיו
          </Button>
          {!info.mandatory && (
            <Button variant="ghost" size="lg" onClick={() => setDismissed(true)}>מאוחר יותר</Button>
          )}
        </div>
      )}

      {failed && <p className="update__error">{failed}</p>}
    </>
  );

  if (info.mandatory) {
    return <div className="update__block"><div className="update__card">{body}</div></div>;
  }
  if (dismissed) return null;
  return <div className="update__toast">{body}</div>;
}
