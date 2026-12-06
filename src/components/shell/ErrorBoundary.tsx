import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';

interface Props { children: ReactNode }
interface State { error: Error | null }

/**
 * Last line of defence for the UI.
 *
 * Without this, a throw during render unmounts the whole tree and leaves the
 * window showing nothing but the dark page background — indistinguishable
 * from a frozen app. Here the error is written to the app's log and shown
 * with a way out.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    const where = info.componentStack?.split('\n')[1]?.trim() ?? '';
    void window.zovex?.app?.reportError?.(`${error.message} ${where}`);
  }

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="state" style={{ minHeight: '100vh' }}>
        <div className="state__icon state__icon--danger">!</div>
        <h2 className="state__title">משהו נשבר במסך הזה</h2>
        <p className="state__text">
          האפליקציה נתקלה בשגיאה ולא הצליחה להציג את המסך. אפשר לנסות לטעון מחדש;
          אם זה חוזר, נקה את המטמון בהגדרות או שלח לנו את פרטי השגיאה.
        </p>
        <code className="state__detail" data-selectable>{error.message}</code>
        <div className="state__actions">
          <button
            type="button"
            className="btn btn--primary btn--md"
            onClick={() => { this.setState({ error: null }); window.location.hash = '#/'; }}
          >
            חזור לבית
          </button>
          <button type="button" className="btn btn--secondary btn--md" onClick={() => void window.zovex.app.reloadApp()}>
            טען מחדש
          </button>
          <button type="button" className="btn btn--ghost btn--md" onClick={() => void window.zovex.app.openDevTools()}>
            פרטי שגיאה
          </button>
        </div>
      </div>
    );
  }
}
