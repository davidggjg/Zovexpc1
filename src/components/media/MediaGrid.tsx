import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import clsx from 'clsx';
import './media.css';

/**
 * Renders a long list in pages with an explicit "show more" button.
 *
 * A category here can hold 9,000 rows. Mounting all of them costs seconds and
 * hundreds of MB, so the grid grows when the user presses the button and resets whenever the
 * list identity changes (new filter, new sort, new category).
 */
export function MediaGrid<T>({
  items, renderItem, keyOf, size = 'comfortable', wide, pageSize = 60, header, empty, scrollRef,
}: {
  items: T[];
  renderItem: (item: T, index: number) => ReactNode;
  keyOf: (item: T, index: number) => string;
  size?: 'compact' | 'comfortable' | 'large';
  wide?: boolean;
  pageSize?: number;
  header?: ReactNode;
  empty?: ReactNode;
  scrollRef?: React.RefObject<HTMLDivElement>;
}) {
  const [shown, setShown] = useState(pageSize);
  const localScroll = useRef<HTMLDivElement>(null);
  const container = scrollRef ?? localScroll;

  // A different list must start from the top, not from wherever the last one
  // was scrolled to.
  const signature = useMemo(() => `${items.length}:${items.length ? keyOf(items[0], 0) : ''}`, [items, keyOf]);
  useEffect(() => {
    setShown(pageSize);
    if (container.current) container.current.scrollTop = 0;
  }, [signature, pageSize, container]);

  const visible = items.slice(0, shown);
  const remaining = items.length - visible.length;

  return (
    <div className="grid-scroll" ref={container}>
      {header}
      {items.length === 0 ? (
        empty
      ) : (
        <div className={clsx('grid', `grid--${size}`, wide && 'grid--wide')}>
          {visible.map((item, i) => (
            <div key={keyOf(item, i)}>{renderItem(item, i)}</div>
          ))}
        </div>
      )}
      {remaining > 0 && (
        <div className="grid-footer">
          <button type="button" className="btn btn--secondary btn--md" onClick={() => setShown((n) => n + pageSize)}>
            הצג עוד {Math.min(remaining, pageSize).toLocaleString('he-IL')}
          </button>
          <span className="grid-footer__count">
            מוצגים {visible.length.toLocaleString('he-IL')} מתוך {items.length.toLocaleString('he-IL')}
          </span>
        </div>
      )}
    </div>
  );
}
