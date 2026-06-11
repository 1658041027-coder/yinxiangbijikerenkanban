import { isQuizHtmlContent } from '@/lib/quizHtml';

export function QuizHtmlContent({
  html,
  className = '',
  emptyPlaceholder = '—',
}: {
  html?: string;
  className?: string;
  emptyPlaceholder?: string;
}) {
  const raw = (html || '').trim();
  if (!raw) {
    return <div className={className}>{emptyPlaceholder}</div>;
  }
  if (!isQuizHtmlContent(raw)) {
    return <div className={`quiz-html-content quiz-html-content--plain ${className}`.trim()}>{raw}</div>;
  }
  return (
    <div
      className={`quiz-html-content ${className}`.trim()}
      dangerouslySetInnerHTML={{ __html: raw }}
    />
  );
}
