import { createContext, useContext } from 'react';

const PageVisibilityContext = createContext(true);

export function PageVisibilityProvider({
  visible,
  children,
}: {
  visible: boolean;
  children: React.ReactNode;
}) {
  return (
    <PageVisibilityContext.Provider value={visible}>
      {children}
    </PageVisibilityContext.Provider>
  );
}

/** 当前模块是否在侧边栏中被选中（可见） */
export function usePageVisible() {
  return useContext(PageVisibilityContext);
}

/**
 * 仅在模块可见时挂载子树（用于富文本、Excel 等重型组件）。
 * 模块隐藏时卸载，避免后台占用 CPU 导致其它页面输入卡顿。
 */
export function VisibleHeavy({
  children,
  fallback,
}: {
  children: React.ReactNode;
  fallback?: React.ReactNode;
}) {
  const visible = usePageVisible();
  if (!visible) {
    return fallback ?? null;
  }
  return <>{children}</>;
}
