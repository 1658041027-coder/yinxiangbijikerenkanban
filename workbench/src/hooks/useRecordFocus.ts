import { useEffect, useRef } from 'react';

/** 从看板等处跳入时，定位分页并打开详情 */
export function useRecordFocus<T extends { id: string }>(
  focusId: string | undefined,
  filtered: T[],
  pageSize: number,
  setPage: (value: number | ((prev: number) => number)) => void,
  openView: (row: T) => void,
  onFocusHandled?: () => void,
) {
  const handledIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!focusId) {
      handledIdRef.current = null;
      return;
    }
    if (handledIdRef.current === focusId) return;
    const idx = filtered.findIndex((r) => r.id === focusId);
    if (idx < 0) return;
    handledIdRef.current = focusId;
    setPage(Math.floor(idx / pageSize) + 1);
    openView(filtered[idx]);
    onFocusHandled?.();
  }, [focusId, filtered, pageSize, setPage, openView, onFocusHandled]);
}
