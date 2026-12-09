/**
 * @file Server-side asset storage (`<data>/assets/<projectId>/<sha12>-<safeName>`) with content-addressed dedup,
 * 50 MB size cap and safe inline/attachment response classification.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { AuthIdentity } from '../../shared/domain/auth.ts';
import type { KumaNode, NodeAttachment } from '../../shared/domain/node.ts';
import { nowIso } from '../../shared/time.ts';
import { AppError } from '../core/errors.ts';
import type { Repositories } from '../db/index.ts';
import {
  isInlineMediaMime,
  isSafeInlineImageMime,
  mimeForPath,
  sanitizeFilename,
  validateSafeRelPath,
} from '../infra/files.ts';
import type { AuditService } from './audit-service.ts';

export const MAX_ASSET_BYTES = 50 * 1024 * 1024;

/** Stores and serves uploaded images and attachments inside `<data>/assets/<projectId>/`. */
export class AssetService {
  private readonly repos: Repositories;
  private readonly audit: AuditService;

  constructor(deps: { repos: Repositories; audit: AuditService }) {
    this.repos = deps.repos;
    this.audit = deps.audit;
  }

  /** Stores raw bytes under `<data>/assets/<projectId>/<sha12>-<safeName>` and returns its metadata. */
  storeFile(input: {
    projectId: string;
    originalName: string;
    mime?: string;
    buffer: Buffer;
    candidate?: string;
  }): NodeAttachment {
    if (input.buffer.length > MAX_ASSET_BYTES) {
      throw new AppError(422, '單檔大小不可超過 50 MB');
    }
    this.repos.nodes.getProject(input.projectId);
    const checksum = createHash('sha256').update(input.buffer).digest('hex');
    const safeName = sanitizeFilename(input.originalName);
    const relPath = `assets/${input.projectId}/${checksum.slice(0, 12)}-${safeName}`;
    const absPath = this.resolveAbsolutePath(relPath);
    mkdirSync(join(absPath, '..'), { recursive: true });
    if (!existsSync(absPath)) {
      writeFileSync(absPath, input.buffer);
    }
    const mime = input.mime && input.mime !== 'application/octet-stream' ? input.mime : mimeForPath(safeName);
    return {
      id: randomUUID(),
      name: safeName,
      mime,
      size: input.buffer.length,
      checksum,
      storagePath: relPath,
      ...(input.candidate ? { candidate: input.candidate } : {}),
    };
  }

  /** Uploads and attaches a file directly onto a node's `images` or `attachments` list. */
  attachToNode(
    projectId: string,
    nodeRef: string,
    input: {
      field?: 'images' | 'attachments';
      originalName: string;
      mime?: string;
      buffer: Buffer;
      candidate?: string;
    },
    identity: AuthIdentity,
  ): { node: KumaNode; attachment: NodeAttachment } {
    const attachment = this.storeFile({
      projectId,
      originalName: input.originalName,
      mime: input.mime,
      buffer: input.buffer,
      candidate: input.candidate,
    });
    const field = input.field ?? (isSafeInlineImageMime(attachment.mime) ? 'images' : 'attachments');

    const node = this.repos.db.transaction(() => {
      const existing = this.repos.nodes.resolveNodeRef(projectId, nodeRef);
      const next: KumaNode = {
        ...existing,
        [field]: [...existing[field], attachment],
        revision: existing.revision + 1,
        updatedAt: nowIso(),
      };
      this.repos.nodes.saveNode(next);
      this.audit.record({
        identity,
        action: 'node.attach',
        entityType: 'node',
        entityId: existing.id,
        projectId,
        summary: `上傳附件「${attachment.name}」至 ${existing.shortCode}`,
      });
      return next;
    });
    return { node, attachment };
  }

  /** Removes an attachment reference from a node. */
  removeFromNode(projectId: string, nodeRef: string, attachmentId: string, identity: AuthIdentity): KumaNode {
    return this.repos.db.transaction(() => {
      const existing = this.repos.nodes.resolveNodeRef(projectId, nodeRef);
      const nextImages = existing.images.filter(a => a.id !== attachmentId);
      const nextAttachments = existing.attachments.filter(a => a.id !== attachmentId);
      if (nextImages.length === existing.images.length && nextAttachments.length === existing.attachments.length) {
        throw new AppError(404, `找不到附件：${attachmentId}`);
      }
      const next: KumaNode = {
        ...existing,
        images: nextImages,
        attachments: nextAttachments,
        revision: existing.revision + 1,
        updatedAt: nowIso(),
      };
      this.repos.nodes.saveNode(next);
      this.audit.record({
        identity,
        action: 'node.detach',
        entityType: 'node',
        entityId: existing.id,
        projectId,
        summary: `自 ${existing.shortCode} 移除附件 ${attachmentId}`,
      });
      return next;
    });
  }

  /** Resolves a validated relative `storagePath` inside `<data>` to its absolute host path. */
  resolveAbsolutePath(storagePath: string): string {
    const safeRel = validateSafeRelPath(storagePath);
    if (!safeRel.startsWith('assets/')) {
      throw new AppError(403, '不允許存取非附件目錄的檔案');
    }
    const base = resolve(this.repos.db.dataDirectory);
    const full = resolve(base, safeRel);
    if (!full.startsWith(base)) {
      throw new AppError(403, '不合法的附件路徑');
    }
    return full;
  }

  /**
   * Resolves a stored asset for streaming + safe response headers. Inline only for png/jpeg/webp/gif and
   * audio/video (media elements can't run script); HTML/SVG and everything else force download.
   */
  resolveAssetFile(
    storagePath: string,
    originalName?: string,
  ): { absPath: string; mime: string; inline: boolean; name: string } {
    const absPath = this.resolveAbsolutePath(storagePath);
    if (!existsSync(absPath)) throw new AppError(404, '找不到附件檔案');
    const name = originalName ? sanitizeFilename(originalName) : (absPath.split(/[\\/]/).pop() ?? 'file');
    const mime = mimeForPath(name);
    const inline = isSafeInlineImageMime(mime) || isInlineMediaMime(mime);
    return { absPath, mime, inline, name };
  }
}
