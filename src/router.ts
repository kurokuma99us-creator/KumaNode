/**
 * @file Typed hash router for KumaNode web SPA (handles `#pair=<code>` onboarding fragments cleanly).
 */

export type ProjectRootTab = 'overview' | 'board' | 'demo' | 'tools' | 'git' | 'rules' | 'audit' | 'settings';

export type Route =
  | { kind: 'inbox' }
  | { kind: 'demos' }
  | { kind: 'tools' }
  | { kind: 'rules' }
  | { kind: 'settings' }
  | { kind: 'node'; projectId: string; nodeId: string; tab?: ProjectRootTab };

const validTabs = new Set<ProjectRootTab>(['overview', 'board', 'demo', 'tools', 'git', 'rules', 'audit', 'settings']);

/** Extracts a one-time pairing code from `#pair=<code>` if present. */
export function extractPairingCodeFromHash(hash: string): string | null {
  const cleaned = hash.replace(/^#\/?/, '');
  if (!cleaned.startsWith('pair=')) return null;
  try {
    return decodeURIComponent(cleaned.slice(5)).trim() || null;
  } catch {
    return null;
  }
}

/** Parses `window.location.hash` into a typed `Route`. */
export function parseRoute(hash: string): Route {
  const cleaned = hash.replace(/^#\/?/, '');
  if (!cleaned || cleaned.startsWith('pair=')) return { kind: 'inbox' };
  const parts = cleaned.split('/');
  if (parts[0] === 'inbox') return { kind: 'inbox' };
  if (parts[0] === 'demos') return { kind: 'demos' };
  if (parts[0] === 'tools') return { kind: 'tools' };
  if (parts[0] === 'rules') return { kind: 'rules' };
  if (parts[0] === 'settings') return { kind: 'settings' };
  if (parts[0] === 'project' && parts[1] && parts[2] === 'node' && parts[3]) {
    const rawTab = parts[4] as ProjectRootTab | undefined;
    const tab = rawTab && validTabs.has(rawTab) ? rawTab : undefined;
    return { kind: 'node', projectId: parts[1], nodeId: parts[3], ...(tab ? { tab } : {}) };
  }
  return { kind: 'inbox' };
}

/** Builds canonical hash string (without `#`) from a `Route`. */
export function buildRouteHash(route: Route): string {
  switch (route.kind) {
    case 'inbox':
      return 'inbox';
    case 'demos':
      return 'demos';
    case 'tools':
      return 'tools';
    case 'rules':
      return 'rules';
    case 'settings':
      return 'settings';
    case 'node':
      return route.tab && route.tab !== 'overview'
        ? `project/${route.projectId}/node/${route.nodeId}/${route.tab}`
        : `project/${route.projectId}/node/${route.nodeId}`;
  }
}

/** Navigates the browser hash to `route`. */
export function navigate(route: Route): void {
  window.location.hash = buildRouteHash(route);
}
