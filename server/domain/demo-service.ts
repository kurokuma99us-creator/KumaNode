/**
 * @file Content-addressed H5 game Demo publish manager, retention/GC engine and per-project dedicated HTTP Demo
 * servers (`4900+`, origin-isolated from main API, cookie-authenticated on non-loopback connections).
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { join } from 'node:path';
import type { AuthIdentity } from '../../shared/domain/auth.ts';
import type { DemoManifestFile, DemoPortRuntime, DemoPublish, ProjectDemoSummary } from '../../shared/domain/demo.ts';
import type { Project } from '../../shared/domain/node.ts';
import { errorMessage } from '../../shared/error-message.ts';
import { nowIso } from '../../shared/time.ts';
import { AppError } from '../core/errors.ts';
import type { Repositories } from '../db/index.ts';
import { mimeForPath, validateSafeRelPath } from '../infra/files.ts';
import { log } from '../infra/log.ts';
import { isHostAllowed, isTrueLoopbackRequest } from '../infra/network.ts';
import type { AuditService } from './audit-service.ts';
import type { AuthService } from './auth-service.ts';
import { readCookie, SESSION_COOKIE_NAME } from './auth-service.ts';
import type { NetworkService } from './network-service.ts';

const MAX_RECENT_PUBLISHES_PER_PROJECT = 10;
const PREPARE_TTL_MS = 15 * 60_000;
/** Fixed Demo path segment that always serves the newest integration-branch publish. */
export const LATEST_DEMO_SEGMENT = 'latest';

type PreparedPublish = {
  id: string;
  projectId: string;
  nodeId?: string;
  label?: string;
  commit: string;
  branch: string;
  dirty: boolean;
  entry: string;
  files: DemoManifestFile[];
  author?: string;
  memberId: string;
  expiresAtMs: number;
};

type DemoServerHandle = {
  projectId: string;
  port: number;
  host: string;
  server: Server | null;
  running: boolean;
  error?: string;
};

/** Manages SHA-256 deduplicated Demo snapshots and isolated per-project Demo HTTP listeners. */
/** 401 page for Demo visitors without a KN session: explains why and links KN on the same host so the cookie applies. */
export function demoSignInPage(hostHeader: string | undefined, appPort: number | undefined): string {
  const host = (hostHeader ?? '').replace(/:\d+$/, '');
  const knUrl = host && appPort ? `http://${host}:${appPort}/` : '';
  const safe = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const link = knUrl ? `<p><a href="${safe(knUrl)}">${safe(knUrl)}</a></p>` : '';
  return [
    '<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title>需要先登入 KumaNode</title></head><body style="font-family:system-ui,sans-serif;padding:24px;line-height:1.6">',
    '<h1 style="font-size:20px">需要先登入 KumaNode</h1>',
    '<p>Demo 只開放給已登入 KumaNode 的瀏覽器。請用<strong>這個瀏覽器</strong>打開下面的 KN 網址登入或配對，再回來重新整理本頁。</p>',
    link,
    '<p style="color:#666">KN 與 Demo 要用同一個主機位址開啟（例如都用區域網 IP），登入狀態才會共用。</p>',
    '</body></html>',
  ].join('');
}

export class DemoService {
  private readonly repos: Repositories;
  private readonly auth: AuthService;
  private readonly network: NetworkService;
  private readonly audit: AuditService;
  private readonly prepared = new Map<string, PreparedPublish>();
  private readonly servers = new Map<string, DemoServerHandle>();
  /** Projects whose Demo listener a member manually stopped (in-memory; cleared on manual start or restart). */
  private readonly manuallyStopped = new Set<string>();
  private readonly enableListeners: boolean;
  private readonly getAppPort: (() => number) | undefined;

  constructor(deps: {
    repos: Repositories;
    auth: AuthService;
    network: NetworkService;
    audit: AuditService;
    enableListeners?: boolean;
    /** KN web port, used to link the sign-in page when a Demo visitor has no KN session. */
    getAppPort?: () => number;
  }) {
    this.repos = deps.repos;
    this.auth = deps.auth;
    this.network = deps.network;
    this.audit = deps.audit;
    this.enableListeners = deps.enableListeners ?? true;
    this.getAppPort = deps.getAppPort;
  }

  private blobsDir(): string {
    return join(this.repos.db.dataDirectory, 'demos', 'blobs');
  }

