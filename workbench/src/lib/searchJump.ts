export type SearchJumpTarget = {
  page_number?: number;
  chapter_index?: number;
  sheet_name?: string;
  cell_ref?: string;
  row_index?: number;
  col_index?: number;
};

export function searchJumpActionLabel(target: SearchJumpTarget): string {
  if (target.page_number) return `跳转到第 ${target.page_number} 页 →`;
  if (target.chapter_index != null) return `跳转到第 ${target.chapter_index + 1} 章 →`;
  if (target.cell_ref && target.sheet_name) {
    return `跳转到 ${target.sheet_name}!${target.cell_ref} →`;
  }
  if (target.cell_ref) return `跳转到 ${target.cell_ref} →`;
  return '点击查看并定位 →';
}
