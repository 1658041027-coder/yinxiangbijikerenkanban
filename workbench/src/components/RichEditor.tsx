import { useEditor, EditorContent, ReactNodeViewRenderer } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import Image from '@tiptap/extension-image';
import TextStyle from '@tiptap/extension-text-style';
import { Extension, Mark, Node, mergeAttributes } from '@tiptap/core';
import { useEffect, useRef, useState } from 'react';
import {
  buildEditorFileDownloadAttrs,
  buildEditorFilePreviewAttrs,
  buildFaithfulSrcdoc,
  canPreviewFileInEditor,
  fileTypeIcon,
} from '@/lib/editorFilePreview';
import { EditorFilePreviewView } from '@/components/EditorFilePreviewView';
import {
  deleteTableTemplate,
  formatTableTemplateLabel,
  loadTableTemplates,
  saveTableTemplate,
  type TableTemplate,
} from '@/lib/tableTemplates';
import { useDialog, type AppDialogApi } from '@/components/AppDialog';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Image as ImageIcon,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link2,
  Link2Off,
  List,
  ListOrdered,
  Maximize2,
  Minimize2,
  Redo2,
  Strikethrough,
  Table,
  Trash2,
  Underline,
  Undo2,
  Video,
} from 'lucide-react';

export type RichEditorDialog = AppDialogApi;

export interface RichEditorProps {
  content: string;
  onChange: (html: string) => void;
  placeholder?: string;
  minHeight?: number;
  enableFullscreen?: boolean;
  dialog?: RichEditorDialog;
}

const FONT_FAMILIES = [
  { label: '默认正文', value: '' },
  { label: '宋体', value: 'SimSun, serif' },
  { label: '黑体', value: 'SimHei, sans-serif' },
  { label: '楷体', value: 'KaiTi, serif' },
  { label: 'Arial', value: 'Arial, sans-serif' },
];

const FONT_SIZES = ['12px', '14px', '16px', '18px', '20px', '24px', '28px', '32px'];

const UnderlineMark = Mark.create({
  name: 'underline',
  parseHTML: () => [
    { tag: 'u' },
    { style: 'text-decoration', consuming: false, getAttrs: (value) => String(value).includes('underline') && null },
  ],
  renderHTML: ({ HTMLAttributes }) => ['u', mergeAttributes(HTMLAttributes), 0],
  addCommands() {
    return {
      toggleUnderline: () => ({ commands }: { commands: { toggleMark: (name: string) => boolean } }) => commands.toggleMark(this.name),
    } as never;
  },
});

const LinkMark = Mark.create({
  name: 'linkMark',
  inclusive: false,
  addAttributes() {
    return { href: { default: null } };
  },
  parseHTML: () => [{ tag: 'a[href]' }],
  renderHTML: ({ HTMLAttributes }) => ['a', mergeAttributes(HTMLAttributes, { target: '_blank', rel: 'noreferrer' }), 0],
});

const InlineStyles = Extension.create({
  name: 'inlineStyles',
  addGlobalAttributes() {
    return [
      {
        types: ['textStyle'],
        attributes: {
          fontSize: {
            default: null,
            parseHTML: (el) => (el as HTMLElement).style.fontSize || null,
            renderHTML: (attrs) => (attrs.fontSize ? { style: `font-size: ${attrs.fontSize}` } : {}),
          },
          fontFamily: {
            default: null,
            parseHTML: (el) => (el as HTMLElement).style.fontFamily || null,
            renderHTML: (attrs) => (attrs.fontFamily ? { style: `font-family: ${attrs.fontFamily}` } : {}),
          },
          color: {
            default: null,
            parseHTML: (el) => (el as HTMLElement).style.color || null,
            renderHTML: (attrs) => (attrs.color ? { style: `color: ${attrs.color}` } : {}),
          },
          backgroundColor: {
            default: null,
            parseHTML: (el) => (el as HTMLElement).style.backgroundColor || null,
            renderHTML: (attrs) => (attrs.backgroundColor ? { style: `background-color: ${attrs.backgroundColor}` } : {}),
          },
        },
      },
      {
        types: ['paragraph', 'heading'],
        attributes: {
          textAlign: {
            default: null,
            parseHTML: (el) => (el as HTMLElement).style.textAlign || null,
            renderHTML: (attrs) => (attrs.textAlign ? { style: `text-align: ${attrs.textAlign}` } : {}),
          },
          marginLeft: {
            default: null,
            parseHTML: (el) => (el as HTMLElement).style.marginLeft || null,
            renderHTML: (attrs) => (attrs.marginLeft ? { style: `margin-left: ${attrs.marginLeft}` } : {}),
          },
        },
      },
    ];
  },
});

