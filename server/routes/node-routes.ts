/**
 * @file Workspace snapshot, SSE patch stream, project CRUD/resolve, unlimited-depth node tree and asset upload/download routes.
 */
import { Router } from 'express';
import type { WorkspacePatch } from '../../shared/domain/platform.ts';
import {
  createNodeSchema,
  createProjectSchema,
  linkGitSchema,
  moveNodeSchema,
  startNodeSchema,
  updateNodeSchema,
  updateProjectSchema,
} from '../../shared/schemas/index.ts';
import type { Services } from '../bootstrap/services.ts';
import { AppError } from '../core/errors.ts';
import { assetUpload, authenticate, requireParam } from './route-utils.ts';

/** Creates Express router for workspace, SSE events, projects, unified nodes and assets. */
export function createNodeRouter(services: Services): Router {
  const router = Router();

  router.get('/api/workspace', (req, res) => {
    const identity = authenticate(req, services);
    res.json(services.buildWorkspaceSnapshot(identity.isTrueLoopback));
  });

  router.get('/events', (req, res) => {
    authenticate(req, services);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    req.socket.setKeepAlive(true, 20_000);
    res.write(`data: ${JSON.stringify({ kind: 'hello', version: services.repos.bus.workspaceVersion })}\n\n`);

    const onPatch = (patch: WorkspacePatch) => {
      res.write(`data: ${JSON.stringify(patch)}\n\n`);
    };
    // A data frame, not just an SSE comment, so the page can tell a live stream from one a proxy or a phone
    // dropped without telling it.
    const heartbeat = setInterval(() => {
      res.write(`data: ${JSON.stringify({ kind: 'ping', version: services.repos.bus.workspaceVersion })}\n\n`);
    }, 25_000);
    heartbeat.unref();

    services.repos.bus.changes.on('patch', onPatch);
    req.on('close', () => {
      clearInterval(heartbeat);
      services.repos.bus.changes.off('patch', onPatch);
    });
  });

  router.get('/api/projects', (req, res) => {
    authenticate(req, services);
    res.json({ projects: services.nodes.listProjectsWithRoots() });
  });

  router.get('/api/projects/resolve', (req, res) => {
    const identity = authenticate(req, services);
    const project = typeof req.query.project === 'string' ? req.query.project : undefined;
    const remoteUrl = typeof req.query.remoteUrl === 'string' ? req.query.remoteUrl : undefined;
    const localPath = typeof req.query.localPath === 'string' ? req.query.localPath : undefined;
    const resolved = services.nodes.resolveProject({
      project,
      remoteUrl,
      localPath,
      isTrueLoopback: identity.isTrueLoopback,
    });
    res.json(resolved);
  });

  router.post('/api/projects', (req, res) => {
    const identity = authenticate(req, services);
    const body = createProjectSchema.parse(req.body);
    const created = services.nodes.createProject(body, identity);
    res.status(201).json(created);
  });

  router.patch('/api/projects/:id', (req, res) => {
    const identity = authenticate(req, services);
    const body = updateProjectSchema.parse(req.body);
    const project = services.nodes.updateProject(requireParam(req, 'id'), body, identity);
    res.json({ project });
  });

  router.delete('/api/projects/:id', (req, res) => {
    const identity = authenticate(req, services);
    services.auth.requireOwner(identity);
    services.nodes.deleteProject(requireParam(req, 'id'), identity);
    res.status(204).end();
  });

  router.get('/api/projects/:id/nodes', (req, res) => {
    authenticate(req, services);
    const projectId = requireParam(req, 'id');
    const project = services.repos.nodes.getProject(projectId);
    const all = services.repos.nodes.listProjectNodes(projectId);
    const includeInactive = req.query.all === '1' || req.query.all === 'true';
    const nodes = includeInactive ? all : all.filter(n => n.lifecycle === 'active');
    res.json({ project, nodes });
  });

  router.post('/api/projects/:id/nodes', (req, res) => {
    const identity = authenticate(req, services);
    const body = createNodeSchema.parse(req.body);
    const node = services.nodes.createNode(requireParam(req, 'id'), body, identity);
    res.status(201).json({ node });
  });

  router.get('/api/projects/:id/nodes/:ref', (req, res) => {
    const identity = authenticate(req, services);
    const context = services.nodes.getNodeContext(requireParam(req, 'id'), requireParam(req, 'ref'));
    const dataDirectory = identity.isTrueLoopback ? services.repos.db.dataDirectory : '';
    res.json({ ...context, isTrueLoopback: identity.isTrueLoopback, dataDirectory });
  });

  router.patch('/api/projects/:id/nodes/:ref', (req, res) => {
    const identity = authenticate(req, services);
    const body = updateNodeSchema.parse(req.body);
    const node = services.nodes.updateNode(requireParam(req, 'id'), requireParam(req, 'ref'), body, identity);
    res.json({ node });
  });

  router.post('/api/projects/:id/nodes/:ref/move', (req, res) => {
    const identity = authenticate(req, services);
    const body = moveNodeSchema.parse(req.body);
    const node = services.nodes.moveNode(requireParam(req, 'id'), requireParam(req, 'ref'), body, identity);
    res.json({ node });
  });

  router.post('/api/projects/:id/nodes/:ref/start', (req, res) => {
    const identity = authenticate(req, services);
    const body = startNodeSchema.parse(req.body);
    const context = services.nodes.startNode(requireParam(req, 'id'), requireParam(req, 'ref'), body, identity);
    const dataDirectory = identity.isTrueLoopback ? services.repos.db.dataDirectory : '';
    res.json({ ...context, isTrueLoopback: identity.isTrueLoopback, dataDirectory });
  });

  router.post('/api/projects/:id/nodes/:ref/link-git', (req, res) => {
    const identity = authenticate(req, services);
    const body = linkGitSchema.parse(req.body);
    const node = services.nodes.linkGit(requireParam(req, 'id'), requireParam(req, 'ref'), body, identity);
    res.json({ node });
  });

  router.delete('/api/projects/:id/nodes/:ref', (req, res) => {
    const identity = authenticate(req, services);
    services.auth.requireBrowserDecisionSession(identity);
    services.nodes.deleteNodeHard(requireParam(req, 'id'), requireParam(req, 'ref'), identity);
    res.status(204).end();
  });

  /** Uploads a file and attaches it to a node's images or attachments. */
  router.post('/api/projects/:id/nodes/:ref/attachments', assetUpload.single('file'), (req, res) => {
    const identity = authenticate(req, services);
    if (!req.file) throw new AppError(422, '未收到上傳檔案');
    const fieldRaw = typeof req.body?.field === 'string' ? req.body.field : undefined;
    const field = fieldRaw === 'images' || fieldRaw === 'attachments' ? fieldRaw : undefined;
    const candidate = typeof req.body?.candidate === 'string' ? req.body.candidate : undefined;
    const result = services.assets.attachToNode(
      requireParam(req, 'id'),
      requireParam(req, 'ref'),
      {
        field,
        originalName: req.file.originalname,
        mime: req.file.mimetype,
        buffer: req.file.buffer,
        candidate,
      },
      identity,
    );
    res.status(201).json(result);
  });

  router.delete('/api/projects/:id/nodes/:ref/attachments/:attachmentId', (req, res) => {
    const identity = authenticate(req, services);
    const node = services.assets.removeFromNode(
      requireParam(req, 'id'),
      requireParam(req, 'ref'),
      requireParam(req, 'attachmentId'),
      identity,
    );
    res.json({ node });
  });

  /** Uploads a standalone project asset (used by `kn plan/review/deliver --attach`) before referencing it in a proposal. */
  router.post('/api/projects/:id/assets', assetUpload.single('file'), (req, res) => {
    authenticate(req, services);
    if (!req.file) throw new AppError(422, '未收到上傳檔案');
    const candidate = typeof req.body?.candidate === 'string' ? req.body.candidate : undefined;
    const attachment = services.assets.storeFile({
      projectId: requireParam(req, 'id'),
      originalName: req.file.originalname,
      mime: req.file.mimetype,
      buffer: req.file.buffer,
      candidate,
    });
    res.status(201).json({ attachment });
  });

  /**
   * Streams stored asset bytes with Range support (so video/audio can seek); inline only for safe raster images
   * and audio/video, forced download for HTML/SVG/other files.
   */
  router.get('/api/assets/file', (req, res, next) => {
    authenticate(req, services);
    const storagePath = typeof req.query.path === 'string' ? req.query.path : '';
    const originalName = typeof req.query.name === 'string' ? req.query.name : undefined;
    const file = services.assets.resolveAssetFile(storagePath, originalName);
    const disposition = file.inline ? 'inline' : `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`;
    res.set({
      'Content-Type': file.mime,
      'Content-Disposition': disposition,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=3600',
    });
    res.sendFile(file.absPath, { cacheControl: false, dotfiles: 'allow' }, err => {
      if (err && !res.headersSent) next(err);
    });
  });

  return router;
}