  private publishesDir(): string {
    return join(this.repos.db.dataDirectory, 'demos', 'publishes');
  }

  private blobPath(sha256: string): string {
    return join(this.blobsDir(), sha256.slice(0, 2), sha256);
  }

  private manifestPath(publishId: string): string {
    return join(this.publishesDir(), `${publishId}.json`);
  }

  /** Step 1 of Demo publish: validates manifest paths and tells CLI which SHA-256 blobs are missing. */
  preparePublish(
    projectId: string,
    input: {
      nodeRef?: string;
      label?: string;
      commit?: string;
      branch?: string;
      dirty?: boolean;
      entry?: string;
      files: DemoManifestFile[];
      author?: string;
    },
    identity: AuthIdentity,
  ): { prepareId: string; missingHashes: string[]; totalFiles: number; totalBytes: number } {
    this.pruneExpiredPrepared();
    this.repos.nodes.getProject(projectId);
    const node = input.nodeRef ? this.repos.nodes.resolveNodeRef(projectId, input.nodeRef) : undefined;
    const entry = validateSafeRelPath(input.entry ?? 'index.html');
    const seenPaths = new Set<string>();
    const normalizedFiles: DemoManifestFile[] = [];
    const missingSet = new Set<string>();
    let totalBytes = 0;

    for (const file of input.files) {
      const safePath = validateSafeRelPath(file.path);
      if (seenPaths.has(safePath)) throw new AppError(422, `Demo 清單含重複路徑：${safePath}`);
      seenPaths.add(safePath);
      const sha = file.sha256.toLowerCase();
      normalizedFiles.push({ path: safePath, sha256: sha, size: file.size });
      totalBytes += file.size;
      if (!existsSync(this.blobPath(sha))) {
        missingSet.add(sha);
      }
    }

    if (!seenPaths.has(entry)) {
      throw new AppError(422, `Demo 清單中找不到入口檔：${entry}`);
    }

    const prepareId = randomUUID();
    this.prepared.set(prepareId, {
      id: prepareId,
      projectId,
      ...(node ? { nodeId: node.id } : {}),
      ...(input.label ? { label: input.label } : {}),
      commit: input.commit ?? '',
      branch: input.branch ?? '',
      dirty: Boolean(input.dirty),
      entry,
      files: normalizedFiles,
      ...(input.author ? { author: input.author } : {}),
      memberId: identity.member.id,
      expiresAtMs: Date.now() + PREPARE_TTL_MS,
    });

    return {
      prepareId,
      missingHashes: [...missingSet],
      totalFiles: normalizedFiles.length,
      totalBytes,
    };
  }

