import { useEffect, useState, lazy, Suspense, type ReactNode } from 'react';
import { LayoutDashboard, BookOpen, FolderKanban, AlertCircle, Library, HelpCircle, Search } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { DashboardPage } from '@/pages/DashboardPage';
import { SearchPage } from '@/pages/SearchPage';
import { PageSlot } from '@/components/PageSlot';
import { api, isDesktopRuntime } from '@/lib/api';
import { AppDialogProvider } from '@/components/AppDialog';
import type { RecordsFocus } from '@/lib/recordsNav';
import type { ProjectLedgerFocus } from '@/lib/projectsNav';
import type { KnowledgeFocus } from '@/lib/knowledgeNav';
import type { ProblemsFocus } from '@/lib/problemsNav';
import type { SearchFocus } from '@/lib/searchNav';
import { cleanupFortuneSheetDomArtifacts } from '@/lib/fortuneCleanup';
import { hydrateDesktopSettings } from '@/lib/settings';
const RecordsPage = lazy(() => import('@/pages/RecordsPage').then((m) => ({ default: m.RecordsPage })));
const ProjectsPage = lazy(() => import('@/pages/ProjectsPage').then((m) => ({ default: m.ProjectsPage })));
const ProblemsPage = lazy(() => import('@/pages/ProblemsPage').then((m) => ({ default: m.ProblemsPage })));
const KnowledgePage = lazy(() => import('@/pages/KnowledgePage').then((m) => ({ default: m.KnowledgePage })));
const QuizPage = lazy(() => import('@/pages/QuizPage').then((m) => ({ default: m.QuizPage })));

function PageLoading() {
  return <div className="page-loading">页面加载中…</div>;
}

type PageKey = 'dashboard' | 'records' | 'projects' | 'problems' | 'knowledge' | 'quiz' | 'search';

const NAV: Array<{ key: PageKey; label: string; icon: LucideIcon }> = [
  { key: 'dashboard', label: '看板', icon: LayoutDashboard },
  { key: 'records', label: '记录', icon: BookOpen },
  { key: 'projects', label: '项目', icon: FolderKanban },
  { key: 'problems', label: '问题库', icon: AlertCircle },
  { key: 'knowledge', label: '知识库', icon: Library },
  { key: 'quiz', label: '题库', icon: HelpCircle },
  { key: 'search', label: '搜索', icon: Search },
];

const TITLES: Record<PageKey, string> = {
  dashboard: '工作台看板',
  records: '日常记录',
  projects: '项目管理',
  problems: '问题库',
  knowledge: '知识库',
  quiz: '题库',
  search: '全局搜索',
};

