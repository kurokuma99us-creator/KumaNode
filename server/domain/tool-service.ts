/**
 * @file Project tools: discovers `tools/<id>/kn-tool.json` in a project checkout and starts, probes and stops the
 * tool's own server so the 工具 tab is a stable entry for editors that must run locally to save files.
 * Never writes to the checkout; only runs the command the project's own manifest declares.
 */
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import {
  isValidToolId,
  PROJECT_TOOL_MANIFEST,
  type ProjectTool,
  type ProjectToolManifest,
  type ProjectToolProblem,
  type ProjectToolsSnapshot,
  type ToolHubSnapshot,
  parseToolManifest,
} from '../../shared/domain/tools.ts';
import { errorMessage } from '../../shared/error-message.ts';
import { nowIso } from '../../shared/time.ts';
import { AppError } from '../core/errors.ts';
import type { Repositories } from '../db/index.ts';
import { log } from '../infra/log.ts';

const LOG_LINES = 200;
const LOG_TAIL = 40;
/** Terminal colour codes (ESC [ … m) that dev servers print; stripped so the log tail reads as plain text. */
const ANSI_COLOUR = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

type Running = {
  child: ChildProcess;
  port: number;
  startedAt: string;
  ready: boolean;
};

/** `stoppedByUser` hides the exit code of a deliberate stop, so only unexpected exits surface as failures. */
type ToolLog = { lines: string[]; exitCode?: number | null; stoppedByUser?: boolean };

