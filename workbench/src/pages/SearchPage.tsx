import { useEffect, useState } from 'react';
import { api, isDesktopRuntime } from '@/lib/api';
import { useDialog } from '@/components/AppDialog';
import { useDataRevision } from '@/lib/dataRefresh';
import { normalizeSearchHit, type SearchHit } from '@/lib/searchIndex';
import { resolveSearchFocus, searchDocTypeLabel, type SearchFocus } from '@/lib/searchNav';
import { searchJumpActionLabel } from '@/lib/searchJump';

export function SearchPage({
  initialQuery = '',
  onOpenHit,
}: {
  initialQuery?: string;
  onOpenHit: (focus: SearchFocus) => void;
}) {
  const [q, setQ] = useState(initialQuery);
  const [result, setResult] = useState<{
    hits: SearchHit[];
    total: number;
    esReady: boolean;
    local?: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const desktopRuntime = isDesktopRuntime();
  const dialog = useDialog();
  const dataRevision = useDataRevision();

  useEffect(() => {
    setQ(initialQuery);
    if (initialQuery.trim()) void run(initialQuery);
  }, [initialQuery]);

  useEffect(() => {
    if (!result || !q.trim()) return;
    void run(q);
  }, [dataRevision]);

  const run = async (query: string) => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResult({ hits: [], total: 0, esReady: true, local: !desktopRuntime });
      return;
    }
    setLoading(true);
    try {
      const r = await api().search.query(trimmed);
      const keyword = trimmed;
      const hits = (r.hits as Array<Record<string, unknown>>).map((raw) => {
        if ('snippet' in raw && 'highlightHtml' in raw) return raw as SearchHit;
        return normalizeSearchHit(raw, keyword);
      });
      setResult({ hits, total: r.total, esReady: r.esReady, local: r.local });
    } finally {
      setLoading(false);
    }
  };

  const openHit = async (hit: SearchHit) => {
    const modules = await api().search.listModules();
    const focus = resolveSearchFocus(hit, modules, q);
    if (!focus) {
      await dialog.alert('暂无法跳转到该条结果');
      return;
    }
    onOpenHit(focus);
  };

  return (
    <div>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-body" style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <input
            className="input"
            style={{ flex: 1, minWidth: 200 }}
            placeholder="搜索笔记、任务、问题库、知识库文件内文…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void run(q)}
          />
          <button type="button" className="btn btn-primary" disabled={loading} onClick={() => void run(q)}>
            {loading ? '搜索中…' : '搜索'}
          </button>
          {desktopRuntime && (
            <>
              <button
                type="button"
                className="btn"
                disabled={loading}
                onClick={() => void api().reindexSearch().then((r) => dialog.alert(r.message)).then(() => run(q))}
              >
                重建索引
              </button>
              <button type="button" className="btn" onClick={() => void api().reconnectEs().then(() => run(q))}>
                重连 ES
              </button>
            </>
          )}
        </div>
      </div>

      {result?.local && !desktopRuntime && (
        <p className="search-mode-hint">网页版已在本地数据中全文搜索（含 Excel / Word / EPUB / MOBI / AZW3 等文件内文）。首次搜索电子书时会后台建立索引，请稍候再试。</p>
      )}

      {result && (
        <div className="search-results">
          <p style={{ color: 'var(--text-muted)' }}>共 {result.total} 条结果</p>
          {result.hits.length === 0 ? (
            <div className="card">
              <div className="card-body empty-cell">未找到匹配内容</div>
            </div>
          ) : (
            result.hits.map((hit) => (
              <button
                key={hit.id}
                type="button"
                className="search-hit search-hit-clickable"
                onClick={() => void openHit(hit)}
              >
                <div className="search-hit-head">
                  <strong>{hit.title || searchDocTypeLabel(hit.doc_type)}</strong>
                  <span className="search-hit-type">{searchDocTypeLabel(hit.doc_type)}</span>
                </div>
                <div
                  className="search-hit-snippet"
                  dangerouslySetInnerHTML={{ __html: hit.highlightHtml || hit.snippet }}
                />
                <div className="search-hit-action">
                  {searchJumpActionLabel(hit)}
                </div>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
