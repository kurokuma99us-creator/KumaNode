/**
 * @file Project tool routes: list `tools/<id>/kn-tool.json` entries and start or stop the tool servers.
 */
import { Router } from 'express';
import type { Services } from '../bootstrap/services.ts';
import { authenticate, requireParam } from './route-utils.ts';

/** Creates Express router for the project 工具 tab. */
export function createToolRouter(services: Services): Router {
  const router = Router();

  router.get('/api/tools', async (req, res) => {
    authenticate(req, services);
    res.json(await services.tools.listAllTools());
  });

  router.get('/api/projects/:id/tools', async (req, res) => {
    authenticate(req, services);
    res.json(await services.tools.listTools(requireParam(req, 'id')));
  });

  router.post('/api/projects/:id/tools/:toolId/start', async (req, res) => {
    const identity = authenticate(req, services);
    // Runs a command from the project checkout, so only the owner may trigger it.
    services.auth.requireOwner(identity);
    const projectId = requireParam(req, 'id');
    const tool = await services.tools.startTool(projectId, requireParam(req, 'toolId'));
    services.audit.record({
      identity,
      action: 'tools.start',
      entityType: 'project',
      entityId: projectId,
      projectId,
      summary: `啟動工具「${tool.name}」（埠 ${tool.port}）`,
    });
    res.json({ tool });
  });

  router.post('/api/projects/:id/tools/:toolId/stop', async (req, res) => {
    const identity = authenticate(req, services);
    services.auth.requireOwner(identity);
    const projectId = requireParam(req, 'id');
    const tool = await services.tools.stopTool(projectId, requireParam(req, 'toolId'));
    services.audit.record({
      identity,
      action: 'tools.stop',
      entityType: 'project',
      entityId: projectId,
      projectId,
      summary: `停止工具「${tool.name}」`,
    });
    res.json({ tool });
  });

  return router;
}
