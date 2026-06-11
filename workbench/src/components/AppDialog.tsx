import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

type DialogKind = 'alert' | 'confirm' | 'prompt';

export type AppDialogOptions = {
  title?: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
  defaultValue?: string;
  placeholder?: string;
};

type DialogState = AppDialogOptions & {
  kind: DialogKind;
  resolve: (value: boolean | string | null) => void;
};

export type AppDialogApi = {
  alert: (message: string, title?: string) => Promise<void>;
  confirm: (options: string | AppDialogOptions) => Promise<boolean>;
  prompt: (options: string | AppDialogOptions) => Promise<string | null>;
};

const AppDialogContext = createContext<AppDialogApi | null>(null);

export function useAppDialog() {
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [promptValue, setPromptValue] = useState('');
  const activeElementRef = useRef<HTMLElement | null>(null);

  const open = useCallback((kind: DialogKind, options: string | AppDialogOptions) => {
    const normalized = typeof options === 'string' ? { message: options } : options;
    activeElementRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPromptValue(normalized.defaultValue || '');
    return new Promise<boolean | string | null>((resolve) => {
      setDialog({ ...normalized, kind, resolve });
    });
  }, []);

  const close = useCallback((value: boolean | string | null) => {
    setDialog((current) => {
      current?.resolve(value);
      return null;
    });
    window.setTimeout(() => {
      activeElementRef.current?.focus?.();
    }, 0);
  }, []);

  const alert = useCallback<AppDialogApi['alert']>(async (message, title = '提示') => {
    await open('alert', { title, message, confirmText: '知道了' });
  }, [open]);

  const confirm = useCallback<AppDialogApi['confirm']>(async (options) => {
    const result = await open('confirm', {
      confirmText: '确定',
      cancelText: '取消',
      ...(typeof options === 'string' ? { message: options } : options),
    });
    return result === true;
  }, [open]);

  const prompt = useCallback<AppDialogApi['prompt']>(async (options) => {
    const result = await open('prompt', {
      title: '请输入',
      confirmText: '确定',
      cancelText: '取消',
      ...(typeof options === 'string' ? { message: options } : options),
    });
    return typeof result === 'string' ? result : null;
  }, [open]);

  const DialogHost = useCallback(() => {
    if (!dialog) return null;
    const isPrompt = dialog.kind === 'prompt';
    const isAlert = dialog.kind === 'alert';
    const title = dialog.title || (isAlert ? '提示' : '确认');
    return createPortal(
      <div className="modal-overlay app-dialog-overlay" onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isAlert) close(false);
      }}>
        <div className="modal-card app-dialog-card" role="dialog" aria-modal="true" aria-label={title}>
          <div className="modal-header modal-header-with-close">
            <span className="modal-title">{title}</span>
            {!isAlert && (
              <button type="button" className="modal-close-btn" onClick={() => close(false)} aria-label="关闭">×</button>
            )}
          </div>
          <div className="modal-body app-dialog-body">
            <p>{dialog.message}</p>
            {isPrompt && (
              <input
                className="input"
                value={promptValue}
                placeholder={dialog.placeholder}
                autoFocus
                onChange={(e) => setPromptValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') close(promptValue.trim());
                  if (e.key === 'Escape') close(null);
                }}
              />
            )}
          </div>
          <div className="modal-footer">
            {!isAlert && (
              <button type="button" className="btn" onClick={() => close(isPrompt ? null : false)}>
                {dialog.cancelText || '取消'}
              </button>
            )}
            <button
              type="button"
              className={`btn ${dialog.danger ? 'btn-danger' : 'btn-primary'}`}
              onClick={() => close(isPrompt ? promptValue.trim() : true)}
            >
              {dialog.confirmText || '确定'}
            </button>
          </div>
        </div>
      </div>,
      document.body,
    );
  }, [close, dialog, promptValue]);

  return { alert, confirm, prompt, DialogHost };
}

export function AppDialogProvider({ children }: { children: ReactNode }) {
  const { alert, confirm, prompt, DialogHost } = useAppDialog();
  const value = useMemo(() => ({ alert, confirm, prompt }), [alert, confirm, prompt]);

  return (
    <AppDialogContext.Provider value={value}>
      {children}
      <DialogHost />
    </AppDialogContext.Provider>
  );
}

export function useDialog() {
  const dialog = useContext(AppDialogContext);
  if (!dialog) {
    throw new Error('useDialog must be used within AppDialogProvider');
  }
  return dialog;
}
