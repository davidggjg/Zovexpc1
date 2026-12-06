import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, LifeBuoy, Send } from 'lucide-react';
import { useApp } from '@/store/app';
import { Button, Segmented, TextArea } from '@/components/ui/primitives';
import { PageHeader } from './parts';
import { SignInGate, useSignIn } from '@/components/shell/SignInGate';
import { useVisibleInterval } from '@/lib/hooks';
import './settings.css';
import './support.css';

// Same three kinds as the website and the phone app, so the team sees one
// consistent thread per person.
type Kind = 'support' | 'review' | 'tip';

const KINDS: { value: Kind; label: string }[] = [
  { value: 'support', label: 'תמיכה 💬' },
  { value: 'review', label: 'חוות דעת ⭐' },
  { value: 'tip', label: 'טיפ 💡' },
];

const TELEGRAM_URL = 'https://t.me/ZOVE8';
const DISCORD_URL = 'https://discord.gg/2HGtpmmYta';

interface ChatMessage {
  from: string;
  text: string;
  kind?: string;
  ts?: string;
}

function normalize(rows: unknown[]): ChatMessage[] {
  return rows
    .map((r) => r as Record<string, unknown>)
    .filter((r) => r && (typeof r.text === 'string' || typeof r.message === 'string'))
    .map((r) => ({
      from: typeof r.from === 'string' ? r.from : 'user',
      text: String(r.text ?? r.message ?? ''),
      kind: typeof r.kind === 'string' ? r.kind : undefined,
      ts: typeof r.ts === 'string' ? r.ts : undefined,
    }));
}

export default function SupportScreen() {
  const auth = useApp((s) => s.auth);
  const toast = useApp((s) => s.toast);

  const { signedIn } = useSignIn();
  const [kind, setKind] = useState<Kind>('support');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  /** Announced once per failure run, so polling cannot repeat the same toast. */
  const loadErrorShown = useRef(false);

  const refresh = useCallback(async (announce = false) => {
    try {
      const thread = await window.zovex.server.myFeedback();
      if (!thread.ok) {
        setLoadFailed(true);
        if (announce && !loadErrorShown.current) {
          loadErrorShown.current = true;
          toast({ title: 'טעינת השיחה נכשלה', description: thread.detail, tone: 'danger', duration: 8000 });
        }
        return;
      }
      setLoadFailed(false);
      loadErrorShown.current = false;
      setMessages(normalize(thread.messages));
    } catch {
      setLoadFailed(true);
    }
  }, [toast]);

  // Load on open and poll every 15 seconds, like the website, so a reply from
  // the team shows up without reopening the screen.
  useEffect(() => {
    if (!signedIn) { setMessages([]); return; }
    void refresh(true);
  }, [signedIn, refresh]);

  // Polls only while this screen is open and the window is actually on
  // screen; the hook stops on both, so a background window is not polling.
  useVisibleInterval(() => { void refresh(); }, 15000, signedIn);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [messages]);

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    // Optimistic: the message appears at once, like in a chat.
    const before = messages;
    setMessages((m) => [...(m ?? []), { from: 'user', text: body, kind, ts: new Date().toISOString() }]);
    setText('');
    const result = await window.zovex.server.sendFeedback({
      name: auth.profile?.name ?? '',
      email: auth.profile?.email ?? '',
      text: body,
      kind,
    });
    setSending(false);
    if (!result.ok) {
      // Take the message back off the screen: one that stays there after a
      // failed send looks sent.
      setMessages(before);
      setText(body);
      toast({ title: 'השליחה נכשלה', description: result.detail, tone: 'danger', duration: 9000 });
      return;
    }
    void refresh();
  };

  const kindLabel = (k?: string) => KINDS.find((x) => x.value === k)?.label ?? '';

  if (!signedIn) {
    return (
      <div className="page page-enter">
        <PageHeader title="תמיכה" />
        <SignInGate
          title="התחבר כדי לפנות לתמיכה"
          text="תמיכה, חוות דעת וטיפ פתוחים רק למחוברים, כדי שנוכל לענות לך אישית."
        />
      </div>
    );
  }

  return (
    <div className="page page-enter">
      <PageHeader title="תמיכה וצ׳אט עם הצוות" subtitle="אותה התכתבות כמו באתר ובאפליקציה לטלפון" />

      <div className="settings">
        <section className="sgroup">
          <header className="sgroup__head">
            <span className="sgroup__icon"><LifeBuoy size={18} /></span>
            <div>
              <div className="sgroup__title">ההתכתבות שלי</div>
              <div className="sgroup__desc">
                {auth.profile?.name || auth.profile?.email} · התשובות מהצוות יופיעות כאן
              </div>
            </div>
          </header>

          <div className="chat">
            {messages === null ? (
              <div className="chat__empty">טוען…</div>
            ) : messages.length === 0 ? (
              <div className="chat__empty">
                {loadFailed
                  ? 'לא הצלחנו לטעון את ההודעות. נסה שוב בעוד רגע.'
                  : 'כתוב לנו כל דבר: בעיה, חוות דעת או רעיון לשיפור. נקרא ונחזור אליך כאן 💙'}
              </div>
            ) : (
              messages.map((m, i) => {
                const mine = m.from === 'user';
                return (
                  <div key={i} className={mine ? 'chat__row chat__row--mine' : 'chat__row'}>
                    <div className={mine ? 'chat__bubble chat__bubble--mine' : 'chat__bubble'}>
                      {mine && m.kind ? <div className="chat__meta">{kindLabel(m.kind)}</div> : null}
                      {!mine ? <div className="chat__admin">ZOVEX · צוות</div> : null}
                      <div data-selectable>{m.text}</div>
                    </div>
                  </div>
                );
              })
            )}
            {loadFailed && messages && messages.length > 0 && (
              <div className="chat__empty">לא הצלחנו לרענן את ההודעות. מציג את מה שנטען קודם.</div>
            )}
            <div ref={endRef} />
          </div>

          <div className="srow srow--stack">
            <Segmented options={KINDS} value={kind} onChange={setKind} ariaLabel="סוג ההודעה" />
          </div>

          <div className="srow srow--stack">
            <TextArea
              label="כתבו הודעה"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }}
              rows={4}
              placeholder="כתבו הודעה…"
            />
          </div>

          <div className="srow">
            <div className="srow__text">
              <div className="srow__hint">Ctrl + Enter לשליחה מהירה. ההודעה נשלחת לצוות ZOVEX בלבד.</div>
            </div>
            <div className="srow__control">
              <Button variant="primary" icon={<Send size={15} />} onClick={() => void send()} loading={sending} disabled={!text.trim()}>
                שלח
              </Button>
            </div>
          </div>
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
              <Button variant="secondary" size="sm" onClick={() => void window.zovex.app.openExternal('https://zovex.duckdns.org')}>פתח</Button>
            </div>
          </div>
          <div className="srow">
            <div className="srow__text"><div className="srow__label">הקהילה בדיסקורד</div></div>
            <div className="srow__control">
              <Button variant="secondary" size="sm" onClick={() => void window.zovex.app.openExternal(DISCORD_URL)}>פתח</Button>
            </div>
          </div>
          <div className="srow">
            <div className="srow__text"><div className="srow__label">הקהילה בטלגרם</div></div>
            <div className="srow__control">
              <Button variant="secondary" size="sm" onClick={() => void window.zovex.app.openExternal(TELEGRAM_URL)}>פתח</Button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
