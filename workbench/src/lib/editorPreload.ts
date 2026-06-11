let editorModulePromise: Promise<typeof import('@/components/RichEditor')> | null = null;
let editorReady = false;

export function isRichEditorPreloaded() {
  return editorReady;
}

export function preloadRichEditorModule() {
  editorModulePromise ??= import('@/components/RichEditor').then((mod) => {
    editorReady = true;
    return mod;
  });
  return editorModulePromise;
}
