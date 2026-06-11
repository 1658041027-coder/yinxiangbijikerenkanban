import type { ReactNode } from 'react';
import { PageVisibilityProvider } from '@/contexts/PageVisibilityContext';

/** 保持页面挂载以保留表单/列表状态，隐藏时不销毁整页 */
export function PageSlot({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}) {
  return (
    <PageVisibilityProvider visible={active}>
      <div className={active ? 'page-slot' : 'page-slot page-slot-hidden'} aria-hidden={!active}>
        {children}
      </div>
    </PageVisibilityProvider>
  );
}