const VideoBlock = Node.create({
  name: 'videoBlock',
  group: 'block',
  atom: true,
  addAttributes: () => ({ src: { default: '' }, title: { default: '' } }),
  parseHTML: () => [{ tag: 'video[data-editor-video]' }],
  renderHTML: ({ HTMLAttributes }) => [
    'video',
    mergeAttributes(HTMLAttributes, { 'data-editor-video': 'true', controls: 'true', class: 'editor-media' }),
  ],
});

const TableCell = Node.create({
  name: 'tableCell',
  content: 'block+',
  tableRole: 'cell',
  parseHTML: () => [{ tag: 'td' }, { tag: 'th' }],
  renderHTML: ({ HTMLAttributes }) => ['td', mergeAttributes(HTMLAttributes), 0],
});

const TableRow = Node.create({
  name: 'tableRow',
  content: 'tableCell+',
  tableRole: 'row',
  parseHTML: () => [{ tag: 'tr' }],
  renderHTML: ({ HTMLAttributes }) => ['tr', mergeAttributes(HTMLAttributes), 0],
});

const SimpleTable = Node.create({
  name: 'simpleTable',
  group: 'block',
  content: 'tableRow+',
  tableRole: 'table',
  isolating: true,
  parseHTML: () => [{ tag: 'table' }],
  renderHTML: ({ HTMLAttributes }) => ['table', mergeAttributes(HTMLAttributes, { class: 'editor-table' }), ['tbody', 0]],
});

