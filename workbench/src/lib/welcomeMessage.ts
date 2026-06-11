import { loadSettings, saveSettings } from '@/lib/settings';

export const DEFAULT_WELCOME_LINES = [
  '欢迎回来，愿你今天高效从容',
  '记录每一件小事，时间会留下答案',
  '专注当下，一步一步向前',
];

export function parseWelcomeLines(raw: string) {
  return raw
    .split(/\r?\n|[|｜]/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export function loadWelcomeLines() {
  const saved = loadSettings().welcomeLines;
  if (saved?.length) return saved.filter(Boolean);
  return [...DEFAULT_WELCOME_LINES];
}

export function saveWelcomeLines(lines: string[]) {
  const cleaned = lines.map((line) => line.trim()).filter(Boolean);
  saveSettings({
    welcomeLines: cleaned.length ? cleaned : [...DEFAULT_WELCOME_LINES],
  });
  return cleaned.length ? cleaned : [...DEFAULT_WELCOME_LINES];
}

export function welcomeLinesToText(lines: string[]) {
  return lines.join('\n');
}
