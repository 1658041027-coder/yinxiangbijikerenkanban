import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import type { Cell, Sheet } from '@fortune-sheet/core';
import type { SheetConfig } from '@fortune-sheet/core';

export type XlsxStyleBook = {
  CellXf: XlsxCellXf[];
  Fonts: XlsxFont[];
  Fills: XlsxFill[];
};

type XlsxCellXf = {
  numFmtId?: number;
  fontId?: number;
  fillId?: number;
  borderId?: number;
  xfId?: number;
  applyAlignment?: boolean;
  applyFont?: boolean;
  applyFill?: boolean;
  alignment?: {
    horizontal?: string;
    vertical?: string;
    wrapText?: boolean;
    textRotation?: number | string;
  };
};

type XlsxFont = {
  name?: string;
  sz?: number;
  bold?: boolean | number;
  italic?: boolean | number;
  underline?: number;
  strike?: boolean | number;
  color?: { rgb?: string; theme?: number; tint?: number };
};

type XlsxFill = {
  patternType?: string;
  fgColor?: { rgb?: string; theme?: number; tint?: number };
  bgColor?: { rgb?: string; theme?: number; tint?: number };
};

function decodeXmlEntities(value: string) {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function parseBoolAttr(value: string | undefined) {
  if (value == null) return false;
  return value === '1' || value === 'true';
}

function parseCellStyleXfsFromXml(stylesXml: string): XlsxCellXf[] {
  const block = stylesXml.match(/<(?:\w+:)?cellStyleXfs[^>]*>([\s\S]*?)<\/(?:\w+:)?cellStyleXfs>/i)?.[1];
  if (!block) return [];
  return parseXfBlock(block);
}

function parseXfBlock(block: string): XlsxCellXf[] {
  const xfs: XlsxCellXf[] = [];
  const re = /<(?:\w+:)?xf\b([^>]*)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?xf>)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block))) {
    const attrs = m[1];
    const inner = m[2] || '';
    const xf: XlsxCellXf = {};
    const numFmtId = attrs.match(/\bnumFmtId="(\d+)"/i)?.[1];
    const fontId = attrs.match(/\bfontId="(\d+)"/i)?.[1];
    const fillId = attrs.match(/\bfillId="(\d+)"/i)?.[1];
    const borderId = attrs.match(/\bborderId="(\d+)"/i)?.[1];
    const xfId = attrs.match(/\bxfId="(\d+)"/i)?.[1];
    if (numFmtId) xf.numFmtId = Number(numFmtId);
    if (fontId) xf.fontId = Number(fontId);
    if (fillId) xf.fillId = Number(fillId);
    if (borderId) xf.borderId = Number(borderId);
    if (xfId) xf.xfId = Number(xfId);
    xf.applyAlignment = parseBoolAttr(attrs.match(/\bapplyAlignment="([^"]+)"/i)?.[1]);
    xf.applyFont = parseBoolAttr(attrs.match(/\bapplyFont="([^"]+)"/i)?.[1]);
    xf.applyFill = parseBoolAttr(attrs.match(/\bapplyFill="([^"]+)"/i)?.[1]);

    const alignTag = inner.match(/<(?:\w+:)?alignment\b([^>]*)(?:\/>|>)/i);
    if (alignTag) {
      const a = alignTag[1];
      xf.alignment = {
        horizontal: a.match(/\bhorizontal="([^"]+)"/i)?.[1],
        vertical: a.match(/\bvertical="([^"]+)"/i)?.[1],
        wrapText: parseBoolAttr(a.match(/\bwrapText="([^"]+)"/i)?.[1]),
        textRotation: a.match(/\btextRotation="([^"]+)"/i)?.[1],
      };
    }
    xfs.push(xf);
  }
  return xfs;
}

function resolveCellXf(xf: XlsxCellXf | undefined, baseXfs: XlsxCellXf[]): XlsxCellXf | undefined {
  if (!xf) return undefined;
  const base = xf.xfId != null ? baseXfs[xf.xfId] : undefined;
  const alignment = xf.applyAlignment !== false && xf.alignment
    ? xf.alignment
    : base?.alignment;
  const fontId = xf.applyFont !== false && xf.fontId != null ? xf.fontId : base?.fontId;
  const fillId = xf.applyFill !== false && xf.fillId != null ? xf.fillId : base?.fillId;
  return { ...base, ...xf, alignment, fontId, fillId };
}