/** Resolves true when something accepts a TCP connection on `127.0.0.1:port` within `timeoutMs`. */
export function probePort(port: number, timeoutMs = 400): Promise<boolean> {
  return new Promise(resolve => {
    const socket = connect({ host: '127.0.0.1', port });
    const done = (ok: boolean) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

export class ToolService {
  private readonly repos: Repositories;
  private readonly running = new Map<string, Running>();
  private readonly logs = new Map<string, ToolLog>();
  private readonly startTimeoutMs: number;

  constructor(repos: Repositories, options: { startTimeoutMs?: number } = {}) {
    this.repos = repos;
    this.startTimeoutMs = options.startTimeoutMs ?? 20_000;
  }

  /** Lists every tool manifest in the project's checkout with its live state. */
  async listTools(projectId: string): Promise<ProjectToolsSnapshot> {
    const project = this.repos.nodes.getProject(projectId);
    const localPath = project.localPath.trim();
    const base: ProjectToolsSnapshot = { projectId, hasLocalPath: !!localPath, localPath, tools: [], problems: [] };
    if (!localPath || !existsSync(localPath)) return base;
    const { found, problems } = this.discover(localPath);
    const tools = await Promise.all(found.map(t => this.describe(projectId, t.id, t.manifest)));
    return { ...base, tools, problems };
  }

  /** Lists the tools of every active project that registered a local checkout, for the 工具中心 page. */
  async listAllTools(): Promise<ToolHubSnapshot> {
    const projects = this.repos.nodes.listProjects().filter(p => p.lifecycle === 'active' && p.localPath.trim());
    return { projects: await Promise.all(projects.map(p => this.listTools(p.id))) };
  }

  /** Starts the tool's command in the project root and waits until its port answers. */
  async startTool(projectId: string, toolId: string): Promise<ProjectTool> {
    const { localPath, manifest } = this.requireTool(projectId, toolId);
    const key = this.key(projectId, toolId);
    if (this.running.has(key)) return this.describe(projectId, toolId, manifest);
    if (await probePort(manifest.port)) {
      throw new AppError(409, `埠 ${manifest.port} 已被其他程式使用，工具可能已在外部啟動；可直接開啟`);
    }

    const [cmd = '', ...args] = manifest.command;
    // `node` resolves to KN's own runtime so tools work even when node is not on the launcher's PATH.
    const program = cmd === 'node' ? process.execPath : cmd;
    const logEntry: ToolLog = { lines: [] };
    this.logs.set(key, logEntry);
    const child = spawn(program, args, {
      cwd: localPath,
      env: { ...process.env, KN_TOOL_PORT: String(manifest.port) },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const entry: Running = { child, port: manifest.port, startedAt: nowIso(), ready: false };
    this.running.set(key, entry);
    const append = (chunk: Buffer) => {
      for (const line of chunk.toString('utf8').replace(ANSI_COLOUR, '').split(/\r?\n/)) {
        if (!line.trim()) continue;
        logEntry.lines.push(line);
        if (logEntry.lines.length > LOG_LINES) logEntry.lines.shift();
      }
    };
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    let spawnError: unknown;
    child.once('error', err => {
      spawnError = err;
      logEntry.lines.push(`無法啟動：${errorMessage(err)}`);
    });
    child.once('exit', code => {
      logEntry.exitCode = code;
      if (this.running.get(key)?.child === child) this.running.delete(key);
    });
    log.info('tools', 'start', { projectId, toolId, port: manifest.port });

    const deadline = Date.now() + this.startTimeoutMs;
    while (Date.now() < deadline) {
      if (spawnError || child.exitCode !== null) break;
      if (await probePort(manifest.port)) {
        entry.ready = true;
        return this.describe(projectId, toolId, manifest);
      }
      await new Promise(r => setTimeout(r, 250));
    }
    const tail = logEntry.lines.slice(-8).join('\n');
    if (this.running.get(key)?.child === child) await this.stopTool(projectId, toolId);
    throw new AppError(502, `工具沒有在埠 ${manifest.port} 上啟動${tail ? `：\n${tail}` : ''}`);
  }

  /** Stops a tool KN started (whole process tree); tools started by hand are left alone. */
  async stopTool(projectId: string, toolId: string): Promise<ProjectTool> {
    const { manifest } = this.requireTool(projectId, toolId);
    const key = this.key(projectId, toolId);
    const entry = this.running.get(key);
    if (entry) {
      const logEntry = this.logs.get(key);
      if (logEntry) logEntry.stoppedByUser = true;
      await killTree(entry.child);
      this.running.delete(key);
      log.info('tools', 'stop', { projectId, toolId });
    }
    return this.describe(projectId, toolId, manifest);
  }

  /** Stops every tool KN started; called on server shutdown. */
  async closeAll(): Promise<void> {
    await Promise.all([...this.running.values()].map(e => killTree(e.child)));
    this.running.clear();
  }

  private discover(localPath: string): {
    found: { id: string; manifest: ProjectToolManifest }[];
    problems: ProjectToolProblem[];
  } {
    const toolsDir = join(localPath, 'tools');
    const found: { id: string; manifest: ProjectToolManifest }[] = [];
    const problems: ProjectToolProblem[] = [];
    if (!existsSync(toolsDir)) return { found, problems };
    for (const dirent of readdirSync(toolsDir, { withFileTypes: true })) {
      if (!dirent.isDirectory() || !isValidToolId(dirent.name)) continue;
      const file = join(toolsDir, dirent.name, PROJECT_TOOL_MANIFEST);
      if (!existsSync(file)) continue;
      const dir = `tools/${dirent.name}`;
      try {
        const parsed = parseToolManifest(JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, '')));
        if ('error' in parsed) problems.push({ dir, message: parsed.error });
        else found.push({ id: dirent.name, manifest: parsed.manifest });
      } catch (err) {
        problems.push({ dir, message: `無法讀取 ${PROJECT_TOOL_MANIFEST}：${errorMessage(err)}` });
      }
    }
    found.sort((a, b) => a.manifest.name.localeCompare(b.manifest.name, 'zh-Hant'));
    return { found, problems };
  }

  private requireTool(projectId: string, toolId: string): { localPath: string; manifest: ProjectToolManifest } {
    const project = this.repos.nodes.getProject(projectId);
    const localPath = project.localPath.trim();
    if (!localPath || !existsSync(localPath)) throw new AppError(422, '專案沒有設定可用的本機路徑');
    if (!isValidToolId(toolId)) throw new AppError(404, '找不到這個工具');
    const hit = this.discover(localPath).found.find(t => t.id === toolId);
    if (!hit) throw new AppError(404, `找不到工具 tools/${toolId}/${PROJECT_TOOL_MANIFEST}`);
    return { localPath, manifest: hit.manifest };
  }

  private async describe(projectId: string, toolId: string, manifest: ProjectToolManifest): Promise<ProjectTool> {
    const key = this.key(projectId, toolId);
    const entry = this.running.get(key);
    const logEntry = this.logs.get(key);
    const listening = await probePort(manifest.port);
    const state = entry ? (entry.ready || listening ? 'running' : 'starting') : listening ? 'external' : 'stopped';
    return {
      id: toolId,
      dir: `tools/${toolId}`,
      name: manifest.name,
      description: manifest.description ?? '',
      command: manifest.command,
      port: manifest.port,
      path: manifest.path ?? '/',
      state,
      ...(entry ? { pid: entry.child.pid, startedAt: entry.startedAt } : {}),
      logTail: logEntry ? logEntry.lines.slice(-LOG_TAIL) : [],
      ...(logEntry && logEntry.exitCode !== undefined && !logEntry.stoppedByUser
        ? { lastExitCode: logEntry.exitCode }
        : {}),
    };
  }

  private key(projectId: string, toolId: string): string {
    return `${projectId}:${toolId}`;
  }
}

/** Kills a spawned process and its children (dev servers often fork a bundler). */
function killTree(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.pid === undefined) return Promise.resolve();
  const exited = new Promise<void>(resolve => child.once('exit', () => resolve()));
  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => undefined);
  } else {
    child.kill('SIGTERM');
  }
  return Promise.race([exited, new Promise<void>(r => setTimeout(r, 3000))]);
}
