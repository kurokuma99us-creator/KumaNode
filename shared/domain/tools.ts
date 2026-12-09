/**
 * @file Project tool entries (skill editor, value editor, …) discovered from `tools/<id>/kn-tool.json` in a project
 * checkout, plus their runtime state when KN starts them.
 */

/** File name KN looks for in every `tools/<id>/` folder of a project checkout. */
export const PROJECT_TOOL_MANIFEST = 'kn-tool.json';

/** Contents of `tools/<id>/kn-tool.json`. `command` runs with the project root as working directory. */
export type ProjectToolManifest = {
  name: string;
  description?: string;
  command: string[];
  port: number;
  /** Path opened on the tool's port, defaults to `/`. */
  path?: string;
};

/**
 * `stopped`: nothing on the port. `starting`: KN spawned it and waits for the port. `running`: KN's own process
 * answers. `external`: something else already answers on the port (started by hand), so KN can open but not stop it.
 */
export type ProjectToolState = 'stopped' | 'starting' | 'running' | 'external';

/** One tool as shown on the project's 工具 tab. */
export type ProjectTool = {
  id: string;
  /** Folder of the manifest, relative to the project root, e.g. `tools/skill-manager`. */
  dir: string;
  name: string;
  description: string;
  command: string[];
  port: number;
  path: string;
  state: ProjectToolState;
  pid?: number;
  startedAt?: string;
  /** Last lines the tool printed, kept for diagnosing a failed start. */
  logTail: string[];
  /** Exit code of the last KN-started run that ended. */
  lastExitCode?: number | null;
};

/** A manifest that could not be read, so the user sees why an expected tool is missing. */
export type ProjectToolProblem = { dir: string; message: string };

export type ProjectToolsSnapshot = {
  projectId: string;
  hasLocalPath: boolean;
  localPath: string;
  tools: ProjectTool[];
  problems: ProjectToolProblem[];
};

/** 工具中心: every active project that has a local checkout, with its tools. Projects without tools are kept so the
 * hub can still show manifest problems. */
export type ToolHubSnapshot = { projects: ProjectToolsSnapshot[] };

const TOOL_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

/** Validates a parsed manifest; returns the normalized manifest or a human-readable problem. */
export function parseToolManifest(raw: unknown): { manifest: ProjectToolManifest } | { error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: '內容必須是 JSON 物件' };
  const o = raw as Record<string, unknown>;
  const name = typeof o.name === 'string' ? o.name.trim() : '';
  if (!name) return { error: '缺少 name' };
  if (!Array.isArray(o.command) || o.command.length === 0 || !o.command.every(p => typeof p === 'string' && p)) {
    return { error: 'command 必須是非空字串陣列，例如 ["node", "tools/x/serve.mjs"]' };
  }
  const port = o.port;
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1024 || port > 65535) {
    return { error: 'port 必須是 1024～65535 的整數' };
  }
  const path = typeof o.path === 'string' && o.path.startsWith('/') ? o.path : '/';
  const description = typeof o.description === 'string' ? o.description.trim() : '';
  return { manifest: { name, description, command: o.command as string[], port, path } };
}

/** Folder names usable as tool ids. */
export function isValidToolId(id: string): boolean {
  return TOOL_ID_RE.test(id);
}

/** URL of a tool on the same host this page was opened from, so remote devices get the LAN address. */
export function toolUrl(
  tool: Pick<ProjectTool, 'port' | 'path'>,
  location: { protocol: string; hostname: string },
): string {
  const host = location.hostname.includes(':') ? `[${location.hostname}]` : location.hostname;
  return `${location.protocol}//${host}:${tool.port}${tool.path || '/'}`;
}