function mapHorizontalAlign(value: string | undefined): number | undefined {
  switch (value) {
    case 'center':
    case 'centerContinuous':
    case 'distributed':
    case 'justify':
      return 0;
    case 'right':
      return 2;
    case 'left':
    case 'fill':
    case 'general':
    default:
      return value ? 1 : undefined;
  }
}

function mapVerticalAlign(value: string | undefined): number | undefined {
  switch (value) {
    case 'center':
    case 'distributed':
    case 'justify':
      return 0;
    case 'bottom':
      return 2;
    case 'top':
    default:
      return value ? 1 : undefined;
  }
}

function toHexColor(color?: { rgb?: string }) {
  const rgb = color?.rgb;
  if (!rgb) return undefined;
  const hex = rgb.replace(/^#/, '').slice(-6);
  return hex ? `#${hex}` : undefined;
}

function applyFontStyle(cell: Cell, font: XlsxFont | undefined) {
  if (!font) return;
  if (font.bold) cell.bl = 1;
  if (font.italic) cell.it = 1;
  if (font.strike) cell.cl = 1;
  if (font.underline) {
    if (font.underline === 2) cell.un = 2;
    else if (font.underline) cell.un = 1;
  }
  if (font.sz) cell.fs = Math.round(font.sz);
  const fc = toHexColor(font.color);
  if (fc) cell.fc = fc;
}

function applyFillStyle(cell: Cell, fill: XlsxFill | undefined) {
  if (!fill || fill.patternType === 'none') return;
  const bg = toHexColor(fill.fgColor) || toHexColor(fill.bgColor);
  if (bg && bg !== '#ffffff' && bg !== '#FFFFFF') cell.bg = bg;
}

export function applyXlsxStyleToCell(
  cell: Cell,
  styleIndex: number | undefined,
  styles: XlsxStyleBook | undefined,
  baseXfs: XlsxCellXf[] = [],
) {
  if (!styles || styleIndex == null) return;
  const xf = resolveCellXf(styles.CellXf[styleIndex], baseXfs);
  if (!xf) return;

  const ht = mapHorizontalAlign(xf.alignment?.horizontal);
  if (ht != null) cell.ht = ht;
  const vt = mapVerticalAlign(xf.alignment?.vertical);
  if (vt != null) cell.vt = vt;
  if (xf.alignment?.wrapText) cell.tb = 2;

  if (xf.fontId != null) applyFontStyle(cell, styles.Fonts[xf.fontId]);
  if (xf.fillId != null) applyFillStyle(cell, styles.Fills[xf.fillId]);
}

function parseSheetStyleMap(sheetXml: string) {
  const map = new Map<string, number>();
  const re = /<(?:\w+:)?c\b([^>]*)\/?>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sheetXml))) {
    const attrs = m[1];
    const addr = attrs.match(/\br="([^"]+)"/i)?.[1];
    const style = attrs.match(/\bs="(\d+)"/i)?.[1];
    if (addr && style) map.set(addr, Number(style));
  }
  return map;
}

async function readWorkbookSheetPaths(zip: JSZip) {
  const wbXml = await zip.file('xl/workbook.xml')?.async('text');
  const relsXml = await zip.file('xl/_rels/workbook.xml.rels')?.async('text');
  if (!wbXml || !relsXml) return [];

  const relMap = new Map<string, string>();
  for (const m of relsXml.matchAll(/Id="([^"]+)"[^>]*Target="([^"]+)"/g)) {
    const target = m[2].replace(/^\.\.\//, 'xl/');
    relMap.set(m[1], target.startsWith('xl/') ? target : `xl/${target}`);
  }

  const sheets: { name: string; path: string }[] = [];
  for (const m of wbXml.matchAll(/<(?:\w+:)?sheet\b[^>]*\bname="([^"]*)"[^>]*\br:id="([^"]+)"/gi)) {
    const path = relMap.get(m[2]);
    if (path) sheets.push({ name: decodeXmlEntities(m[1]), path });
  }
  return sheets;
}

function parseSheetPane(xml: string): Sheet['frozen'] | undefined {
  const paneMatch = xml.match(/<(?:\w+:)?pane\b([^>]*)(?:\/>|>)/i);
  if (!paneMatch) return undefined;
  const attrs = paneMatch[1];
  const state = attrs.match(/\bstate="([^"]+)"/i)?.[1];
  if (state && state !== 'frozen') return undefined;
  const xSplit = Number(attrs.match(/\bxSplit="(\d+)"/i)?.[1] || 0);
  const ySplit = Number(attrs.match(/\bySplit="(\d+)"/i)?.[1] || 0);
  if (xSplit <= 0 && ySplit <= 0) return undefined;

  if (xSplit > 0 && ySplit > 0) {
    return {
      type: 'rangeBoth',
      range: { row_focus: ySplit - 1, column_focus: xSplit - 1 },
    };
  }
  if (ySplit > 0) {
    return {
      type: 'rangeRow',
      range: { row_focus: ySplit - 1, column_focus: 0 },
    };
  }
  return {
    type: 'rangeColumn',
    range: { row_focus: 0, column_focus: xSplit - 1 },
  };
}

