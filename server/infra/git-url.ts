/**
 * @file Git remote URL normalization and node shortCode extraction helpers.
 */

/**
 * Normalizes SSH/HTTPS Git remote URLs to a canonical `host/owner/repo` string so SSH and HTTPS forms match.
 * Strips scheme, credentials, trailing `.git` and trailing slashes, and lowercases the host.
 */
export function normalizeRemoteUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  let body = trimmed;
  const scpMatch = /^(?:[^@/\s]+@)?([^:/\s]+):(.+)$/.exec(body);
  if (!/^[a-z]+:\/\//i.test(body) && scpMatch && scpMatch[1] && scpMatch[2]) {
    body = `${scpMatch[1].toLowerCase()}/${scpMatch[2]}`;
  } else {
    body = body.replace(/^[a-z+.-]+:\/\//i, '');
    const slashIdx = body.indexOf('/');
    if (slashIdx > 0) {
      let hostPart = body.slice(0, slashIdx);
      const atIdx = hostPart.lastIndexOf('@');
      if (atIdx >= 0) hostPart = hostPart.slice(atIdx + 1);
      body = `${hostPart.toLowerCase()}${body.slice(slashIdx)}`;
    } else {
      body = body.toLowerCase();
    }
  }
  body = body.replace(/\/+$/, '').replace(/\.git$/i, '');
  return body;
}

/** Extracts unique uppercase node shortCodes (`N-0`, `N-12`, ...) from branch names or commit subjects. */
export function extractNodeShortCodes(text: string): string[] {
  const found = new Set<string>();
  const regex = /\bN-(\d+)\b/gi;
  let match: RegExpExecArray | null = regex.exec(text);
  while (match !== null) {
    if (match[1] !== undefined) found.add(`N-${match[1]}`);
    match = regex.exec(text);
  }
  return [...found];
}
