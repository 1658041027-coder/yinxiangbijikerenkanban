import { lazy, Suspense, useEffect, useState } from 'react';
import type { RichEditorProps } from '@/components/RichEditor';
import { isRichEditorPreloaded, preloadRichEditorModule } from '@/lib/editorPreload';

const LazyRichEditor = lazy(() =>
  preloadRichEditorModule().then((m) => ({ default: m.RichEditor })),
);

/** 异步加载富文本编辑器，不阻塞同页其它输入框 */
export function DeferredRichEditor(props: RichEditorProps) {
  const [ready, setReady] = useState(isRichEditorPreloaded());

  useEffect(() => {
    let cancelled = false;
    void preloadRichEditorModule().then(() => {
      if (!cancelled) setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const minHeight = props.minHeight ?? 200;
  const placeholder = (
    <div className="rich-editor-placeholder" style={{ minHeight }}>
      编辑器加载中…
    </div>
  );

  if (!ready) return placeholder;

  return (
    <Suspense fallback={placeholder}>
      <LazyRichEditor {...props} />
    </Suspense>
  );
}
