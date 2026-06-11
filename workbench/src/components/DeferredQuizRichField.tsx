import { lazy, Suspense, useEffect, useState } from 'react';
import type { QuizRichFieldProps } from '@/components/QuizRichField';

const LazyQuizRichField = lazy(() =>
  import('@/components/QuizRichField').then((m) => ({ default: m.QuizRichField })),
);

let preloadPromise: Promise<void> | null = null;

export function preloadQuizRichField() {
  preloadPromise ??= import('@/components/QuizRichField').then(() => undefined);
  return preloadPromise;
}

export function DeferredQuizRichField(props: QuizRichFieldProps) {
  const [ready, setReady] = useState(Boolean(preloadPromise));

  useEffect(() => {
    let cancelled = false;
    void preloadQuizRichField().then(() => {
      if (!cancelled) setReady(true);
    });
    return () => { cancelled = true; };
  }, []);

  if (!ready) {
    return (
      <div className="quiz-rich-field-placeholder" style={{ minHeight: props.minHeight ?? 120 }}>
        编辑器加载中…
      </div>
    );
  }

  return (
    <Suspense fallback={(
      <div className="quiz-rich-field-placeholder" style={{ minHeight: props.minHeight ?? 120 }}>
        编辑器加载中…
      </div>
    )}
    >
      <LazyQuizRichField {...props} />
    </Suspense>
  );
}
