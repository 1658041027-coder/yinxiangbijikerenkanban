import { useEffect, useRef, useState } from 'react';

/** 悬停滚动速度：每秒约 5 个字符（按被遮挡的字数计算时长） */
const MARQUEE_CHARS_PER_SEC = 5;
const MARQUEE_MIN_DURATION_SEC = 1;
const MARQUEE_MAX_DURATION_SEC = 180;

function marqueeDurationSec(distancePx: number, charCount: number, totalWidthPx: number) {
  if (distancePx <= 0 || charCount <= 0 || totalWidthPx <= 0) return MARQUEE_MIN_DURATION_SEC;
  const hiddenChars = Math.max(1, charCount * (distancePx / totalWidthPx));
  const sec = hiddenChars / MARQUEE_CHARS_PER_SEC;
  return Math.min(MARQUEE_MAX_DURATION_SEC, Math.max(MARQUEE_MIN_DURATION_SEC, sec));
}

export function TableMarqueeCell({
  value,
  className = '',
  emptyPlaceholder = '—',
  showTooltip = true,
  autoScroll = false,
}: {
  value?: string;
  className?: string;
  emptyPlaceholder?: string;
  /** 悬停时是否显示浏览器原生 title 提示 */
  showTooltip?: boolean;
  /** 为 true 时内容超出后自动横向滚动（无需悬停） */
  autoScroll?: boolean;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLSpanElement>(null);
  const [canScroll, setCanScroll] = useState(false);
  const [scrolling, setScrolling] = useState(false);
  const [hoverPaused, setHoverPaused] = useState(false);
  const raw = (value || '').trim();
  const text = raw || emptyPlaceholder;
  const isEmpty = !raw;

  const measure = () => {
    const wrap = wrapRef.current;
    const inner = innerRef.current;
    if (!wrap || !inner || isEmpty) {
      setCanScroll(false);
      return false;
    }
    const overflow = inner.scrollWidth > wrap.clientWidth + 1;
    setCanScroll(overflow);
    if (overflow) {
      const distance = inner.scrollWidth - wrap.clientWidth;
      wrap.style.setProperty('--marquee-distance', `${distance}px`);
      wrap.style.setProperty(
        '--marquee-duration',
        `${marqueeDurationSec(distance, raw.length, inner.scrollWidth)}s`,
      );
    }
    return overflow;
  };

  useEffect(() => {
    measure();
  }, [text, isEmpty]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return undefined;
    const observer = new ResizeObserver(() => measure());
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [text, isEmpty]);

  const isAnimating = canScroll && (autoScroll ? !hoverPaused : scrolling);

  const handleMouseEnter = () => {
    if (autoScroll) {
      setHoverPaused(true);
      return;
    }
    if (measure()) setScrolling(true);
  };

  const handleMouseLeave = () => {
    if (autoScroll) {
      setHoverPaused(false);
      return;
    }
    setScrolling(false);
  };

  return (
    <div
      ref={wrapRef}
      className={[
        'table-marquee',
        className,
        canScroll ? 'can-scroll' : '',
        autoScroll ? 'table-marquee--auto' : '',
        isAnimating ? 'is-scrolling' : '',
        showTooltip ? '' : 'table-marquee--no-tooltip',
      ].filter(Boolean).join(' ')}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      title={showTooltip && canScroll ? text : undefined}
    >
      <span ref={innerRef} className="table-marquee-inner">
        {text}
      </span>
    </div>
  );
}
