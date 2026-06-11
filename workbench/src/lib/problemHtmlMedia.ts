export type ProblemMediaFile = {
  path: string;
  bytes: Uint8Array;
  mime: string;
};

const MEDIA_PATH_IMG_RE = /<img\b([^>]*)>/gi;

function base64ToUint8Array(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary);
}

function mimeToExt(mime: string) {
  const normalized = mime.toLowerCase();
  if (normalized.includes('png')) return 'png';
  if (normalized.includes('webp')) return 'webp';
  if (normalized.includes('gif')) return 'gif';
  return 'jpg';
}

function mimeFromPath(filePath: string) {
  const ext = filePath.split('.').pop()?.toLowerCase();
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  return 'image/jpeg';
}

function parseDataUrl(dataUrl: string) {
  const match = dataUrl.match(/^data:image\/([^;]+);base64,(.+)$/);
  if (!match) return null;
  return { mime: match[1], b64: match[2] };
}

export function extractDataUrlImagesFromHtml(html: string, namePrefix: string): { html: string; files: ProblemMediaFile[] } {
  if (!html || !html.includes('data:image')) return { html, files: [] };
  const files: ProblemMediaFile[] = [];
  let index = 0;
  const nextHtml = html.replace(/<img\b([^>]*)>/gi, (full, attrs) => {
    const srcMatch = attrs.match(/\ssrc=(["'])(data:image\/[^"']+)\1/i);
    if (!srcMatch) return full;
    const parsed = parseDataUrl(srcMatch[2]);
    if (!parsed) return full;
    const path = `media/${namePrefix}_${index}.${mimeToExt(parsed.mime)}`;
    files.push({
      path,
      bytes: base64ToUint8Array(parsed.b64),
      mime: `image/${parsed.mime.replace(/^image\//, '')}`,
    });
    index += 1;
    const newAttrs = attrs.replace(srcMatch[0], ` src="${path}"`);
    return `<img${newAttrs}>`;
  });
  return { html: nextHtml, files };
}

export function inlineMediaPathsInHtml(
  html: string,
  readFile: (path: string) => Uint8Array | null,
): string {
  if (!html || !html.includes('media/')) return html;
  return html.replace(MEDIA_PATH_IMG_RE, (full, attrs) => {
    const srcMatch = attrs.match(/\ssrc=(["'])(media\/[^"']+)\1/i);
    if (!srcMatch) return full;
    const bytes = readFile(srcMatch[2]);
    if (!bytes) return full;
    const mime = mimeFromPath(srcMatch[2]);
    const b64 = uint8ArrayToBase64(bytes);
    const newAttrs = attrs.replace(srcMatch[0], ` src="data:${mime};base64,${b64}"`);
    return `<img${newAttrs}>`;
  });
}

export function processProblemRowForExport(
  row: Record<string, string>,
  rowKey: string,
): { row: Record<string, string>; files: ProblemMediaFile[] } {
  const next = { ...row };
  const files: ProblemMediaFile[] = [];
  for (const field of ['description', 'measures', 'remark'] as const) {
    const extracted = extractDataUrlImagesFromHtml(next[field] || '', `${rowKey}_${field}`);
    next[field] = extracted.html;
    files.push(...extracted.files);
  }
  return { row: next, files };
}

export function restoreProblemRowMedia(
  row: Record<string, string>,
  readFile: (path: string) => Uint8Array | null,
): Record<string, string> {
  const next = { ...row };
  for (const field of ['description', 'measures', 'remark'] as const) {
    next[field] = inlineMediaPathsInHtml(next[field] || '', readFile);
  }
  return next;
}

/** Excel 列索引（0-based），与问题库表头「问题描述/处理措施/备注」一致 */
export function problemMediaColumnFromPath(filePath: string): number {
  if (filePath.includes('_description')) return 4;
  if (filePath.includes('_measures')) return 5;
  if (filePath.includes('_remark')) return 6;
  return 4;
}

export function isValidProblemImportRow(row: Record<string, string>) {
  const joined = Object.values(row).join(' ');
  if (/序号/.test(joined) && !row.description && !row.project_name) return false;
  const hasText = Boolean(
    row.project_name?.trim()
    || row.description?.trim()
    || row.measures?.trim()
    || row.remark?.trim()
    || row.occurred_at?.trim()
    || row.category_name?.trim()
    || row.problem_type?.trim(),
  );
  if (hasText) return true;
  return /<img\b/i.test(
    [row.description, row.measures, row.remark].join(' '),
  );
}
