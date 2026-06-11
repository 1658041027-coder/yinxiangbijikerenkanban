import { normalizeKnowledgeExt, type KnowledgeItemRow } from '@/lib/knowledgeFilePreview';

/** 网页版打开旧版 .ppt / .doc 时的说明（无法调用本机 WPS/Office） */
export function KnowledgeOfficeWebLimitPreview({ item }: { item: KnowledgeItemRow }) {
  const ext = normalizeKnowledgeExt(item);
  const isPpt = ext === '.ppt';

  return (
    <div className="knowledge-office-web-limit">
      <div className="preview-box office-warning">
        <p>
          <strong>当前为网页版</strong>，无法调用本机 WPS/Office，因此不能高保真预览
          {isPpt ? '旧版 .ppt' : '旧版 .doc'} 文件。
        </p>
        <p>
          请改用桌面便携版：
          <strong> workbench\release\个人工作台-0.1.0-便携版.exe</strong>
        </p>
        <p>在桌面版中用「导入文件」重新导入后，会自动尝试转 PDF 预览；也可点「用 PowerPoint / Word 打开」。</p>
        {isPpt ? (
          <p>
            若继续用网页版：请先在 WPS 中 <strong>另存为 .pptx</strong>，再重新导入（.pptx 在网页中预览成功率更高）。
          </p>
        ) : (
          <p>若继续用网页版：请先在 WPS 中 <strong>另存为 .docx</strong> 后重新导入。</p>
        )}
      </div>
    </div>
  );
}
