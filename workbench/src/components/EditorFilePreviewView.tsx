import { NodeViewWrapper } from '@tiptap/react';
import type { NodeViewProps } from '@tiptap/react';
import { buildFaithfulSrcdoc, fileTypeIcon } from '@/lib/editorFilePreview';
import { EditorExcelPreview } from '@/components/EditorExcelPreview';

export function EditorFilePreviewView({ node }: NodeViewProps) {
  const { fileName, fileSize, fileExt, previewMode, src, previewHtml } = node.attrs as {
    fileName: string;
    fileSize: string;
    fileExt: string;
    previewMode: 'pdf' | 'html' | 'excel' | 'download';
    src: string;
    previewHtml: string;
  };

  const icon = fileTypeIcon(fileName);
  const extLabel = (fileExt || '').replace(/^\./, '').toUpperCase();

  return (
    <NodeViewWrapper className="editor-file-preview" data-editor-file-preview="true" contentEditable={false}>
      <details className="editor-file-details">
        <summary className="editor-file-summary">
          <span className="editor-file-icon" aria-hidden="true">{icon}</span>
          <span className="editor-file-name">{fileName || '文件'}</span>
          {extLabel ? <span className="editor-file-ext">{extLabel}</span> : null}
          {fileSize ? <span className="editor-file-size">{fileSize}</span> : null}
          <span className="editor-file-toggle-hint">预览</span>
        </summary>
        <div className="editor-file-preview-body">
          {previewMode === 'html' && previewHtml ? (
            <>
              <p className="editor-file-readonly-hint">只读预览 · 附件内容不可在此编辑</p>
              <iframe
                className="editor-file-iframe editor-file-iframe--doc"
                title={fileName}
                loading="lazy"
                srcDoc={buildFaithfulSrcdoc(previewHtml)}
              />
            </>
          ) : null}
          {previewMode === 'pdf' && src ? (
            <>
              <p className="editor-file-readonly-hint">只读预览 · 附件内容不可在此编辑</p>
              <iframe className="editor-file-iframe" src={src} title={fileName} loading="lazy" />
            </>
          ) : null}
          {previewMode === 'excel' && src ? (
            <EditorExcelPreview dataUrl={src} fileName={fileName} fallbackHtml={previewHtml} />
          ) : null}
          {previewMode === 'download' ? (
            <div className="editor-file-download-panel">
              <a className="editor-attachment" href={src} download={fileName} title={fileName}>
                {`下载 ${fileName}`}
              </a>
              <p className="editor-file-tip">此格式无法在编辑器内直接预览，请展开后下载查看。</p>
            </div>
          ) : null}
        </div>
      </details>
    </NodeViewWrapper>
  );
}
