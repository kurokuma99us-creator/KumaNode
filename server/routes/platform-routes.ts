/**
 * @file Demo publish/gallery, read-only Git snapshot/diff, unified rule storage and settings/backup routes.
 */
import express, { Router } from 'express';
import { hostname as osHostname } from 'node:os';
import type { ProjectKind } from '../../shared/domain/node.ts';
import { projectKindNames, projectKinds } from '../../shared/domain/node.ts';
import type { SystemSettingsSnapshot } from '../../shared/domain/platform.ts';
import {
  commonRuleFileEditSchema,
  demoFinalizeSchema,
  demoPrepareSchema,
  resetCommonRulesSchema,
  resetProjectRulesSchema,
  ruleFileEditSchema,
  syncMissingCommonRulesSchema,
  updateBackupConfigSchema,
  updateNetworkConfigSchema,
} from '../../shared/schemas/index.ts';
import type { Services } from '../bootstrap/services.ts';
import { AppError } from '../core/errors.ts';
import { isCliBundleAvailable, isRegularFile } from '../domain/cli-install.ts';
import { discoverReachableEndpoints } from '../infra/network.ts';
import { authenticate, requireParam } from './route-utils.ts';

/** Creates Express router for Demos, read-only Git, Rules and System Settings/Backups. */
export function createPlatformRouter(services: Services): Router {
  const router = Router();

  router.get('/api/demos', async (req, res) => {
    authenticate(req, services);
    const heads = new Map<string, string>();
    for (const project of services.repos.nodes.listProjects()) {
      if (project.localPath) {
        const head = await services.git.readIntegrationHead(project.id);
        if (head) heads.set(project.id, head);
      }
    }
    res.json({ gallery: services.demos.listGallerySummaries(heads) });
  });

  router.get('/api/projects/:id/demos', (req, res) => {
    authenticate(req, services);
    const projectId = requireParam(req, 'id');
    const project = services.repos.nodes.getProject(projectId);
    res.json({
      projectId,
      demoPort: project.demoPort,
      publishes: services.demos.listProjectPublishes(projectId),
    });
  });

  /** Manually start / stop a project's dedicated Demo port listener. */
  router.post('/api/projects/:id/demos/server/start', async (req, res) => {
    const identity = authenticate(req, services);
    const runtime = await services.demos.startProjectServerManually(requireParam(req, 'id'), identity);
    res.json({ runtime });
  });

  router.post('/api/projects/:id/demos/server/stop', async (req, res) => {
    const identity = authenticate(req, services);
    const runtime = await services.demos.stopProjectServerManually(requireParam(req, 'id'), identity);
    res.json({ runtime });
  });

  router.post('/api/projects/:id/demos/prepare', (req, res) => {
    const identity = authenticate(req, services);
    const body = demoPrepareSchema.parse(req.body);
    const result = services.demos.preparePublish(requireParam(req, 'id'), body, identity);
    res.json(result);
  });

  router.put('/api/demos/blobs/:sha256', express.raw({ type: '*/*', limit: '50mb' }), (req, res) => {
    authenticate(req, services);
    if (!Buffer.isBuffer(req.body)) {
      throw new AppError(422, '缺少二進位檔案內容');
    }
    services.demos.storeBlob(requireParam(req, 'sha256'), req.body);
    res.status(204).end();
  });

  router.post('/api/projects/:id/demos/finalize', (req, res) => {
    const identity = authenticate(req, services);
    const body = demoFinalizeSchema.parse(req.body);
    const result = services.demos.finalizePublish(requireParam(req, 'id'), body.prepareId, identity);
    res.status(201).json(result);
  });

  /** Read-only Git status snapshot (only queries Git when `localPath` is configured). */
  router.get('/api/projects/:id/git', async (req, res) => {
    authenticate(req, services);
    const snapshot = await services.git.getProjectSnapshot(requireParam(req, 'id'));
    res.json(snapshot);
  });

  router.get('/api/projects/:id/git/commits/:sha', async (req, res) => {
    authenticate(req, services);
    const diff = await services.git.getCommitDiff(requireParam(req, 'id'), requireParam(req, 'sha'));
    res.json(diff);
  });

  /** Multi-file project rules & built-in templates (server stores, merges & read-only inspects; never writes repos). */
  const parseQueryKind = (raw: unknown): ProjectKind | undefined => {
    if (raw === undefined || raw === '') return undefined;
    const text = String(raw);
    if ((projectKinds as readonly string[]).includes(text)) return text as ProjectKind;
    throw new AppError(422, `不支援的專案範本類型：${text}`);
  };

  router.get('/api/rules/templates', (req, res) => {
    authenticate(req, services);
    res.json({ templates: services.rules.listTemplateSummaries() });
  });

  router.get('/api/rules/common', (req, res) => {
    authenticate(req, services);
    const kind = parseQueryKind(req.query.kind) ?? 'general';
    res.json(services.rules.getCommonView(kind));
  });

  router.patch('/api/rules/common', (req, res) => {
    const identity = authenticate(req, services);
    const queryKind = parseQueryKind(req.query.kind);
    const body = commonRuleFileEditSchema.parse(req.body);
    const kind = body.kind ?? queryKind ?? 'general';
    const view = services.rules.saveCommonFile(kind, body);
    const verb = body.file === null ? '刪除' : body.file.path !== body.path ? `改名至 ${body.file.path}` : '儲存';
    services.audit.record({
      identity,
      action: 'rules.common.save',
      entityType: 'rules',
      entityId: `common:${kind}`,
      summary: `更新${projectKindNames[kind]}通用規範「${body.path}」（${verb}）`,
    });
    res.json(view);
  });

  router.post('/api/rules/common/reset', (req, res) => {
    const identity = authenticate(req, services);
    const body = resetCommonRulesSchema.parse(req.body);
    const view = services.rules.resetCommon(body.kind, body.path);
    services.audit.record({
      identity,
      action: 'rules.common.reset',
      entityType: 'rules',
      entityId: `common:${body.kind}`,
      summary: body.path
        ? `還原${projectKindNames[body.kind]}通用規範「${body.path}」為內建範本`
        : `還原整套${projectKindNames[body.kind]}通用規範為內建範本`,
    });
    res.json(view);
  });

  router.post('/api/rules/common/sync-missing', (req, res) => {
    const identity = authenticate(req, services);
    const body = syncMissingCommonRulesSchema.parse(req.body);
    const view = services.rules.syncMissingCommon(body.kind);
    services.audit.record({
      identity,
      action: 'rules.common.sync',
      entityType: 'rules',
      entityId: `common:${body.kind}`,
      summary: `補齊${projectKindNames[body.kind]}缺少的內建範本檔案`,
    });
    res.json(view);
  });

  router.get('/api/projects/:id/rules', async (req, res) => {
    authenticate(req, services);
    const projectId = requireParam(req, 'id');
    await services.rulesAutoImport.syncProject(projectId);
    res.json(services.rules.getProjectView(projectId));
  });

  router.patch('/api/projects/:id/rules', (req, res) => {
    const identity = authenticate(req, services);
    const projectId = requireParam(req, 'id');
    const body = ruleFileEditSchema.parse(req.body);
    const view = services.rules.saveProjectFile(projectId, body);
    const verb = body.file === null ? '刪除' : body.file.path !== body.path ? `改名至 ${body.file.path}` : '儲存';
    services.audit.record({
      identity,
      action: 'rules.project.save',
      entityType: 'rules',
      entityId: projectId,
      projectId,
      summary: `更新專案規範「${body.path}」（${verb} · v ${view.merged.version}）`,
    });
    res.json(view);
  });

  router.post('/api/projects/:id/rules/reset', (req, res) => {
    const identity = authenticate(req, services);
    const projectId = requireParam(req, 'id');
    const body = resetProjectRulesSchema.parse(req.body ?? {});
    const view = services.rules.resetProjectRules(projectId, body.path);
    services.audit.record({
      identity,
      action: 'rules.project.reset',
      entityType: 'rules',
      entityId: projectId,
      projectId,
      summary: body.path ? `還原專案規範入口「${body.path}」` : '重設專案專屬規範為預設範本',
    });
    res.json(view);
  });

  router.post('/api/projects/:id/rules/import-local', (req, res) => {
    const identity = authenticate(req, services);
    const projectId = requireParam(req, 'id');
    const result = services.rules.importProjectRulesFromLocal(projectId);
    services.audit.record({
      identity,
      action: 'rules.project.import',
      entityType: 'rules',
      entityId: projectId,
      projectId,
      summary: `從本機倉庫唯讀匯入 ${result.imported.length} 個專案規範檔案`,
    });
    res.json({ imported: result.imported, ...result.view });
  });

  router.get('/api/projects/:id/rules/merged', async (req, res) => {
    authenticate(req, services);
    const projectId = requireParam(req, 'id');
    await services.rulesAutoImport.syncProject(projectId);
    res.json(services.rules.getMergedForProject(projectId));
  });

  router.get('/api/projects/:id/rules/inspect', async (req, res) => {
    authenticate(req, services);
    const projectId = requireParam(req, 'id');
    await services.rulesAutoImport.syncProject(projectId);
    res.json(services.rules.inspectProjectCheckout(projectId));
  });

  /** System settings, network policy and backups (owner-only mutations). */
  router.get('/api/settings', (req, res) => {
    const identity = authenticate(req, services);
    const port = services.getPort();
    const network = services.network.getConfig();
    const isOwner = identity.member.role === 'owner';
    const snapshot: SystemSettingsSnapshot = {
      port,
      hostname: osHostname(),
      dataDirectory: identity.isTrueLoopback ? services.repos.db.dataDirectory : '',
      network,
      endpoints: discoverReachableEndpoints(port, network),
      backup: services.backup.getStatus(),
      members: isOwner ? services.auth.listMembers() : [identity.member],
      tokens: isOwner ? services.auth.listTokens() : [],
      cliAvailable: isCliBundleAvailable(services.cliBundlePath),
      remoteClientAvailable: isRegularFile(services.remoteClientPath),
    };
    res.json(snapshot);
  });

  router.put('/api/settings/network', async (req, res) => {
    const identity = authenticate(req, services);
    services.auth.requireOwner(identity);
    const body = updateNetworkConfigSchema.parse(req.body);
    const network = await services.network.updateConfig(body);
    services.audit.record({
      identity,
      action: 'settings.network.update',
      entityType: 'settings',
      entityId: 'network',
      summary: `更新網路設定（開放其他裝置：${network.remoteEnabled ? '開啟' : '關閉'}）`,
    });
    res.json({
      network,
      endpoints: discoverReachableEndpoints(services.getPort(), network),
    });
  });

  router.put('/api/settings/backup', (req, res) => {
    const identity = authenticate(req, services);
    services.auth.requireOwner(identity);
    const body = updateBackupConfigSchema.parse(req.body);
    const backup = services.backup.updateConfig(body);
    services.audit.record({
      identity,
      action: 'settings.backup.update',
      entityType: 'settings',
      entityId: 'backup',
      summary: `更新備份設定（目錄：${backup.config.directory || '未設定'}）`,
    });
    res.json({ backup });
  });

  router.post('/api/backup/now', (req, res) => {
    const identity = authenticate(req, services);
    services.auth.requireOwner(identity);
    const overrideDir =
      typeof req.body?.directory === 'string' && req.body.directory.trim() ? req.body.directory : undefined;
    const backup = services.backup.runBackupNow(overrideDir);
    services.audit.record({
      identity,
      action: 'backup.run',
      entityType: 'backup',
      entityId: backup.lastBackupPath ?? 'now',
      summary: '執行立即備份',
    });
    res.json({ backup });
  });

  return router;
}
