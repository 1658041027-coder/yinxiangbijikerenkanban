/** Fortune Sheet 卸载后偶发残留在 document.body 的节点会挡住其它页面的输入框点击 */
const BODY_ARTIFACT_SELECTORS = [
  '#luckysheet-input-box',
  '#luckysheet-rich-text-editor',
  '#luckysheet-modal-dialog-mask',
  '.luckysheet-wa-calculate',
  'body > .fortune-popover-backdrop',
];

let fortuneSheetMountCount = 0;
let cleanupTimer: ReturnType<typeof window.setTimeout> | undefined;

export function fortuneSheetMount() {
  if (cleanupTimer !== undefined) {
    window.clearTimeout(cleanupTimer);
    cleanupTimer = undefined;
  }
  fortuneSheetMountCount += 1;
}

/** 仅在所有 Fortune 实例都卸载后再清理 DOM，避免只读→编辑切换时误删编辑实例依赖的节点 */
export function fortuneSheetUnmount() {
  fortuneSheetMountCount = Math.max(0, fortuneSheetMountCount - 1);
  if (fortuneSheetMountCount > 0) return;
  if (cleanupTimer !== undefined) window.clearTimeout(cleanupTimer);
  cleanupTimer = window.setTimeout(() => {
    cleanupFortuneSheetDomArtifacts();
    cleanupTimer = undefined;
  }, 120);
}

export function cleanupFortuneSheetDomArtifacts() {
  for (const selector of BODY_ARTIFACT_SELECTORS) {
    document.querySelectorAll(selector).forEach((el) => el.remove());
  }
}