export function extractAutofilter(ws: XLSX.WorkSheet) {
  const af = ws['!autofilter'];
  if (!af) return {};
  const ref = typeof af.ref === 'string' ? af.ref : XLSX.utils.encode_range(af.ref);
  const range = XLSX.utils.decode_range(ref);
  return {
    filter_select: {
      row: [range.s.r, range.e.r] as [number, number],
      column: [range.s.c, range.e.c] as [number, number],
    },
  };
}

export async function extractWorkbookStyleContext(arrayBuffer: ArrayBuffer) {
  const zip = await JSZip.loadAsync(arrayBuffer);
  const stylesXml = await zip.file('xl/styles.xml')?.async('text');
  const baseXfs = stylesXml ? parseCellStyleXfsFromXml(stylesXml) : [];

  const sheetPaths = await readWorkbookSheetPaths(zip);
  const styleMaps: Map<string, number>[] = [];
  const frozenList: Array<Sheet['frozen'] | undefined> = [];
  for (const sheet of sheetPaths) {
    const xml = await zip.file(sheet.path)?.async('text');
    styleMaps.push(xml ? parseSheetStyleMap(xml) : new Map());
    frozenList.push(xml ? parseSheetPane(xml) : undefined);
  }
  return { baseXfs, styleMaps, sheetPaths, frozenList };
}

export function getCellStyleIndex(
  styleMaps: Map<string, number>[],
  sheetIndex: number,
  r: number,
  c: number,
) {
  const addr = XLSX.utils.encode_cell({ r, c });
  return styleMaps[sheetIndex]?.get(addr);
}

export function extractSheetLayoutConfig(ws: XLSX.WorkSheet): Partial<SheetConfig> {
  const rowlen: Record<string, number> = {};
  const columnlen: Record<string, number> = {};
  const rowhidden: Record<string, number> = {};
  const colhidden: Record<string, number> = {};

  for (let i = 0; i < (ws['!rows']?.length || 0); i += 1) {
    const row = ws['!rows']?.[i];
    if (!row) continue;
    if (row.hpx) rowlen[i] = Math.round(row.hpx);
    else if (row.hpt) rowlen[i] = Math.round(row.hpt / (72 / 96));
    if (row.hidden) rowhidden[i] = 0;
  }

  for (let i = 0; i < (ws['!cols']?.length || 0); i += 1) {
    const col = ws['!cols']?.[i];
    if (!col) continue;
    if (col.wpx) columnlen[i] = Math.round(col.wpx);
    else if (col.wch) columnlen[i] = Math.round((col.wch - 0.83) * 8 + 5);
    else if (col.width) columnlen[i] = Math.round(col.width);
    if (col.hidden) colhidden[i] = 0;
  }

  const config: Partial<SheetConfig> = {};
  if (Object.keys(rowlen).length) config.rowlen = rowlen;
  if (Object.keys(columnlen).length) config.columnlen = columnlen;
  if (Object.keys(rowhidden).length) config.rowhidden = rowhidden;
  if (Object.keys(colhidden).length) config.colhidden = colhidden;
  return config;
}

export function toStyleBook(styles: XLSX.WorkBook['Styles']): XlsxStyleBook | undefined {
  if (!styles) return undefined;
  return {
    CellXf: (styles.CellXf || []) as XlsxCellXf[],
    Fonts: (styles.Fonts || []) as XlsxFont[],
    Fills: (styles.Fills || []) as XlsxFill[],
  };
}
