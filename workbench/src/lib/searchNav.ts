import type { RecordsTab } from '@/lib/recordsNav';
import type { ProjectLedgerFocus } from '@/lib/projectsNav';
import type { KnowledgeFocus } from '@/lib/knowledgeNav';
import type { SearchHit } from '@/lib/searchIndex';
import type { SearchJumpTarget } from '@/lib/searchJump';

export type SearchFocus =
  | { page: 'records'; tab: RecordsTab; id: string }
  | ({ page: 'knowledge'; itemId: string; highlightQuery?: string } & SearchJumpTarget)
  | { page: 'projects'; projectId: string; moduleId?: string; rowId?: string; noteId?: string }
  | { page: 'problems'; id: string }
  | { page: 'quiz'; id: string };

const DOC_TYPE_LABELS: Record<string, string> = {
  important_note: '重要记事',
  task: '任务记录',
  todo: '待办事项',
  meeting: '会议记录',
  problem: '问题库',
  knowledge: '知识库笔记',
  knowledge_file: '知识库文件',
  project_note: '项目笔记',
  ledger_row: '项目台账',
  quiz: '题库',
};

export function searchDocTypeLabel(docType: string) {
  return DOC_TYPE_LABELS[docType] || docType;
}

export function resolveSearchFocus(
  hit: SearchHit,
  modules: Array<Record<string, string>>,
  keyword?: string,
): SearchFocus | null {
  const { doc_type: type, doc_id: id } = hit;
  const jumpKeyword = hit.matched_keyword || keyword;
  if (!id) return null;

  switch (type) {
    case 'important_note':
      return { page: 'records', tab: 'important', id };
    case 'task':
      return { page: 'records', tab: 'tasks', id };
    case 'todo':
      return { page: 'records', tab: 'todos', id };
    case 'meeting':
      return { page: 'records', tab: 'meetings', id };
    case 'knowledge':
    case 'knowledge_file':
      return {
        page: 'knowledge',
        itemId: id,
        highlightQuery: jumpKeyword?.trim() || undefined,
        page_number: hit.page_number,
        chapter_index: hit.chapter_index,
        sheet_name: hit.sheet_name,
        cell_ref: hit.cell_ref,
        row_index: hit.row_index,
        col_index: hit.col_index,
      };
    case 'problem':
      return { page: 'problems', id };
    case 'quiz':
      return { page: 'quiz', id };
    case 'project_note':
      if (hit.project_id) return { page: 'projects', projectId: hit.project_id, noteId: id };
      return null;
    case 'ledger_row': {
      const moduleId = hit.module_id || hit.project_id || '';
      const mod = modules.find((m) => m.id === moduleId);
      if (!mod?.project_id) return null;
      return { page: 'projects', projectId: mod.project_id, moduleId: mod.id, rowId: id };
    }
    default:
      return null;
  }
}

export type { ProjectLedgerFocus };

export function resolveKnowledgeSearchHit(hit: SearchHit, keyword: string): KnowledgeFocus {
  const highlight = (hit.matched_keyword || keyword).trim() || undefined;
  return {
    itemId: hit.doc_id,
    highlightQuery: highlight,
    pdfPage: hit.page_number,
    page_number: hit.page_number,
    chapter_index: hit.chapter_index,
    sheet_name: hit.sheet_name,
    cell_ref: hit.cell_ref,
    row_index: hit.row_index,
    col_index: hit.col_index,
  };
}
