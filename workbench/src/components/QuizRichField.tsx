import { useEditor, EditorContent, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import Image from '@tiptap/extension-image';
import { useEffect, useRef, useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';
import { useDialog } from '@/components/AppDialog';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export type QuizRichFieldProps = {
  content: string;
  onChange: (html: string) => void;
  placeholder?: string;
  minHeight?: number;
};

function readFileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function pickImageFile(onPick: (file: File) => void) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.onchange = () => {
    const file = input.files?.[0];
    if (file) onPick(file);
  };
  input.click();
}

export function QuizRichField({
  content,
  onChange,
  placeholder = '输入文字，或插入图片…',
  minHeight = 120,
}: QuizRichFieldProps) {
  const dialog = useDialog();
  const dragDepthRef = useRef(0);
  const editorRef = useRef<Editor | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const insertImageFile = async (file: File) => {
    const editor = editorRef.current;
    if (!editor) return;
    if (!file.type.startsWith('image/')) {
      await dialog.alert('请选择图片文件');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      await dialog.alert(`图片「${file.name}」超过 5MB，请压缩后再插入。`);
      return;
    }
    try {
      const src = await readFileAsDataUrl(file);
      editor.chain().focus().setImage({ src, alt: file.name, title: file.name }).run();
    } catch {
      await dialog.alert('图片读取失败，请重试');
    }
  };

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: false,
        blockquote: false,
        codeBlock: false,
        horizontalRule: false,
      }),
      Placeholder.configure({ placeholder }),
      Image.configure({ allowBase64: true }),
    ],
    content,
    onUpdate: ({ editor: ed }) => onChange(ed.getHTML()),
    onCreate: ({ editor: ed }) => {
      editorRef.current = ed;
    },
    onDestroy: () => {
      editorRef.current = null;
    },
    editorProps: {
      handlePaste: (_view, event) => {
        const file = [...(event.clipboardData?.items || [])]
          .map((item) => (item.type.startsWith('image/') ? item.getAsFile() : null))
          .find(Boolean);
        if (!file) return false;
        event.preventDefault();
        void insertImageFile(file);
        return true;
      },
    },
  });

  useEffect(() => {
    if (!editor) return;
    editorRef.current = editor;
    const next = content || '';
    if (next !== editor.getHTML()) {
      editor.commands.setContent(next, false);
    }
  }, [content, editor]);

  const onDragEnter = (e: React.DragEvent) => {
    if (![...e.dataTransfer.types].includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setDragOver(true);
  };

  const onDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragOver(false);
  };

  const onDragOver = (e: React.DragEvent) => {
    if (![...e.dataTransfer.types].includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setDragOver(false);
    const file = [...e.dataTransfer.files].find((f) => f.type.startsWith('image/'));
    if (file) await insertImageFile(file);
  };

  return (
    <div
      className={`editor-shell quiz-rich-field${dragOver ? ' quiz-rich-field--drag-over' : ''}`}
      style={{ ['--editor-min-height' as string]: `${minHeight}px` }}
      onDragEnter={onDragEnter}
      onDragLeave={onDragLeave}
      onDragOver={onDragOver}
      onDrop={(e) => { void onDrop(e); }}
    >
      <div className="quiz-rich-field-toolbar">
        <button
          type="button"
          className="toolbar-icon-btn"
          title="插入图片"
          onClick={() => pickImageFile((file) => { void insertImageFile(file); })}
        >
          <ImageIcon size={16} />
        </button>
        <span className="quiz-rich-field-hint">支持粘贴/拖入图片</span>
      </div>
      <EditorContent editor={editor} className="quiz-rich-field-content" />
    </div>
  );
}
