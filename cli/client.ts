/**
 * @file HTTP client for `kn` CLI with `Idempotency-Key` retries, standardized exit codes and remote asset caching.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import type { KumaNode, NodeAttachment, Project } from '../shared/domain/node.ts';
import { errorMessage } from '../shared/error-message.ts';
import {
  assetCacheRoot,
  CliError,
  EXIT_AUTH,
  EXIT_ERROR,
  EXIT_UNREACHABLE,
  resolveConnection,
  SERVER_UNREACHABLE_MESSAGE,
} from './config.ts';
import type { LocalGitInspection } from './git-env.ts';

/** Authenticated HTTP client talking to one KumaNode server instance. */
export class KnClient {
  readonly baseUrl: string;
  readonly token?: string;

  constructor(override?: { url?: string; token?: string }) {
    const conn = resolveConnection();
    this.baseUrl = (override?.url ?? conn.url).replace(/\/+$/, '');
    this.token = override?.token ?? conn.token;
  }

  private authHeaders(extra?: Record<string, string>): Record<string, string> {
    return {
      ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
      ...(extra ?? {}),
    };
  }

  async requestJson<T>(
    method: string,
    path: string,
    body?: unknown,
    options?: { idempotent?: boolean; timeoutMs?: number },
  ): Promise<T> {
    const isWrite = method !== 'GET' && method !== 'HEAD';
    const idempotencyKey = isWrite && (options?.idempotent ?? true) ? randomUUID() : undefined;
    const headers = this.authHeaders({
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    });

    const maxAttempts = isWrite ? 2 : 1;
    let lastNetworkError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const res = await fetch(`${this.baseUrl}${path}`, {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
          ...(options?.timeoutMs ? { signal: AbortSignal.timeout(options.timeoutMs) } : {}),
        });
        if (res.status === 204) return undefined as T;
        const text = await res.text();
        let parsed: unknown = null;
        try {
          parsed = text ? JSON.parse(text) : null;
        } catch {
          parsed = { error: text };
        }
        if (!res.ok) {
          const msg =
            typeof parsed === 'object' && parsed !== null && typeof Reflect.get(parsed, 'error') === 'string'
              ? String(Reflect.get(parsed, 'error'))
              : `HTTP ${res.status}`;
          if (res.status === 401 || res.status === 403) {
            throw new CliError(EXIT_AUTH, `${msg}（請檢查權限或執行 kn login）`);
          }
          throw new CliError(EXIT_ERROR, msg);
        }
        return parsed as T;
      } catch (err) {
        if (err instanceof CliError) throw err;
        lastNetworkError = err;
        if (attempt < maxAttempts) continue;
      }
    }
    throw new CliError(EXIT_UNREACHABLE, `${SERVER_UNREACHABLE_MESSAGE}（${errorMessage(lastNetworkError)}）`);
  }

  /** Uploads a local file as a standalone project asset (`POST /api/projects/:id/assets`). */
  async uploadProjectAsset(projectId: string, localFilePath: string, candidate?: string): Promise<NodeAttachment> {
    const abs = resolve(localFilePath);
    if (!existsSync(abs)) {
      throw new CliError(EXIT_ERROR, `找不到要上傳的附件檔案：${localFilePath}`);
    }
    const bytes = readFileSync(abs);
    const form = new FormData();
    form.append('file', new Blob([bytes]), basename(abs));
    if (candidate) form.append('candidate', candidate);

    try {
      const res = await fetch(`${this.baseUrl}/api/projects/${projectId}/assets`, {
        method: 'POST',
        headers: this.authHeaders({ 'Idempotency-Key': randomUUID() }),
        body: form,
      });
      const json = (await res.json()) as { attachment?: NodeAttachment; error?: string };
      if (!res.ok || !json.attachment) {
        if (res.status === 401 || res.status === 403) {
          throw new CliError(EXIT_AUTH, json.error ?? '權限不足');
        }
        throw new CliError(EXIT_ERROR, json.error ?? `附件上傳失敗 (HTTP ${res.status})`);
      }
      return json.attachment;
    } catch (err) {
      if (err instanceof CliError) throw err;
      throw new CliError(EXIT_UNREACHABLE, `${SERVER_UNREACHABLE_MESSAGE}（${errorMessage(err)}）`);
    }
  }

  /** Uploads raw Demo blob bytes (`PUT /api/demos/blobs/:sha256`). */
  async uploadDemoBlob(sha256: string, buffer: Buffer): Promise<void> {
    try {
      const res = await fetch(`${this.baseUrl}/api/demos/blobs/${sha256}`, {
        method: 'PUT',
        headers: this.authHeaders({ 'Content-Type': 'application/octet-stream' }),
        body: new Uint8Array(buffer),
      });
      if (!res.ok) {
        const text = await res.text();
        if (res.status === 401 || res.status === 403) throw new CliError(EXIT_AUTH, text || '未登入');
        throw new CliError(EXIT_ERROR, text || `上傳 Demo 檔案失敗 (HTTP ${res.status})`);
      }
    } catch (err) {
      if (err instanceof CliError) throw err;
      throw new CliError(EXIT_UNREACHABLE, `${SERVER_UNREACHABLE_MESSAGE}（${errorMessage(err)}）`);
    }
  }

  /**
   * Resolves a local file path for an attachment:
   * - True loopback: returns the direct server data directory absolute path.
   * - Remote: downloads to `~/.kumanode/cache/<storagePath>` (content-addressed, cached) and returns local path.
   */
  async resolveAttachmentLocalPath(
    attachment: NodeAttachment,
    isTrueLoopback: boolean,
    serverDataDir: string,
  ): Promise<string> {
    if (isTrueLoopback && serverDataDir) {
      return resolve(serverDataDir, attachment.storagePath);
    }
    const localTarget = resolve(assetCacheRoot(), attachment.storagePath);
    if (existsSync(localTarget)) return localTarget;

    mkdirSync(join(localTarget, '..'), { recursive: true });
    const params = new URLSearchParams({ path: attachment.storagePath, name: attachment.name });
    try {
      const res = await fetch(`${this.baseUrl}/api/assets/file?${params.toString()}`, {
        headers: this.authHeaders(),
      });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) throw new CliError(EXIT_AUTH, '下載附件權限不足');
        throw new CliError(EXIT_ERROR, `下載附件失敗：${attachment.name}`);
      }
      const arrBuf = await res.arrayBuffer();
      writeFileSync(localTarget, Buffer.from(arrBuf));
      return localTarget;
    } catch (err) {
      if (err instanceof CliError) throw err;
      throw new CliError(EXIT_UNREACHABLE, `${SERVER_UNREACHABLE_MESSAGE}（${errorMessage(err)}）`);
    }
  }

  /** Resolves project using 4-layer precedence: `--project` -> `git config` -> `remoteUrl` -> `localPath`. */
  async resolveProject(
    projectFlag: string | undefined,
    gitInfo: LocalGitInspection,
  ): Promise<{ project: Project; rootNode: KumaNode }> {
    const params = new URLSearchParams();
    if (projectFlag) {
      params.set('project', projectFlag);
    } else if (gitInfo.configProjectId) {
      params.set('project', gitInfo.configProjectId);
    } else {
      if (gitInfo.remoteUrl) params.set('remoteUrl', gitInfo.remoteUrl);
      if (gitInfo.mainRepoPath) params.set('localPath', gitInfo.mainRepoPath);
    }
    return this.requestJson<{ project: Project; rootNode: KumaNode }>(
      'GET',
      `/api/projects/resolve?${params.toString()}`,
    );
  }
}