  /** Step 2 of Demo publish: verifies SHA-256 and stores a content-addressed blob. */
  storeBlob(expectedSha256: string, buffer: Buffer): void {
    const normalized = expectedSha256.toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(normalized)) {
      throw new AppError(422, '無效的 SHA-256 雜湊');
    }
    const actual = createHash('sha256').update(buffer).digest('hex');
    if (actual !== normalized) {
      throw new AppError(422, '上傳檔案雜湊與宣告不符');
    }
    const target = this.blobPath(normalized);
    if (existsSync(target)) return;
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, buffer);
  }

  /** Step 3 of Demo publish: verifies all blobs exist, writes manifest + DB row, and prunes old publishes. */
  finalizePublish(
    projectId: string,
    prepareId: string,
    identity: AuthIdentity,
  ): { publish: DemoPublish; demoPort: number } {
    this.pruneExpiredPrepared();
    const prep = this.prepared.get(prepareId);
    if (!prep || prep.projectId !== projectId) {
      throw new AppError(404, '找不到對應的 Demo 準備工作階段，請重新發佈');
    }
    for (const file of prep.files) {
      if (!existsSync(this.blobPath(file.sha256))) {
        throw new AppError(422, `缺少檔案內容雜湊：${file.sha256}（${file.path}）`);
      }
    }
    this.prepared.delete(prepareId);

    const project = this.repos.nodes.getProject(projectId);
    const publishId = randomUUID().slice(0, 12);
    const totalBytes = prep.files.reduce((sum, f) => sum + f.size, 0);
    const publish: DemoPublish = {
      id: publishId,
      projectId,
      ...(prep.nodeId ? { nodeId: prep.nodeId } : {}),
      ...(prep.label ? { label: prep.label } : {}),
      commit: prep.commit,
      branch: prep.branch,
      dirty: prep.dirty,
      entry: prep.entry,
      fileCount: prep.files.length,
      bytes: totalBytes,
      memberId: identity.member.id,
      createdAt: nowIso(),
    };

    mkdirSync(this.publishesDir(), { recursive: true });
    writeFileSync(this.manifestPath(publishId), JSON.stringify(prep.files), 'utf8');

    this.repos.db.transaction(() => {
      this.repos.writebacks.insertDemo(publish);
      this.audit.record({
        identity,
        author: prep.author,
        action: 'demo.publish',
        entityType: 'demo',
        entityId: publish.id,
        projectId,
        summary: `發佈 H5 Demo ${publish.id}（${publish.fileCount} 檔${publish.commit ? ` · ${publish.commit.slice(0, 7)}` : ''}）`,
      });
    });

    this.pruneProjectPublishes(projectId);
    return { publish, demoPort: project.demoPort };
  }

  /** Keeps latest 10 publishes + any publish referenced by a pending delivery; removes stale manifests & orphan blobs. */
  pruneProjectPublishes(projectId: string): void {
    const all = this.repos.writebacks.listProjectDemos(projectId);
    if (all.length <= MAX_RECENT_PUBLISHES_PER_PROJECT) return;

    const pinnedIds = new Set<string>();
    // `/latest/` must keep working even after many task-branch publishes.
    const latestIntegration = this.findLatestIntegrationPublish(projectId);
    if (latestIntegration) pinnedIds.add(latestIntegration.id);
    for (const proposal of this.repos.writebacks.listAllProposals()) {
      if (proposal.projectId !== projectId || proposal.kind !== 'delivery') continue;
      for (const version of proposal.versions) {
        if (version.state === 'pending' && version.demoPublishId) {
          pinnedIds.add(version.demoPublishId);
        }
      }
    }

    const toDelete = all.slice(MAX_RECENT_PUBLISHES_PER_PROJECT).filter(publish => !pinnedIds.has(publish.id));
    if (toDelete.length === 0) return;

    for (const publish of toDelete) {
      this.repos.writebacks.deleteDemo(projectId, publish.id);
      rmSync(this.manifestPath(publish.id), { force: true });
    }
    this.gcOrphanBlobs();
  }

  private gcOrphanBlobs(): void {
    const referenced = new Set<string>();
    const pubDir = this.publishesDir();
    if (existsSync(pubDir)) {
      for (const name of readdirSync(pubDir)) {
        if (!name.endsWith('.json')) continue;
        try {
          const manifest = JSON.parse(readFileSync(join(pubDir, name), 'utf8')) as DemoManifestFile[];
          for (const entry of manifest) referenced.add(entry.sha256);
        } catch (error) {
          log.debug('demo.gc', 'failed to read manifest during GC', { name, error });
        }
      }
    }
    const blobsRoot = this.blobsDir();
    if (!existsSync(blobsRoot)) return;
    for (const prefix of readdirSync(blobsRoot)) {
      const sub = join(blobsRoot, prefix);
      for (const sha of readdirSync(sub)) {
        if (!referenced.has(sha)) {
          rmSync(join(sub, sha), { force: true });
        }
      }
    }
  }

  listProjectPublishes(projectId: string): DemoPublish[] {
    this.repos.nodes.getProject(projectId);
    return this.repos.writebacks.listProjectDemos(projectId);
  }

  listPortRuntimes(): DemoPortRuntime[] {
    return this.repos.nodes.listProjects().map(project => {
      const handle = this.servers.get(project.id);
      return {
        projectId: project.id,
        port: project.demoPort,
        running: handle?.running ?? false,
        ...(this.manuallyStopped.has(project.id) ? { stopped: true } : {}),
        ...(handle?.error ? { error: handle.error } : {}),
      };
    });
  }

  listGallerySummaries(integrationHeadByProject?: Map<string, string>): ProjectDemoSummary[] {
    const projects = this.repos.nodes.listProjects().filter(p => p.lifecycle === 'active');
    return projects.map(project => {
      const root = this.repos.nodes.getRootNode(project.id);
      const publishes = this.repos.writebacks.listProjectDemos(project.id);
      const latest = publishes[0];
      const handle = this.servers.get(project.id);
      const integrationHead = integrationHeadByProject?.get(project.id);
      const stale = Boolean(latest && integrationHead && latest.commit && latest.commit !== integrationHead);
      return {
        projectId: project.id,
        projectTitle: root.title,
        demoPort: project.demoPort,
        portRunning: handle?.running ?? false,
        ...(this.manuallyStopped.has(project.id) ? { portStopped: true } : {}),
        ...(handle?.error ? { portError: handle.error } : {}),
        ...(latest ? { latestPublish: latest } : {}),
        ...(integrationHead ? { latestIntegrationCommit: integrationHead } : {}),
        stale,
        publishCount: publishes.length,
      };
    });
  }

  /** Starts dedicated Demo HTTP servers for all existing projects (failures never block main startup). */
  async startAllProjectServers(): Promise<void> {
    if (!this.enableListeners) return;
    for (const project of this.repos.nodes.listProjects()) {
      if (project.lifecycle === 'active') {
        await this.syncProjectServer(project);
      }
    }
  }

  /** Starts or rebinds one project's dedicated Demo port listener. */
  async syncProjectServer(project: Project): Promise<DemoPortRuntime> {
    const desiredHost = this.network.getConfig().remoteEnabled ? '0.0.0.0' : '127.0.0.1';
    const existing = this.servers.get(project.id);
    if (project.lifecycle !== 'active') {
      await this.stopProjectServer(project.id);
      return { projectId: project.id, port: project.demoPort, running: false };
    }
    if (this.manuallyStopped.has(project.id)) {
      await this.stopProjectServer(project.id);
      return { projectId: project.id, port: project.demoPort, running: false, stopped: true };
    }
    if (existing?.running && existing.port === project.demoPort && existing.host === desiredHost) {
      return { projectId: project.id, port: existing.port, running: true };
    }
    await this.stopProjectServer(project.id);
    if (!this.enableListeners) {
      const runtime: DemoPortRuntime = { projectId: project.id, port: project.demoPort, running: false };
      this.servers.set(project.id, {
        projectId: project.id,
        port: project.demoPort,
        host: desiredHost,
        server: null,
        running: false,
      });
      return runtime;
    }

    const server = createServer((req, res) => {
      this.handleDemoRequest(project.id, project.demoPort, req, res);
    });

    const runtime = await new Promise<DemoPortRuntime>(resolvePromise => {
      server.once('error', (err: unknown) => {
        const msg = errorMessage(err, 'Demo 埠無法綁定');
        log.warn('demo.server', 'failed to bind dedicated demo port', {
          projectId: project.id,
          port: project.demoPort,
          host: desiredHost,
          error: err,
        });
        this.servers.set(project.id, {
          projectId: project.id,
          port: project.demoPort,
          host: desiredHost,
          server: null,
          running: false,
          error: msg,
        });
        resolvePromise({ projectId: project.id, port: project.demoPort, running: false, error: msg });
      });
      server.listen(project.demoPort, desiredHost, () => {
        log.info('demo.server', 'dedicated demo port listening', {
          projectId: project.id,
          port: project.demoPort,
          host: desiredHost,
        });
        this.servers.set(project.id, {
          projectId: project.id,
          port: project.demoPort,
          host: desiredHost,
          server,
          running: true,
        });
        resolvePromise({ projectId: project.id, port: project.demoPort, running: true });
      });
    });

    this.repos.bus.queuePatch({ kind: 'demo-port', runtime });
    return runtime;
  }

  /** Member-initiated start: clears the manual-stop flag and (re)binds the project's Demo port. */
  async startProjectServerManually(projectId: string, identity: AuthIdentity): Promise<DemoPortRuntime> {
    const project = this.repos.nodes.getProject(projectId);
    if (project.lifecycle !== 'active') {
      throw new AppError(409, '專案未處於活躍狀態，無法啟動 Demo');
    }
    this.manuallyStopped.delete(projectId);
    const runtime = await this.syncProjectServer(project);
    this.audit.record({
      identity,
      action: 'demo.server.start',
      entityType: 'demo',
      entityId: projectId,
      projectId,
      summary: runtime.running
        ? `啟動 Demo 專用埠 ${runtime.port}`
        : `嘗試啟動 Demo 專用埠 ${runtime.port}（${runtime.error ?? '未綁定'}）`,
    });
    return runtime;
  }

  /** Member-initiated stop: closes the Demo listener and keeps it closed across rebinds/project updates. */
  async stopProjectServerManually(projectId: string, identity: AuthIdentity): Promise<DemoPortRuntime> {
    const project = this.repos.nodes.getProject(projectId);
    this.manuallyStopped.add(projectId);
    await this.stopProjectServer(projectId);
    const runtime: DemoPortRuntime = { projectId, port: project.demoPort, running: false, stopped: true };
    this.repos.bus.queuePatch({ kind: 'demo-port', runtime });
    this.audit.record({
      identity,
      action: 'demo.server.stop',
      entityType: 'demo',
      entityId: projectId,
      projectId,
      summary: `關閉 Demo 專用埠 ${project.demoPort}`,
    });
    return runtime;
  }

  async stopProjectServer(projectId: string): Promise<void> {
    const existing = this.servers.get(projectId);
    this.servers.delete(projectId);
    if (!existing?.server) return;
    await new Promise<void>(resolveClose => {
      existing.server?.closeAllConnections();
      existing.server?.close(() => resolveClose());
    });
  }

  async rebindAll(): Promise<void> {
    if (!this.enableListeners) return;
    for (const project of this.repos.nodes.listProjects()) {
      await this.syncProjectServer(project);
    }
  }

  async closeAll(): Promise<void> {
    const ids = [...this.servers.keys()];
    await Promise.all(ids.map(id => this.stopProjectServer(id)));
  }

  private handleDemoRequest(projectId: string, port: number, req: IncomingMessage, res: ServerResponse): void {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    const netConfig = this.network.getConfig();
    if (!isHostAllowed(req.headers.host, port, netConfig)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden Host');
      return;
    }

    if (!isTrueLoopbackRequest(req, port)) {
      const cookieVal = readCookie(req.headers.cookie, SESSION_COOKIE_NAME);
      const authed = cookieVal ? this.auth.resolveBrowserCookie(cookieVal) : null;
      if (!authed) {
        res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(req.method === 'HEAD' ? undefined : demoSignInPage(req.headers.host, this.getAppPort?.()));
        return;
      }
    }

    const rawUrl = req.url ?? '/';
    const pathname = rawUrl.split('?')[0] ?? '/';
    const parts = pathname.split('/').filter(Boolean);
    const firstSegment = parts[0];
    if (!firstSegment) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Demo Not Found');
      return;
    }

    // `/latest/` serves the newest publish built from the integration branch in place, so one bookmark keeps
    // showing the current trunk build; relative asset paths resolve under `/latest/` like any publish.
    const isLatest = firstSegment === LATEST_DEMO_SEGMENT;
    const publish = isLatest
      ? this.findLatestIntegrationPublish(projectId)
      : this.repos.writebacks.findDemo(firstSegment);
    if (!publish || publish.projectId !== projectId) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(isLatest ? 'No Demo Published From The Integration Branch Yet' : 'Demo Publish Not Found');
      return;
    }
    const publishId = publish.id;

    if (parts.length === 1 && !pathname.endsWith('/')) {
      res.writeHead(302, { Location: `/${firstSegment}/` });
      res.end();
      return;
    }

    const subPathRaw = parts.slice(1).join('/');
    let relPath: string;
    try {
      relPath = subPathRaw ? validateSafeRelPath(decodeURIComponent(subPathRaw)) : publish.entry;
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Invalid Path');
      return;
    }

    const manifestFile = this.manifestPath(publishId);
    if (!existsSync(manifestFile)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Manifest Missing');
      return;
    }
    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as DemoManifestFile[];
    const match = manifest.find(item => item.path === relPath);
    if (!match) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('File Not Found');
      return;
    }
    const blobFile = this.blobPath(match.sha256);
    if (!existsSync(blobFile)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Blob Missing');
      return;
    }

    const body = readFileSync(blobFile);
    res.writeHead(200, {
      'Content-Type': mimeForPath(relPath),
      'Content-Length': String(body.length),
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(body);
  }

  /** Newest clean publish whose branch is the project's integration branch (publishes are listed newest first). */
  findLatestIntegrationPublish(projectId: string): DemoPublish | undefined {
    const project = this.repos.nodes.getProject(projectId);
    const branch = project.integrationBranch || 'main';
    return this.repos.writebacks.listProjectDemos(projectId).find(p => p.branch === branch && !p.dirty);
  }

  private pruneExpiredPrepared(): void {
    const now = Date.now();
    for (const [id, item] of this.prepared) {
      if (item.expiresAtMs < now) this.prepared.delete(id);
    }
  }
}
