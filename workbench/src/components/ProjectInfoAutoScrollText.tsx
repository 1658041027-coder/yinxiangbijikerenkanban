import { useEffect, useRef, useState } from 'react';

const SCROLL_LINES = 2;
const MIN_DURATION_SEC = 10;
const MAX_DURATION_SEC = 90;
const PX_PER_SEC = 14;

function scrollDurationSec(distancePx: number, charCount: number) {
  const byHeight = distancePx / PX_PER_SEC;
  const byChars = charCount * 0.12;
  return Math.min(MAX_DURATION_SEC, Math.max(MIN_DURATION_SEC, byHeight + byChars));
}

export function ProjectInfoAutoScrollText({
  value,
  lines = SCROLL_LINES,
  emptyPlaceholder = '—',
  className = '',
}: {
  value?: string;
  lines?: number;
  emptyPlaceholder?: string;
  className?: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(false);
  const raw = (value || '').trim();
  const text = raw || emptyPlaceholder;
  const isEmpty = !raw;

  const measure = () => {
    const wrap = wrapRef.current;
    const inner = innerRef.current;
    if (!wrap || !inner || isEmpty) {
      setActive(false);
      return;
    }
    const overflow = inner.scrollHeight > wrap.clientHeight + 1;
    setActive(overflow);
    if (overflow) {
      const distance = inner.scrollHeight - wrap.clientHeight;
      wrap.style.setProperty('--scroll-distance', `${distance}px`);
      wrap.style.setProperty('--scroll-duration', `${scrollDurationSec(distance, raw.length)}s`);
    }
  };

  useEffect(() => {
    measure();
  }, [text, isEmpty, lines]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return undefined;
    const observer = new ResizeObserver(() => measure());
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [text, isEmpty, lines]);

  return (
    <div
      ref={wrapRef}
      className={[
        'project-info-auto-scroll',
        active ? 'is-active' : '',
        isEmpty ? 'project-info-summary-value-empty' : '',
        className,
      ].filter(Boolean).join(' ')}
      style={{ ['--scroll-lines' as string]: String(lines) }}
      title={active ? text : undefined}
    >
      <div ref={innerRef} className="project-info-auto-scroll-inner">
        {text}
      </div>
    </div>
  );
}
