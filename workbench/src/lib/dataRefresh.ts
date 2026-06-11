import { useEffect, useState } from 'react';

const DATA_CHANGED_EVENT = 'workbench:data-changed';

export function notifyDataChanged(source?: string) {
  window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT, { detail: { source } }));
}

export function subscribeDataChanged(listener: (source?: string) => void) {
  const handler = (event: Event) => {
    listener((event as CustomEvent<{ source?: string }>).detail?.source);
  };
  window.addEventListener(DATA_CHANGED_EVENT, handler);
  return () => window.removeEventListener(DATA_CHANGED_EVENT, handler);
}

export function useDataRevision() {
  const [revision, setRevision] = useState(0);

  useEffect(() => subscribeDataChanged(() => {
    setRevision((value) => value + 1);
  }), []);

  return revision;
}
