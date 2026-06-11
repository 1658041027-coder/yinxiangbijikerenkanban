/** 将搜索框输入拆成多个关键词（空格分隔）；无空格时整句视为一个词 */
export function parseSearchTokens(q: string): string[] {
  const raw = q.trim();
  if (!raw) return [];
  const parts = raw.split(/\s+/).filter(Boolean);
  return parts.length > 0 ? parts : [raw];
}

export function matchesAllSearchTokens(haystack: string, tokens: string[]): boolean {
  if (!tokens.length) return false;
  const hay = haystack.toLowerCase();
  return tokens.every((token) => hay.includes(token.toLowerCase()));
}
