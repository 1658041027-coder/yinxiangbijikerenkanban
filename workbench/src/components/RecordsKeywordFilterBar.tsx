export function RecordsKeywordFilterBar({
  keyword,
  placeholder,
  onKeywordChange,
  onSearch,
  onReset,
  onAdd,
}: {
  keyword: string;
  placeholder: string;
  onKeywordChange: (value: string) => void;
  onSearch: () => void;
  onReset: () => void;
  onAdd: () => void;
}) {
  return (
    <div className="card notes-filter-card records-keyword-filter-card">
      <div className="records-keyword-filter-main">
        <span className="records-keyword-filter-label">关键词</span>
        <div className="records-keyword-filter-row">
          <input
            className="input records-keyword-input"
            placeholder={placeholder}
            value={keyword}
            onChange={(e) => onKeywordChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onSearch();
            }}
          />
          <button type="button" className="btn btn-primary" onClick={onSearch}>
            搜索
          </button>
          <div className="records-keyword-filter-actions">
            <button type="button" className="btn" onClick={onReset}>
              重置筛选
            </button>
            <button type="button" className="btn btn-primary" onClick={onAdd}>
              + 新增
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