export default function App() {
  const [page, setPage] = useState<PageKey>('dashboard');
  const [searchQ, setSearchQ] = useState('');
  const [esReady, setEsReady] = useState(false);
  const [ftsCount, setFtsCount] = useState(0);
  const [ftsReady, setFtsReady] = useState(false);
  const [ftsRebuilding, setFtsRebuilding] = useState(false);
  const [recordsFocus, setRecordsFocus] = useState<RecordsFocus | null>(null);
  const [projectLedgerFocus, setProjectLedgerFocus] = useState<ProjectLedgerFocus | null>(null);
  const [knowledgeFocus, setKnowledgeFocus] = useState<KnowledgeFocus | null>(null);
  const [problemsFocus, setProblemsFocus] = useState<ProblemsFocus | null>(null);
  const [pendingSearchQuery, setPendingSearchQuery] = useState('');
  const desktopRuntime = isDesktopRuntime();
  const [bootReady, setBootReady] = useState(!desktopRuntime);

  useEffect(() => {
    if (!desktopRuntime) return;
    let alive = true;
    void hydrateDesktopSettings().finally(() => {
      if (alive) setBootReady(true);
    });
    return () => { alive = false; };
  }, [desktopRuntime]);

  const openRecord = (focus: RecordsFocus) => {
    setRecordsFocus(focus);
    setPage('records');
  };

  const openProjectLedger = (focus: ProjectLedgerFocus) => {
    setProjectLedgerFocus(focus);
    setPage('projects');
  };

  const openSearchHit = (focus: SearchFocus) => {
    switch (focus.page) {
      case 'records':
        openRecord({ tab: focus.tab, id: focus.id });
        break;
      case 'knowledge':
        setKnowledgeFocus({
          itemId: focus.itemId,
          highlightQuery: focus.highlightQuery,
          pdfPage: focus.page_number,
          page_number: focus.page_number,
          chapter_index: focus.chapter_index,
          sheet_name: focus.sheet_name,
          cell_ref: focus.cell_ref,
          row_index: focus.row_index,
          col_index: focus.col_index,
        });
        setPage('knowledge');
        break;
      case 'projects':
        openProjectLedger({
          projectId: focus.projectId,
          moduleId: focus.moduleId,
          rowId: focus.rowId,
          noteId: focus.noteId,
        });
        break;
      case 'problems':
        setProblemsFocus({ id: focus.id });
        setPage('problems');
        break;
      case 'quiz':
        setPage('quiz');
        break;
      default:
        break;
    }
  };

  useEffect(() => {
    const refreshStatus = () => {
      api().getStatus().then((s) => {
        setEsReady(s.esReady);
        setFtsCount(s.ftsCount ?? 0);
        setFtsReady(s.ftsReady ?? false);
        setFtsRebuilding(s.ftsRebuilding ?? false);
      });
    };
    refreshStatus();
    const timer = window.setInterval(refreshStatus, ftsRebuilding ? 2000 : 8000);
    return () => window.clearInterval(timer);
  }, [desktopRuntime, ftsRebuilding]);

  useEffect(() => {
    if (page === 'knowledge') return;
    cleanupFortuneSheetDomArtifacts();
  }, [page]);

  const lazyPage = (key: PageKey, node: ReactNode) =>
    page === key ? (
      <PageSlot active>
        <Suspense fallback={<PageLoading />}>{node}</Suspense>
      </PageSlot>
    ) : null;

  if (!bootReady) {
    return (
      <AppDialogProvider>
        <div className="app-shell app-boot-loading">
          <div className="page-loading">正在加载…</div>
        </div>
      </AppDialogProvider>
    );
  }

  return (
    <AppDialogProvider>
    <div className="app-shell">
      <nav className="sidebar">
        <div className="sidebar-logo">彭</div>
        {NAV.map(({ key, label, icon: Icon }) => (
          <button key={key} type="button" className={`nav-item ${page === key ? 'active' : ''}`} onClick={() => setPage(key)}>
            <Icon size={20} />
            {label}
          </button>
        ))}
      </nav>

      <div className="main-area">
        <header className="topbar">
          <h1>{TITLES[page]}</h1>
          <span className={`mode-badge ${desktopRuntime ? '' : 'web'}`}>
            {desktopRuntime ? '桌面版' : '网页版'}
          </span>
          {desktopRuntime && (
            <span
              className={`es-badge ${esReady ? '' : 'off'}`}
              title={esReady ? 'Elasticsearch 已连接（可选增强）' : 'SQLite 全文索引，含 PDF/Office 内文，适合 U 盘便携'}
            >
              {esReady
                ? 'ES 已连接'
                : ftsRebuilding
                  ? '建立索引中…'
                  : ftsReady
                    ? '本地全文'
                    : '全文不可用'}
            </span>
          )}
          <div className="search-box">
            <Search size={16} />
            <input
              placeholder="全局搜索 (Enter)"
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && searchQ.trim()) {
                  setPendingSearchQuery(searchQ.trim());
                  setPage('search');
                }
              }}
            />
          </div>
        </header>
        <div className="page-content">
          <PageSlot active={page === 'dashboard'}>
            <DashboardPage onOpenRecord={openRecord} onOpenProjectLedger={openProjectLedger} />
          </PageSlot>

          {lazyPage(
            'records',
            <RecordsPage focus={recordsFocus} onFocusHandled={() => setRecordsFocus(null)} />,
          )}

          {lazyPage(
            'projects',
            <ProjectsPage focus={projectLedgerFocus} onFocusHandled={() => setProjectLedgerFocus(null)} />,
          )}

          {lazyPage(
            'problems',
            <ProblemsPage focus={problemsFocus} onFocusHandled={() => setProblemsFocus(null)} />,
          )}

          {lazyPage(
            'knowledge',
            <KnowledgePage focus={knowledgeFocus} onFocusHandled={() => setKnowledgeFocus(null)} />,
          )}

          {lazyPage('quiz', <QuizPage />)}

          <PageSlot active={page === 'search'}>
            <SearchPage initialQuery={pendingSearchQuery} onOpenHit={openSearchHit} />
          </PageSlot>
        </div>
      </div>
    </div>
    </AppDialogProvider>
  );
}