const FilePreviewBlock = Node.create({
  name: 'filePreviewBlock',
  group: 'block',
  atom: true,
  addAttributes: () => ({
    fileName: { default: '' },
    fileSize: { default: '' },
    fileExt: { default: '' },
    previewMode: { default: 'html' },
    src: { default: '' },
    previewHtml: { default: '' },
  }),
  parseHTML: () => [
    {
      tag: 'div[data-editor-file-preview]',
      getAttrs: (element) => {
        const el = element as HTMLElement;
        const iframe = el.querySelector('iframe');
        const link = el.querySelector('a.editor-attachment');
        const fileName =
          el.getAttribute('data-file-name')
          || el.querySelector('.editor-file-name')?.textContent?.trim()
          || el.querySelector('.editor-file-preview-bar')?.textContent?.trim()
          || '';
        const fileSize = el.getAttribute('data-file-size') || el.querySelector('.editor-file-size')?.textContent?.trim() || '';
        const fileExt = el.getAttribute('data-file-ext') || '';
        const previewMode = el.getAttribute('data-preview-mode') || '';
        const encodedHtml = el.getAttribute('data-preview-html') || '';
        const previewHtml = encodedHtml ? decodePreviewHtml(encodedHtml) : extractSrcdocBody(iframe?.getAttribute('srcdoc') || '');

        if (link && !iframe && previewMode === 'download') {
          return {
            fileName,
            fileSize,
            fileExt,
            previewMode: 'download',
            src: link.getAttribute('href') || '',
            previewHtml: '',
          };
        }

        const src = iframe?.getAttribute('src') || el.getAttribute('data-src') || '';
        const mode = previewMode || (src.startsWith('data:application/pdf') ? 'pdf' : previewHtml ? 'html' : src ? 'pdf' : 'html');
        return {
          fileName,
          fileSize,
          fileExt,
          previewMode: mode,
          src,
          previewHtml,
        };
      },
    },
  ],
  renderHTML: ({ node }) => {
    const attrs = node.attrs as {
      fileName: string;
      fileSize: string;
      fileExt: string;
      previewMode: string;
      src: string;
      previewHtml: string;
    };
    const { fileName, fileSize, fileExt, previewMode, src, previewHtml } = attrs;
    const icon = fileTypeIcon(fileName);
    const extLabel = (fileExt || '').replace(/^\./, '').toUpperCase();

    let bodyChild: unknown;
    if (previewMode === 'pdf' && src) {
      bodyChild = ['iframe', { class: 'editor-file-iframe', src, title: fileName, loading: 'lazy' }];
    } else if (previewMode === 'download') {
      bodyChild = [
        'div',
        { class: 'editor-file-download-panel' },
        ['a', { class: 'editor-attachment', href: src, download: fileName, title: fileName }, `下载 ${fileName}`],
        ['p', { class: 'editor-file-tip' }, '此格式无法在编辑器内直接预览，请展开后下载查看。'],
      ];
    } else if ((previewMode === 'html' || previewMode === 'excel') && previewHtml) {
      bodyChild = [
        'iframe',
        {
          class: 'editor-file-iframe editor-file-iframe--doc',
          srcdoc: buildFaithfulSrcdoc(previewHtml),
          title: fileName,
          loading: 'lazy',
        },
      ];
    } else if (previewMode === 'excel' && src) {
      bodyChild = ['div', { class: 'editor-file-loading' }, '表格预览加载中…'];
    } else {
      bodyChild = ['div', { class: 'editor-file-tip' }, '暂无预览内容'];
    }

    const summaryChildren: unknown[] = [
      ['span', { class: 'editor-file-icon', 'aria-hidden': 'true' }, icon],
      ['span', { class: 'editor-file-name' }, fileName || '文件'],
    ];
    if (extLabel) summaryChildren.push(['span', { class: 'editor-file-ext' }, extLabel]);
    if (fileSize) summaryChildren.push(['span', { class: 'editor-file-size' }, fileSize]);
    summaryChildren.push(['span', { class: 'editor-file-toggle-hint' }, '预览']);

    return [
      'div',
      {
        'data-editor-file-preview': 'true',
        'data-file-name': fileName,
        'data-file-size': fileSize,
        'data-file-ext': fileExt,
        'data-preview-mode': previewMode,
        'data-src': src,
        'data-preview-html': previewHtml ? encodePreviewHtml(previewHtml) : '',
        class: 'editor-file-preview',
        contenteditable: 'false',
      },
      [
        'details',
        { class: 'editor-file-details' },
        ['summary', { class: 'editor-file-summary' }, ...summaryChildren],
        ['div', { class: 'editor-file-preview-body' }, bodyChild],
      ],
    ];
  },
  addNodeView() {
    return ReactNodeViewRenderer(EditorFilePreviewView);
  },
});

