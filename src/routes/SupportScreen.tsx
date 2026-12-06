import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, LifeBuoy, Send } from 'lucide-react';
import { useApp } from '@/store/app';
import { Button, Segmented, TextArea } from '@/components/ui/primitives';
import { EmptyState } from '@/components/ui/feedback';
import { PageHeader } from './parts';
import { SignInGate, useSignIn } from '@/components/shell/SignInGate';
import { useVisibleInterval } from '@/lib/hooks';
import type { SupportMessage } from '@shared/types';
import { timeAgo } from '@/lib/format';
import './settings.css';

type Kind = 'support' | 'review' | 'tip';

const KINDS: { value: Kind; label: string }[] = [
  { value: 'support', label: 'תמיכה' },
  { value: 'review', label: 'דיווח על תקלה' },
  { value: 'tip', label: 'הצעה לשיפור' },
];

export default function SupportScreen() {
  const auth = useApp((s) => s.auth);
  const userId = useApp((s) => s.userId);
  const toast = useApp((s) => s.toast);

  const { signedIn } = useSignIn();
  const [kind, setKind] = useState<Kind>('support');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [messages, setMessages] = useState<SupportMessage[] | null>(null);
  /** Shown once per failure run, so polling cannot spam the same toast. */
  const loadErrorShown = useRef(false);

  const loadThread = useCallback(async (announce: boolean) => {
    if (!signedIn) {
      setMessages([]);
      return;
    }
    const thread = await window.zovex.server.myFeedback();
    if (thread.ok) {
      setMessages(thread.messages);
      loadErrorShown.current = false;
      return;
    }
    setMessages((prev) => prev ?? []);
    if (announce && !loadErrorShown.current) {
      loadErrorShown.current = true;
      toast({ title: 'טעינת השיחה נכשלה', description: thread.detail, tone: 'danger', duration: 8000 });
    }
  }, [signedIn, toast]);

  useEffect(() => { void loadThread(true); }, [loadThread]);

  // Polls only while this screen is mounted, and only while the window is
  // actually on screen; the hook stops on both.
  useVisibleInterval(() => { void loadThread(false); }, 15000, signedIn);

  const send = async () => {
    const body = text.trim();
    if (body.length < 5) {
      toast({ title: 'כתוב קצת יותר', description: 'תאר את הבעיה או הבקשה במשפט אחד לפחות.', tone: 'warning' });
      return;
    }
    // Show it at once, and take it back if the server refuses: a message left
    // on screen after a failed send looks sent.
    const optimistic: SupportMessage = { from: 'user', text: body, ts: Date.now() / 1000, kind };
    const before = messages;
    setMessages([...(messages ?? []), optimistic]);
    setSending(true);
    const result = await window.zovex.server.sendFeedback({
      name: auth.profile?.name ?? '',
      email: auth.profile?.email ?? '',
      text: body,
      kind,
    });
    setSending(false);

    if (result.ok) {
      setText('');
      toast({ title: 'ההודעה נשלחה', description: 'נחזור אליך דרך האפליקציה או במייל.', tone: 'success' });
      void loadThread(false);
    } else {
      setMessages(before);
      toast({ title: 'השליחה נכשלה', description: result.detail, tone: 'danger', duration: 9000 });
    }
  };

  if (!signedIn) {
    return (
      <div className="page page-enter">
        <PageHeader title="תמיכה" />
        <SignInGate
          title="התחבר כדי לפנות לתמיכה"
          text="פנייה נשלחת מחשבון מזוהה, כדי שנדע למי לחזור וכדי שלא יהיה אפשר להציף את התיבה בהודעות אנונימיות."
        />
      </div>
    );
  }

  return (
    <div className="page page-enter">
      <PageHeader title="תמיכה" subtitle="שאלות, תקלות והצעות — נשלח ישירות לשרת ZOVEX" />

      <div className="settings">
        <section className="sgroup">
          <header className="sgroup__head">
            <span className="sgroup__icon"><LifeBuoy size={18} /></span>
            <div>
              <div className="sgroup__title">שלח הודעה</div>
              <div className="sgroup__desc">ההודעה נשלחת מהחשבון שלך כדי שנוכל לחזור אליך ולאתר את הבעיה</div>
            </div>
          </header>

          <div className="srow srow--stack">
            <Segmented options={KINDS} value={kind} onChange={setKind} ariaLabel="סוג הפנייה" />
          </div>

          <div className="srow">
            <div className="srow__text">
              <div className="srow__label">נשלח מהחשבון {auth.profile?.name || auth.profile?.email}</div>
              <div className="srow__hint">נחזור אליך לכתובת {auth.profile?.email}</div>
            </div>
          </div>

          <div className="srow srow--stack">
            <TextArea
              label="ההודעה"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={6}
              placeholder={
                kind === 'review'
                  ? 'מה ניסית לעשות, מה קרה בפועל ובאיזה סרט או ערוץ זה קרה?'
                  : kind === 'tip'
                    ? 'מה היית רוצה שיתווסף או ישתנה?'
                    : 'איך אפשר לעזור?'
              }
              hint={`נשלח עם המזהה ${userId}`}
            />
          </div>

          <div className="srow">
            <div className="srow__text">
              <div className="srow__hint">בלחיצה על שליחה ההודעה נשלחת לשרת ZOVEX בלבד.</div>
            </div>
            <div className="srow__control">
              <Button variant="primary" icon={<Send size={15} />} onClick={() => void send()} loading={sending}>
                שלח
              </Button>
            </div>
          </div>
        </section>

        <section className="sgroup">
          <header className="sgroup__head">
            <span className="sgroup__icon"><LifeBuoy size={18} /></span>
            <div>
              <div className="sgroup__title">הפניות שלי</div>
              <div className="sgroup__desc">הודעות ששלחת מהמזהה הזה</div>
            </div>
          </header>
          {messages === null ? (
            <div className="srow"><div className="srow__hint">טוען מהשרת…</div></div>
          ) : messages.length === 0 ? (
            <EmptyState title="אין פניות קודמות" text="כשתשלח הודעה, היא תופיע כאן יחד עם התשובה." />
          ) : (
            <ul>
              {messages.map((m, i) => (
                <li key={`${m.ts}-${i}`} className="srow">
                  <div className="srow__text">
                    <div className="srow__label" data-selectable>
                      {m.from === 'admin' ? `תשובה: ${m.text}` : m.text}
                    </div>
                    {m.ts > 0 && <div className="srow__hint">{timeAgo(m.ts * 1000)}</div>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="sgroup">
          <header className="sgroup__head">
            <span className="sgroup__icon"><ExternalLink size={18} /></span>
            <div><div className="sgroup__title">קישורים</div></div>
          </header>
          <div className="srow">
            <div className="srow__text">
              <div className="srow__label">אתר ZOVEX</div>
              <div className="srow__hint">אותה ספרייה, בדפדפן</div>
            </div>
            <div className="srow__control">
              <Button variant="secondary" size="sm" onClick={() => void window.zovex.app.openExternal('https://zovex.duckdns.org')}>
                פתח
              </Button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
