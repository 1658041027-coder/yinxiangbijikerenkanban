import fs from 'fs';
import { getDb } from './database.js';
import { extractTextFromFile, stripHtml } from './extract.js';
import { getKnowledgeFileText } from './knowledgeFileText.js';

export type SearchDocument = {
  id: string;
  doc_id: string;
  doc_type: string;
  title: string;
  content: string;
  folder_id?: string;
  project_id?: string;
  module_id?: string;
};

function doc(
  docType: string,
  docId: string,
  title: string,
  parts: Array<string | undefined>,
  extra: Partial<SearchDocument> = {},
): SearchDocument {
  return {
    id: `${docType}:${docId}`,
    doc_id: docId,
    doc_type: docType,
    title: title.trim(),
    content: parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim(),
    ...extra,
  };
}

function parseModuleRow(row: Record<string, string>) {
  try {
    return JSON.parse(row.data_json || '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

function decodeHtmlEntities(text: string) {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function extractKnowledgeSearchTextFromHtml(item: Record<string, string>) {
  const html = item.content_html || '';
  const excelMatch = html.match(/<pre[^>]*class="[^"]*excel-search-text[^"]*"[^>]*>([\s\S]*?)<\/pre>/i);
  if (excelMatch?.[1]) {
    return decodeHtmlEntities(excelMatch[1]).replace(/\s+/g, ' ').trim();
  }
  const wordMatch = html.match(/<pre[^>]*class="[^"]*word-search-text[^"]*"[^>]*>([\s\S]*?)<\/pre>/i);
  if (wordMatch?.[1]) {
    return decodeHtmlEntities(wordMatch[1]).replace(/\s+/g, ' ').trim();
  }
  return stripHtml(html);
}

async function extractKnowledgeSearchText(item: Record<string, string>) {
  const fromHtml = extractKnowledgeSearchTextFromHtml(item);
  if (fromHtml.length > 40) return fromHtml;

  const itemId = item.id || '';
  const filePath = (item.file_path || '').trim();
  if (itemId && filePath && !filePath.startsWith('data:') && !filePath.startsWith('workbench-blob://')) {
    const cached = getKnowledgeFileText(itemId, filePath);
    if (cached) return cached;
  }

  if (!filePath || filePath.startsWith('data:') || filePath.startsWith('workbench-blob://')) {
    return fromHtml;
  }
  if (!fs.existsSync(filePath)) return fromHtml;

  try {
    const extracted = await extractTextFromFile(filePath);
    const text = extracted.text;
    const trimmed = text.replace(/\s+/g, ' ').trim();
    if (trimmed) return trimmed.slice(0, 500_000);
  } catch {
    /* fallback */
  }
  return fromHtml;
}

export async function buildAllSearchDocuments(): Promise<SearchDocument[]> {
  const db = getDb();
  const docs: SearchDocument[] = [];

  const importantNotes = db.prepare('SELECT * FROM important_notes').all() as Array<Record<string, string>>;
  for (const r of importantNotes) {
    docs.push(doc('important_note', r.id, r.event || '重要记事', [r.location, r.event, r.remark, r.memo]));
  }

  const tasks = db.prepare('SELECT * FROM task_records').all() as Array<Record<string, string>>;
  for (const r of tasks) {
    docs.push(doc('task', r.id, r.description || '任务', [r.description, r.result, r.remark, r.memo]));
  }

  const todos = db.prepare('SELECT * FROM todos').all() as Array<Record<string, string>>;
  for (const r of todos) {
    docs.push(doc('todo', r.id, r.title || '待办', [r.title, r.remark, r.memo]));
  }

  const meetings = db.prepare('SELECT * FROM meetings').all() as Array<Record<string, string>>;
  for (const r of meetings) {
    docs.push(doc('meeting', r.id, r.title || '会议', [r.title, r.participants, stripHtml(r.summary || ''), r.memo]));
  }

  const problems = db.prepare('SELECT * FROM problem_library').all() as Array<Record<string, string>>;
  for (const r of problems) {
    docs.push(doc('problem', r.id, r.project_name || '问题', [r.description, r.measures, r.remark]));
  }

  const knowledgeItems = db.prepare('SELECT * FROM knowledge_items').all() as Array<Record<string, string>>;
  for (const r of knowledgeItems) {
    const docType = r.item_type === 'file' ? 'knowledge_file' : 'knowledge';
    const content = await extractKnowledgeSearchText(r);
    docs.push(doc(docType, r.id, r.title || '知识库', [r.title, content], { folder_id: r.folder_id || '' }));
  }

  const projectNotes = db.prepare('SELECT * FROM project_notes').all() as Array<Record<string, string>>;
  for (const r of projectNotes) {
    docs.push(doc('project_note', r.id, r.title || '项目笔记', [r.title, stripHtml(r.content_html || '')], { project_id: r.project_id || '' }));
  }

  const quiz = db.prepare('SELECT * FROM quiz_questions').all() as Array<Record<string, string>>;
  for (const r of quiz) {
    docs.push(doc('quiz', r.id, r.stem || '题目', [r.stem, r.options_json, r.answer]));
  }

  const modules = db.prepare('SELECT id, project_id, name FROM project_modules').all() as Array<Record<string, string>>;
  const moduleRows = db.prepare('SELECT * FROM module_rows').all() as Array<Record<string, string>>;
  for (const row of moduleRows) {
    const mod = modules.find((m) => m.id === row.module_id);
    const data = parseModuleRow(row);
    const title = data['材料名称'] || data['问题描述'] || data['单位工程名称'] || mod?.name || '台账行';
    docs.push(doc('ledger_row', row.id, String(title), Object.values(data), {
      project_id: mod?.project_id || '',
      module_id: row.module_id || '',
    }));
  }

  return docs;
}