export function RichEditor({
  content,
  onChange,
  placeholder = '详细说明、记录内容…',
  minHeight = 200,
  enableFullscreen = true,
  dialog: dialogProp,
}: RichEditorProps) {
  const appDialog = useDialog();
  const dialog = dialogProp ?? appDialog;
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const tablePickerRef = useRef<HTMLDivElement | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [tablePickerOpen, setTablePickerOpen] = useState(false);
  const [tableRows, setTableRows] = useState(3);
  const [tableCols, setTableCols] = useState(3);
  const [tableWithHeader, setTableWithHeader] = useState(false);
  const [tableTemplates, setTableTemplates] = useState<TableTemplate[]>([]);
  const [templateName, setTemplateName] = useState('');
  const [fontSize, setFontSize] = useState('16px');
  const [fontFamily, setFontFamily] = useState('');
  const [textColor, setTextColor] = useState('#111827');
  const [highlightColor, setHighlightColor] = useState('#fff59d');
  const [dragOver, setDragOver] = useState(false);
  const dragDepthRef = useRef(0);

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit,
      Placeholder.configure({ placeholder }),
      TextStyle,
      InlineStyles,
      UnderlineMark,
      LinkMark,
      Image.configure({ allowBase64: true }),
      SimpleTable,
      TableRow,
      TableCell,
      VideoBlock,
      FilePreviewBlock,
    ],
    content,
    onUpdate: ({ editor: ed }) => onChange(ed.getHTML()),
  });

  useEffect(() => {
    if (editor && content !== editor.getHTML()) {
      editor.commands.setContent(content || '', false);
    }
  }, [content, editor]);

  useEffect(() => {
    if (tablePickerOpen) setTableTemplates(loadTableTemplates());
  }, [tablePickerOpen]);

  useEffect(() => {
    if (!tablePickerOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (!tablePickerRef.current?.contains(e.target as Node)) setTablePickerOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [tablePickerOpen]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFullscreen(false);
    };
    document.addEventListener('keydown', onKey);
    const html = document.documentElement;
    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = html.style.overflow;
    document.body.style.overflow = 'hidden';
    html.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevBodyOverflow;
      html.style.overflow = prevHtmlOverflow;
    };
  }, [fullscreen]);

  useEffect(() => () => {
    document.body.style.overflow = '';
    document.documentElement.style.overflow = '';
  }, []);

  if (!editor) return null;

  const paragraphValue = editor.isActive('blockquote')
    ? 'quote'
    : editor.isActive('heading', { level: 2 })
      ? 'h2'
      : editor.isActive('heading', { level: 3 })
        ? 'h3'
        : 'p';

  const setTextStyle = (attrs: Record<string, string | null>) => {
    editor.chain().focus().setMark('textStyle', attrs).run();
  };

  const setAlign = (textAlign: string) => {
    editor.chain().focus().updateAttributes('paragraph', { textAlign }).updateAttributes('heading', { textAlign }).run();
  };

  const adjustIndent = (delta: number) => {
    const node = editor.state.selection.$from.parent;
    const current = parseInt(String(node.attrs.marginLeft || '0').replace('px', ''), 10) || 0;
    const next = Math.max(0, current + delta * 24);
    editor
      .chain()
      .focus()
      .updateAttributes('paragraph', { marginLeft: next ? `${next}px` : null })
      .updateAttributes('heading', { marginLeft: next ? `${next}px` : null })
      .run();
  };

  const insertTable = (rows = tableRows, cols = tableCols, withHeader = tableWithHeader) => {
    editor.chain().focus().insertContent(buildTableHtml(rows, cols, withHeader)).run();
    setTablePickerOpen(false);
  };

  const applyTableTemplate = (tpl: TableTemplate) => {
    setTableRows(tpl.rows);
    setTableCols(tpl.cols);
    setTableWithHeader(tpl.withHeader);
  };

  const handleSaveTableTemplate = async () => {
    const name = templateName.trim();
    if (!name) {
      await dialog.alert('请输入模板名称');
      return;
    }
    saveTableTemplate({ name, rows: tableRows, cols: tableCols, withHeader: tableWithHeader });
    setTemplateName('');
    setTableTemplates(loadTableTemplates());
  };

  const handleDeleteTableTemplate = async (id: string) => {
    if (!await dialog.confirm({ title: '删除模板', message: '确定删除该表格模板？', confirmText: '删除', danger: true })) return;
    setTableTemplates(deleteTableTemplate(id));
  };

  const insertLink = async () => {
    const href = await dialog.prompt({ title: '插入链接', message: '请输入链接地址', placeholder: 'https://...' });
    if (!href) return;
    if (editor.state.selection.empty) {
      editor.chain().focus().insertContent(`<a href="${escapeAttr(href)}">${escapeHtml(href)}</a>`).run();
    } else {
      editor.chain().focus().setMark('linkMark', { href }).run();
    }
  };

  const insertDroppedFile = async (file: File) => {
    if (file.type.startsWith('image/')) {
      const src = await readFileAsDataUrl(file);
      editor.chain().focus().setImage({ src, alt: file.name, title: file.name }).run();
      return;
    }
    if (file.type.startsWith('video/')) {
      const src = await readFileAsDataUrl(file);
      editor.chain().focus().insertContent({ type: 'videoBlock', attrs: { src, title: file.name } }).run();
      return;
    }
    if (file.type.startsWith('audio/')) {
      const src = await readFileAsDataUrl(file);
      editor
        .chain()
        .focus()
        .insertContent(
          `<audio class="editor-audio" controls src="${escapeAttr(src)}" title="${escapeAttr(file.name)}"></audio>`,
        )
        .run();
      return;
    }
    if (canPreviewFileInEditor(file)) {
      const attrs = await buildEditorFilePreviewAttrs(file);
      editor.chain().focus().insertContent({ type: 'filePreviewBlock', attrs }).run();
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      await dialog.alert(`「${file.name}」超过 20MB，无法内嵌，请使用较小的文件或压缩后再拖入。`);
      return;
    }
    const attrs = await buildEditorFileDownloadAttrs(file);
    editor.chain().focus().insertContent({ type: 'filePreviewBlock', attrs }).run();
  };

  const handleDragEnter = (e: React.DragEvent) => {
    if (!dragHasFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (dragDepthRef.current === 0) return;
    dragDepthRef.current -= 1;
    if (dragDepthRef.current <= 0) {
      dragDepthRef.current = 0;
      setDragOver(false);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (!dragHasFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDrop = async (e: React.DragEvent) => {
    if (!dragHasFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setDragOver(false);
    const files = [...e.dataTransfer.files];
    if (!files.length) return;
    try {
      for (const file of files) {
        await insertDroppedFile(file);
      }
    } catch {
      await dialog.alert('文件插入失败，请重试或换用较小的文件');
    }
  };

  return (
    <div
      className={`editor-shell rich-editor-v2 ${fullscreen ? 'editor-fullscreen' : ''} ${dragOver ? 'editor-drag-over' : ''}`}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={(e) => void handleDrop(e)}
    >
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => pickFile(e, (file) => void insertDroppedFile(file))}
      />
      <input
        ref={videoInputRef}
        type="file"
        accept="video/*"
        hidden
        onChange={(e) => pickFile(e, (file) => void insertDroppedFile(file))}
      />

      <div className="rich-toolbar-wrap">
        <div className="rich-toolbar rich-toolbar-row">
          <select
            className="toolbar-select toolbar-select-paragraph"
            value={paragraphValue}
            onChange={(e) => {
              const value = e.target.value;
              if (value === 'p') editor.chain().focus().setParagraph().run();
              if (value === 'h2') editor.chain().focus().toggleHeading({ level: 2 }).run();
              if (value === 'h3') editor.chain().focus().toggleHeading({ level: 3 }).run();
              if (value === 'quote') editor.chain().focus().toggleBlockquote().run();
            }}
          >
            <option value="p">选择段落</option>
            <option value="h2">标题</option>
            <option value="h3">小标题</option>
            <option value="quote">引用</option>
          </select>

          <select
            className="toolbar-select toolbar-select-font"
            value={fontFamily}
            onChange={(e) => {
              const value = e.target.value;
              setFontFamily(value);
              setTextStyle({ fontFamily: value || null });
            }}
          >
            {FONT_FAMILIES.map((f) => (
              <option key={f.label} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>

          <select
            className="toolbar-select toolbar-select-size"
            value={fontSize}
            onChange={(e) => {
              setFontSize(e.target.value);
              setTextStyle({ fontSize: e.target.value });
            }}
          >
            {FONT_SIZES.map((size) => (
              <option key={size} value={size}>
                {size.replace('px', '')}
              </option>
            ))}
          </select>

          <span className="toolbar-divider" />

          <ToolbarIcon title="加粗" active={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()}>
            <Bold size={16} />
          </ToolbarIcon>
          <ToolbarIcon title="斜体" active={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()}>
            <Italic size={16} />
          </ToolbarIcon>
          <ToolbarIcon title="下划线" active={editor.isActive('underline')} onClick={() => editor.chain().focus().toggleMark('underline').run()}>
            <Underline size={16} />
          </ToolbarIcon>
          <ToolbarIcon title="删除线" active={editor.isActive('strike')} onClick={() => editor.chain().focus().toggleStrike().run()}>
            <Strikethrough size={16} />
          </ToolbarIcon>
          <ToolbarIcon
            title="清除格式"
            onClick={() => editor.chain().focus().unsetAllMarks().clearNodes().updateAttributes('paragraph', { marginLeft: null, textAlign: null }).run()}
          >
            <span className="toolbar-tx">T<sub>x</sub></span>
          </ToolbarIcon>

          <span className="toolbar-divider" />

          <label className="toolbar-color" title="字体颜色">
            <span className="toolbar-color-swatch" style={{ background: textColor }} />
            <input
              type="color"
              value={textColor}
              onChange={(e) => {
                setTextColor(e.target.value);
                setTextStyle({ color: e.target.value });
              }}
            />
          </label>
          <label className="toolbar-color toolbar-color-highlight" title="高亮">
            <span className="toolbar-color-swatch" style={{ background: highlightColor }} />
            <input
              type="color"
              value={highlightColor}
              onChange={(e) => {
                setHighlightColor(e.target.value);
                setTextStyle({ backgroundColor: e.target.value });
              }}
            />
          </label>

          <span className="toolbar-divider" />

          <ToolbarIcon title="左对齐" onClick={() => setAlign('left')}>
            <AlignLeft size={16} />
          </ToolbarIcon>
          <ToolbarIcon title="居中" onClick={() => setAlign('center')}>
            <AlignCenter size={16} />
          </ToolbarIcon>
          <ToolbarIcon title="右对齐" onClick={() => setAlign('right')}>
            <AlignRight size={16} />
          </ToolbarIcon>
          <ToolbarIcon title="两端对齐" onClick={() => setAlign('justify')}>
            <AlignJustify size={16} />
          </ToolbarIcon>

          <span className="toolbar-divider" />

          <ToolbarIcon title="项目符号" onClick={() => editor.chain().focus().toggleBulletList().run()}>
            <List size={16} />
          </ToolbarIcon>
          <ToolbarIcon title="编号列表" onClick={() => editor.chain().focus().toggleOrderedList().run()}>
            <ListOrdered size={16} />
          </ToolbarIcon>
          <ToolbarIcon title="减少缩进" onClick={() => adjustIndent(-1)}>
            <IndentDecrease size={16} />
          </ToolbarIcon>
          <ToolbarIcon title="增加缩进" onClick={() => adjustIndent(1)}>
            <IndentIncrease size={16} />
          </ToolbarIcon>
        </div>

        <div className="rich-toolbar rich-toolbar-row">
          <ToolbarIcon title="插入链接" onClick={() => void insertLink()}>
            <Link2 size={16} />
          </ToolbarIcon>
          <ToolbarIcon title="取消链接" onClick={() => editor.chain().focus().unsetMark('linkMark').run()}>
            <Link2Off size={16} />
          </ToolbarIcon>
          <div className="toolbar-table-wrap" ref={tablePickerRef}>
            <ToolbarIcon title="插入表格" active={tablePickerOpen} onClick={() => setTablePickerOpen((v) => !v)}>
              <Table size={16} />
            </ToolbarIcon>
            {tablePickerOpen && (
              <div className="table-insert-popover" onMouseDown={(e) => e.stopPropagation()}>
                <div className="table-insert-title">插入表格</div>
                <div className="table-insert-grid">
                  <label>
                    <span>行数</span>
                    <input
                      className="input"
                      type="number"
                      min={1}
                      max={20}
                      value={tableRows}
                      onChange={(e) => setTableRows(clampTableSize(e.target.value, 3))}
                    />
                  </label>
                  <label>
                    <span>列数</span>
                    <input
                      className="input"
                      type="number"
                      min={1}
                      max={20}
                      value={tableCols}
                      onChange={(e) => setTableCols(clampTableSize(e.target.value, 3))}
                    />
                  </label>
                </div>
                <label className="table-insert-header">
                  <input type="checkbox" checked={tableWithHeader} onChange={(e) => setTableWithHeader(e.target.checked)} />
                  首行作为表头
                </label>
                <div className="table-insert-preview">
                  {Array.from({ length: Math.min(tableRows, 6) }, (_, r) => (
                    <div key={r} className="table-insert-preview-row">
                      {Array.from({ length: Math.min(tableCols, 8) }, (_, c) => (
                        <span
                          key={c}
                          className={`table-insert-preview-cell ${tableWithHeader && r === 0 ? 'header' : ''}`}
                        />
                      ))}
                    </div>
                  ))}
                  {(tableRows > 6 || tableCols > 8) && <span className="table-insert-preview-more">…</span>}
                </div>
                <div className="table-insert-templates">
                  <div className="table-insert-templates-head">我的模板</div>
                  {tableTemplates.length === 0 ? (
                    <p className="table-insert-templates-empty">暂无模板，保存当前配置后可快速复用</p>
                  ) : (
                    <ul className="table-insert-template-list">
                      {tableTemplates.map((tpl) => (
                        <li key={tpl.id} className="table-insert-template-item">
                          <button
                            type="button"
                            className="table-insert-template-name"
                            title="点击载入到上方配置"
                            onClick={() => applyTableTemplate(tpl)}
                          >
                            {formatTableTemplateLabel(tpl)}
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            title="直接插入"
                            onClick={() => insertTable(tpl.rows, tpl.cols, tpl.withHeader)}
                          >
                            插入
                          </button>
                          <button
                            type="button"
                            className="table-insert-template-delete"
                            title="删除模板"
                            onClick={() => void handleDeleteTableTemplate(tpl.id)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="table-insert-save-template">
                    <input
                      className="input"
                      type="text"
                      placeholder="模板名称"
                      value={templateName}
                      onChange={(e) => setTemplateName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleSaveTableTemplate();
                      }}
                    />
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleSaveTableTemplate()}>
                      添加模板
                    </button>
                  </div>
                </div>
                <div className="table-insert-actions">
                  <button type="button" className="btn" onClick={() => setTablePickerOpen(false)}>
                    取消
                  </button>
                  <button type="button" className="btn btn-primary" onClick={() => insertTable()}>
                    插入
                  </button>
                </div>
              </div>
            )}
          </div>
          <ToolbarIcon title="插入图片" onClick={() => imageInputRef.current?.click()}>
            <ImageIcon size={16} />
          </ToolbarIcon>
          <ToolbarIcon title="插入视频" onClick={() => videoInputRef.current?.click()}>
            <Video size={16} />
          </ToolbarIcon>

          <span className="toolbar-divider" />

          <ToolbarIcon title="撤销" onClick={() => editor.chain().focus().undo().run()}>
            <Undo2 size={16} />
          </ToolbarIcon>
          <ToolbarIcon title="重做" onClick={() => editor.chain().focus().redo().run()}>
            <Redo2 size={16} />
          </ToolbarIcon>

          {enableFullscreen && (
            <button type="button" className="toolbar-fullscreen-btn" onClick={() => setFullscreen((v) => !v)}>
              {fullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              {fullscreen ? '退出全屏' : '全屏编辑'}
            </button>
          )}
        </div>
      </div>

      <EditorContent editor={editor} className="rich-editor-content" style={{ ['--editor-min-height' as string]: `${minHeight}px` }} />
    </div>
  );
}

function ToolbarIcon({
  children,
  title,
  active,
  onClick,
}: {
  children: React.ReactNode;
  title: string;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className={`toolbar-icon-btn ${active ? 'active' : ''}`} title={title} onClick={onClick}>
      {children}
    </button>
  );
}

function clampTableSize(value: string, fallback: number) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(20, Math.max(1, n));
}

function buildTableHtml(rows: number, cols: number, withHeader: boolean) {
  const rCount = clampTableSize(String(rows), 3);
  const cCount = clampTableSize(String(cols), 3);
  const lines: string[] = ['<table>'];
  for (let r = 0; r < rCount; r++) {
    lines.push('<tr>');
    for (let c = 0; c < cCount; c++) {
      const isHeader = withHeader && r === 0;
      const tag = isHeader ? 'th' : 'td';
      const text = !isHeader && r === 0 && c === 0 && !withHeader ? '单元格' : '';
      lines.push(`<${tag}><p>${text}</p></${tag}>`);
    }
    lines.push('</tr>');
  }
  lines.push('</table>');
  return lines.join('');
}

function pickFile(event: React.ChangeEvent<HTMLInputElement>, onPick: (file: File) => void) {
  const file = event.target.files?.[0];
  if (file) onPick(file);
  event.target.value = '';
}

function readFileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function escapeAttr(value: string) {
  return value.replace(/"/g, '&quot;');
}

function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function dragHasFiles(dt: DataTransfer | null) {
  if (!dt) return false;
  return [...dt.items].some((item) => item.kind === 'file');
}

function encodePreviewHtml(html: string) {
  try {
    return btoa(unescape(encodeURIComponent(html)));
  } catch {
    return '';
  }
}

function decodePreviewHtml(encoded: string) {
  try {
    return decodeURIComponent(escape(atob(encoded)));
  } catch {
    return '';
  }
}

function extractSrcdocBody(srcdoc: string) {
  if (!srcdoc) return '';
  const match = srcdoc.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  return match?.[1]?.trim() || '';
}
