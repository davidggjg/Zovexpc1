import { useEffect, useState } from 'react';
import {
  Activity, CircleUser, Info, Keyboard, LogOut, MonitorCog, Palette, PlayCircle,
  Server, ShieldCheck, Trash2,
} from 'lucide-react';
import type { AuthStatus, Settings } from '@shared/types';
import { useApp } from '@/store/app';
import { useCatalog } from '@/lib/CatalogProvider';
import { Button, Select, Slider, Switch, TextInput } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/feedback';
import { PageHeader } from './parts';
import { useSignIn } from '@/components/shell/SignInGate';
import { useLibrary } from '@/store/library';
import { formatBytes, initials, timeAgo } from '@/lib/format';
import './settings.css';

const ACCENTS = [
  { hue: 354, name: 'אדום ZOVEX' },
  { hue: 14, name: 'כתום' },
  { hue: 265, name: 'סגול' },
  { hue: 212, name: 'כחול' },
  { hue: 158, name: 'ירוק' },
  { hue: 330, name: 'ורוד' },
];

function Group({ icon, title, desc, children }: { icon: React.ReactNode; title: string; desc?: string; children: React.ReactNode }) {
  return (
    <section className="sgroup">
      <header className="sgroup__head">
        <span className="sgroup__icon">{icon}</span>
        <div>
          <div className="sgroup__title">{title}</div>
          {desc && <div className="sgroup__desc">{desc}</div>}
        </div>
      </header>
      {children}
    </section>
  );
}

function Row({ label, hint, children, stack, id }: {
  label: string; hint?: string; children?: React.ReactNode; stack?: boolean; id?: string;
}) {
  return (
    <div className={stack ? 'srow srow--stack' : 'srow'} id={id}>
      <div className="srow__text">
        <div className="srow__label">{label}</div>
        {hint && <div className="srow__hint">{hint}</div>}
      </div>
      {children && <div className="srow__control">{children}</div>}
    </div>
  );
}

