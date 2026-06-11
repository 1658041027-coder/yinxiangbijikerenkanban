import {
  Children,
  cloneElement,
  isValidElement,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from 'react';

/** 垂直自动滚动速度（像素/秒） */
const SCROLL_PX_PER_SEC = 22;
const MIN_DURATION_SEC = 10;
const MAX_DURATION_SEC = 120;

function cloneWithDupKeys(children: ReactNode) {
  return Children.map(children, (child, index) => {
    if (!isValidElement(child)) return child;
    const el = child as ReactElement<{ key?: string | number }>;
    const base = el.key != null ? String(el.key) : `item-${index}`;
    return cloneElement(el, { key: `${base}-dup` });
  });
}

export function AutoScrollList({
  className = '',
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const blockRef = useRef<HTMLDivElement>(null);
  const [canScroll, setCanScroll] = useState(false);
  const [durationSec, setDurationSec] = useState(MIN_DURATION_SEC);

  const measure = () => {
    const viewport = viewportRef.current;
    const block = blockRef.current;
    if (!viewport || !block) {
      setCanScroll(false);
      return;
    }
    const blockHeight = block.scrollHeight;
    const viewHeight = viewport.clientHeight;
    const overflow = blockHeight > viewHeight + 2;
    setCanScroll(overflow);
    if (overflow) {
      const sec = blockHeight / SCROLL_PX_PER_SEC;
      setDurationSec(Math.min(MAX_DURATION_SEC, Math.max(MIN_DURATION_SEC, sec)));
    }
  };

  useEffect(() => {
    measure();
  }, [children]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return undefined;
    const observer = new ResizeObserver(() => measure());
    observer.observe(viewport);
    const block = blockRef.current;
    if (block) observer.observe(block);
    return () => observer.disconnect();
  }, [children, canScroll]);

  const items = Children.toArray(children);
  if (items.length === 0) return null;

  return (
    <div
      ref={viewportRef}
      className={['auto-scroll-viewport', canScroll ? 'auto-scroll-viewport--active' : '', className]
        .filter(Boolean)
        .join(' ')}
    >
      <div
        className={canScroll ? 'auto-scroll-track auto-scroll-track--animating' : 'auto-scroll-track'}
        style={
          canScroll
            ? ({ ['--auto-scroll-duration' as string]: `${durationSec}s` } satisfies CSSProperties)
            : undefined
        }
      >
        <div ref={blockRef} className="auto-scroll-block">
          {items}
        </div>
        {canScroll ? (
          <div className="auto-scroll-block auto-scroll-block--clone" aria-hidden>
            {cloneWithDupKeys(items)}
          </div>
        ) : null}
      </div>
    </div>
  );
}