export default function SettingsScreen() {
  const settings = useApp((s) => s.settings);
  const setSettings = useApp((s) => s.setSettings);
  const resetSettings = useApp((s) => s.resetSettings);
  const auth = useApp((s) => s.auth);
  const refreshIdentity = useApp((s) => s.refreshIdentity);
  const toast = useApp((s) => s.toast);
  const { fetchedAt, refresh, refreshing, model } = useCatalog();

  const [info, setInfo] = useState<Awaited<ReturnType<typeof window.zovex.app.info>> | null>(null);
  const [cacheSize, setCacheSize] = useState(0);
  const [appAuth, setAppAuth] = useState<AuthStatus | null>(null);
  const [reauthing, setReauthing] = useState(false);
  const [serverDraft, setServerDraft] = useState('');
  const [clientDraft, setClientDraft] = useState('');
  const [secretDraft, setSecretDraft] = useState('');
  const { signIn: doSignIn, busy: signingIn } = useSignIn();
  const [pinging, setPinging] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  // Technical server options are hidden from regular users. Tapping the
  // version line 7 times in About reveals them for the owner.
  const [devTaps, setDevTaps] = useState(0);
  const advanced = devTaps >= 7;

  useEffect(() => {
    void (async () => {
      const [i, size, auth] = await Promise.all([
        window.zovex.app.info(),
        window.zovex.catalog.cacheSize(),
        window.zovex.auth.appStatus(),
      ]);
      setInfo(i);
      setCacheSize(size);
      setAppAuth(auth);
    })();
  }, []);

  useEffect(() => {
    if (!settings) return;
    setServerDraft(settings.serverUrl);
    setClientDraft(settings.googleClientId);
    setSecretDraft(settings.googleClientSecret);
  }, [settings]);

  if (!settings) return null;

  const patch = (p: Partial<Settings>) => void setSettings(p);

  const signIn = async () => {
    // Missing credentials are a setup step, not a dead button: say exactly
    // what is needed and take the user to the field.
    if (!settings.googleClientId.trim() || !settings.googleClientSecret.trim()) {
      toast({
        title: 'צריך להשלים את פרטי Google פעם אחת',
        description: 'מלא Client ID ו-Client Secret בקטע "שרת" ואז התחבר.',
        tone: 'warning',
        duration: 8000,
      });
      document.getElementById('google-setup')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    await doSignIn();
  };

  const signOut = async () => {
    await window.zovex.auth.signOut();
    await setSettings({ accountId: null });
    await refreshIdentity();
    toast({ title: 'התנתקת', description: 'ההיסטוריה המקומית נשמרת במחשב הזה.', tone: 'default' });
  };

  const testServer = async () => {
    setPinging(true);
    const result = await window.zovex.server.ping();
    setPinging(false);
    toast({
      title: result.ok ? `השרת מגיב (${result.ms} מ״ש)` : 'אין מענה מהשרת',
      description: result.ok ? undefined : `סטטוס ${result.status || 'ללא תשובה'} — בדוק את הכתובת ואת החיבור.`,
      tone: result.ok ? 'success' : 'danger',
    });
  };

  return (
    <div className="page page-enter">
      <PageHeader title="הגדרות" subtitle="החשבון, התצוגה והניגון" />

      <div className="settings">
        {/* ── Account ─────────────────────────────────────────────── */}
        <Group icon={<CircleUser size={18} />} title="חשבון" desc="התחברות עם Google מסנכרנת את ההמשך צפייה בין מחשבים">
          <div className="account-card">
            <span className="account-card__avatar">
              {auth.profile?.picture
                ? <img src={auth.profile.picture} alt="" referrerPolicy="no-referrer" />
                : auth.profile ? initials(auth.profile.name || auth.profile.email) : <CircleUser size={24} />}
            </span>
            <div className="account-card__text">
              <div className="account-card__name">{auth.profile?.name || 'צפייה ללא חשבון'}</div>
              <div className="account-card__mail">
                {auth.profile?.email
                  ?? 'הכול עובד גם בלי חשבון. התחברות רק מעבירה את ההיסטוריה בין מחשבים.'}
              </div>
            </div>
            {auth.profile ? (
              <Button variant="secondary" icon={<LogOut size={15} />} onClick={() => void signOut()}>התנתק</Button>
            ) : (
              <Button variant="primary" onClick={() => void signIn()} loading={signingIn}>
                התחבר עם Google
              </Button>
            )}
          </div>

          {signingIn && (
            <Row label="ממתין לאישור בדפדפן" hint="נפתח חלון Google בדפדפן ברירת המחדל. אחרי האישור חזור לכאן.">
              <Button variant="ghost" size="sm" onClick={() => void window.zovex.auth.cancel()}>בטל</Button>
            </Row>
          )}

          <Row
            label="שמור היסטוריה בשרת"
            hint={auth.profile
              ? 'שולח לשרת מה נצפה והיכן נעצרת, לפי החשבון שלך.'
              : 'פעיל רק אחרי התחברות — בלי חשבון אין למה לקשר את הנתונים.'}
          >
            <Switch
              label="שמירת היסטוריה"
              checked={settings.syncHistory && Boolean(auth.profile)}
              disabled={!auth.profile}
              onChange={(v) => patch({ syncHistory: v })}
            />
          </Row>
        </Group>

        {/* ── Appearance ──────────────────────────────────────────── */}
        <Group icon={<Palette size={18} />} title="מראה">
          <Row label="ערכת נושא">
            <Select value={settings.theme} onChange={(e) => patch({ theme: e.target.value as Settings['theme'] })} aria-label="ערכת נושא">
              <option value="dark">כהה</option>
              <option value="light">בהיר</option>
              <option value="system">לפי המערכת</option>
            </Select>
          </Row>
          <Row label="צבע הדגשה">
            <div className="swatches">
              {ACCENTS.map((a) => (
                <button
                  key={a.hue}
                  type="button"
                  className="swatch"
                  title={a.name}
                  aria-label={a.name}
                  data-active={settings.accentHue === a.hue}
                  style={{ background: `hsl(${a.hue} 88% 48%)` }}
                  onClick={() => patch({ accentHue: a.hue })}
                />
              ))}
            </div>
          </Row>
          <Row label="גודל כרטיסים" hint="כמה פריטים ייכנסו בשורה אחת במסכי הספרייה.">
            <Select value={settings.posterSize} onChange={(e) => patch({ posterSize: e.target.value as Settings['posterSize'] })} aria-label="גודל כרטיסים">
              <option value="compact">צפוף</option>
              <option value="comfortable">רגיל</option>
              <option value="large">גדול</option>
            </Select>
          </Row>
          <Row label="צמצם אנימציות" hint="מבטל מעברים ותנועה — שימושי במחשבים חלשים.">
            <Switch label="צמצום אנימציות" checked={settings.reduceMotion} onChange={(v) => patch({ reduceMotion: v })} />
          </Row>
        </Group>

        {/* ── Playback ────────────────────────────────────────────── */}
        <Group icon={<PlayCircle size={18} />} title="ניגון">
          <Row label="נגן אוטומטית את הפרק הבא" hint="בסיום פרק בסדרה, עובר לפרק הבא באותה עונה.">
            <Switch label="ניגון אוטומטי" checked={settings.autoplayNext} onChange={(v) => patch({ autoplayNext: v })} />
          </Row>
          <Row label="המשך מהמקום שבו עצרת">
            <Switch label="המשך צפייה" checked={settings.resumePlayback} onChange={(v) => patch({ resumePlayback: v })} />
          </Row>
          <Row label={`עוצמת שמע התחלתית — ${Math.round(settings.defaultVolume * 100)}%`}>
            <Slider
              value={Math.round(settings.defaultVolume * 100)}
              onChange={(v) => patch({ defaultVolume: v / 100 })}
              ariaLabel="עוצמת שמע התחלתית"
              className="srow__slider"
            />
          </Row>
          <Row label="קפיצה בחיצים" hint="כמה שניות לדלג עם מקשי החיצים בנגן.">
            <Select value={String(settings.seekStep)} onChange={(e) => patch({ seekStep: Number(e.target.value) })} aria-label="קפיצה בחיצים">
              {[5, 10, 15, 30].map((n) => <option key={n} value={n}>{n} שניות</option>)}
            </Select>
          </Row>
        </Group>

        {advanced && (
          <>
        {/* ── Server ──────────────────────────────────────────────── */}
        <Group icon={<Server size={18} />} title="שרת" desc="כל התוכן נטען מהשרת הזה — אין נתונים מקומיים מלבד מטמון">
          <Row label="כתובת השרת" hint="שנה רק אם כתובת השירות השתנתה. שינוי מרענן את כל הספרייה." stack>
            <div style={{ display: 'flex', gap: 'var(--s-3)' }}>
              <TextInput
                value={serverDraft}
                onChange={(e) => setServerDraft(e.target.value)}
                placeholder="https://zovex.duckdns.org"
                dir="ltr"
                style={{ flex: 1 }}
              />
              <Button
                variant="secondary"
                disabled={!serverDraft.trim() || serverDraft === settings.serverUrl}
                onClick={() => { patch({ serverUrl: serverDraft.trim().replace(/\/+$/, '') }); toast({ title: 'כתובת השרת עודכנה', tone: 'success' }); }}
              >
                שמור
              </Button>
              <Button variant="ghost" icon={<Activity size={15} />} onClick={() => void testServer()} loading={pinging}>בדוק</Button>
            </div>
          </Row>

          <Row
            label="מטמון הספרייה"
            hint={`${formatBytes(cacheSize)} · ${model.all.length.toLocaleString('he-IL')} פריטים${fetchedAt ? ` · עודכן ${timeAgo(fetchedAt)}` : ''}`}
          >
            <Button variant="secondary" size="sm" onClick={() => void refresh(true)} loading={refreshing}>רענן עכשיו</Button>
            <Button
              variant="quiet-danger"
              size="sm"
              icon={<Trash2 size={14} />}
              onClick={async () => {
                await window.zovex.catalog.clearCache();
                setCacheSize(0);
                await refresh(true);
                toast({ title: 'המטמון נוקה והספרייה נטענה מחדש', tone: 'success' });
              }}
            >
              נקה מטמון
            </Button>
          </Row>

          <Row
            id="google-setup"
            label="Google Client ID"
            hint="מזהה לקוח Desktop מ-Google Cloud Console. נדרש רק להתחברות עם Google."
            stack
          >
            <div style={{ display: 'flex', gap: 'var(--s-3)' }}>
              <TextInput value={clientDraft} onChange={(e) => setClientDraft(e.target.value)} dir="ltr" style={{ flex: 1 }} />
              <Button
                variant="secondary"
                disabled={clientDraft === settings.googleClientId}
                onClick={() => { patch({ googleClientId: clientDraft.trim() }); toast({ title: 'Client ID עודכן', tone: 'success' }); }}
              >
                שמור
              </Button>
            </div>
          </Row>

          <Row
            label="Google Client Secret"
            hint="גוגל דורשת אותו גם בלקוח Desktop, אחרת ההתחברות נדחית. נשמר רק במחשב הזה, בקובץ ההגדרות שלך — הוא לא נכלל בקוד ולא בקובץ ההתקנה."
            stack
          >
            <div style={{ display: 'flex', gap: 'var(--s-3)' }}>
              <TextInput
                type="password"
                value={secretDraft}
                onChange={(e) => setSecretDraft(e.target.value)}
                placeholder={settings.googleClientSecret ? '•••••••••• (שמור)' : 'GOCSPX-…'}
                dir="ltr"
                style={{ flex: 1 }}
              />
              <Button
                variant="secondary"
                disabled={secretDraft === settings.googleClientSecret}
                onClick={() => { patch({ googleClientSecret: secretDraft.trim() }); toast({ title: 'Client Secret נשמר במחשב הזה', tone: 'success' }); }}
              >
                שמור
              </Button>
            </div>
          </Row>
        </Group>

        {/* ── Server connection ───────────────────────────────────── */}
        <Group icon={<ShieldCheck size={18} />} title="חיבור לשרת" desc="השרת מקבל בקשות רק מאפליקציה מאומתת (zv-auth v1)">
          <Row
            label={
              appAuth === null ? 'בודק…'
                : !appAuth.configured ? 'אין סוד בבנייה'
                : appAuth.blocked ? 'הגישה נחסמה'
                : appAuth.active ? 'מאומת'
                : 'לא מאומת'
            }
            hint={
              appAuth === null ? undefined
                : !appAuth.configured
                  ? 'הגרסה הזו נבנתה בלי סוד יישום, ולכן אי אפשר להתחבר לשרת. נדרשת בנייה עם ZOVEX_APP_SECRET.'
                  : appAuth.blocked
                    ? appAuth.blocked
                    : appAuth.lastError
                      ? `${appAuth.lastError}${appAuth.lastErrorStatus ? ` (${appAuth.lastErrorStatus})` : ''}`
                      : appAuth.expiresAt
                        ? `הסשן בתוקף עד ${new Date(appAuth.expiresAt).toLocaleString('he-IL')}`
                        : 'הסשן מתחדש אוטומטית.'
            }
          >
            <Button
              variant="secondary"
              size="sm"
              loading={reauthing}
              onClick={async () => {
                setReauthing(true);
                const ok = await window.zovex.auth.reauthenticate();
                const next = await window.zovex.auth.appStatus();
                setAppAuth(next);
                setReauthing(false);
                toast({
                  title: ok ? 'האפליקציה אומתה מול השרת' : 'האימות נכשל',
                  description: ok ? undefined : next.lastError ?? undefined,
                  tone: ok ? 'success' : 'danger',
                  duration: ok ? 4000 : 9000,
                });
                if (ok) { await refresh(true); await useLibrary.getState().syncFromServer(); }
              }}
            >
              התחבר מחדש
            </Button>
          </Row>

          {appAuth && Math.abs(appAuth.clockOffsetMs) > 30000 && (
            <Row
              label="שעון המחשב אינו מסונכרן"
              hint={`הפרש של ${Math.round(appAuth.clockOffsetMs / 1000)} שניות מול השרת. האפליקציה מפצה על כך אוטומטית, אבל כדאי לתקן את שעון Windows.`}
            />
          )}
        </Group>

          </>
        )}

        {/* ── Application ─────────────────────────────────────────── */}
        <Group icon={<MonitorCog size={18} />} title="אפליקציה">
          <Row label="הפעל עם הדלקת המחשב">
            <Switch label="הפעלה עם Windows" checked={settings.launchOnStartup} onChange={(v) => patch({ launchOnStartup: v })} />
          </Row>
          <Row label="סגירה ממזערת לאזור ההודעות" hint="לחיצה על X תשאיר את האפליקציה פעילה ליד השעון.">
            <Switch label="מזעור למגש" checked={settings.minimizeToTray} onChange={(v) => patch({ minimizeToTray: v })} />
          </Row>
          <Row label="הצג מסך פתיחה">
            <Switch label="מסך פתיחה" checked={settings.showSplash} onChange={(v) => patch({ showSplash: v })} />
          </Row>
          <Row label="האצת חומרה" hint="כבה רק אם יש בעיות תצוגה או ניגון. דורש הפעלה מחדש.">
            <Switch
              label="האצת חומרה"
              checked={settings.hardwareAcceleration}
              onChange={(v) => { patch({ hardwareAcceleration: v }); toast({ title: 'השינוי ייכנס לתוקף בהפעלה הבאה', tone: 'warning' }); }}
            />
          </Row>
          <Row
            label="הגנה על קישורי הווידאו"
            hint="ברירת המחדל היא ניגון ישיר מהמקור, בדיוק כמו באתר ובאפליקציה. הגנה מעבירה את הניגון דרך האפליקציה כך שהכתובות אינן נראות בכלי פיתוח — אבל מוסיפה שכבה שעלולה לגרום לתקיעות, בעיקר בשידורים חיים."
          >
            <Select
              value={settings.linkProtection}
              onChange={(e) => {
                patch({
                  linkProtection: e.target.value as Settings['linkProtection'],
                  linkProtectionChosen: true,
                });
                toast({ title: 'ייכנס לתוקף בפתיחת הפריט הבא', tone: 'default' });
              }}
              aria-label="הגנה על קישורים"
            >
              <option value="all">הכול מוגן</option>
              <option value="vod">סרטים וסדרות בלבד</option>
              <option value="off">כבוי — ניגון ישיר (מומלץ)</option>
            </Select>
          </Row>

          <Row
            label="כלי פיתוח"
            hint="פותח את Ctrl+Shift+I ו-F12. השאר כבוי: כלי הפיתוח חושפים את בקשות הרשת של האפליקציה. דורש הפעלה מחדש."
          >
            <Switch
              label="כלי פיתוח"
              checked={settings.devTools}
              onChange={(v) => { patch({ devTools: v }); toast({ title: 'השינוי ייכנס לתוקף בהפעלה הבאה', tone: 'warning' }); }}
            />
          </Row>
          <Row label="הפעל מחדש את האפליקציה">
            <Button variant="secondary" size="sm" onClick={() => void window.zovex.app.relaunch()}>הפעל מחדש</Button>
          </Row>
          <Row label="איפוס הגדרות" hint="מחזיר את כל ההגדרות לברירת המחדל. מועדפים והיסטוריה נשמרים.">
            <Button variant="quiet-danger" size="sm" onClick={() => setConfirmReset(true)}>אפס</Button>
          </Row>
        </Group>

        {/* ── Shortcuts ───────────────────────────────────────────── */}
        <Group icon={<Keyboard size={18} />} title="קיצורי מקלדת">
          <div style={{ padding: 'var(--s-4) var(--s-5)' }}>
            <table className="kbd-table">
              <tbody>
                {[
                  ['חיפוש מהיר', 'Ctrl + K'],
                  ['הגדרות', 'Ctrl + ,'],
                  ['כווץ/הרחב תפריט', 'Ctrl + B'],
                  ['רענון', 'F5'],
                  ['נגן / השהה', 'רווח או K'],
                  ['דילוג קדימה / אחורה', '← →'],
                  ['דילוג 30 שניות', 'J / L'],
                  ['עוצמת שמע', '↑ ↓'],
                  ['השתקה', 'M'],
                  ['מסך מלא', 'F'],
                  ['הפרק הבא', 'N'],
                  ['יציאה מהנגן', 'Esc'],
                ].map(([what, keys]) => (
                  <tr key={what}><td>{what}</td><td><kbd>{keys}</kbd></td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </Group>

        {/* ── About ───────────────────────────────────────────────── */}
        <Group icon={<Info size={18} />} title="אודות">
          <div onClick={() => setDevTaps((n) => n + 1)}>
            <Row label="ZOVEX Desktop" hint={info ? `גרסה ${info.version}` : 'טוען…'} />
          </div>
          <Row
            label="רענון הספרייה"
            hint={`${model.all.length.toLocaleString('he-IL')} פריטים${fetchedAt ? ` · עודכן ${timeAgo(fetchedAt)}` : ''}`}
          >
            <Button variant="secondary" size="sm" onClick={() => void refresh(true)} loading={refreshing}>רענן עכשיו</Button>
          </Row>
        </Group>
      </div>

      <ConfirmDialog
        open={confirmReset}
        title="לאפס את כל ההגדרות?"
        message="כל ההגדרות יחזרו לברירת המחדל. המועדפים, ההיסטוריה והחשבון לא ימחקו."
        confirmLabel="אפס"
        destructive
        onCancel={() => setConfirmReset(false)}
        onConfirm={() => { void resetSettings(); setConfirmReset(false); toast({ title: 'ההגדרות אופסו', tone: 'success' }); }}
      />
    </div>
  );
}
