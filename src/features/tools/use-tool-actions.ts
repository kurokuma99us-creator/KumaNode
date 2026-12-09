/**
 * @file Start, stop and open actions for project tools, shared by the project 工具 tab and the global 工具中心.
 */
import { useState } from 'react';
import { type ProjectTool, toolUrl } from '../../../shared/domain/tools.ts';
import { errorMessage } from '../../../shared/error-message.ts';
import { apiJson } from '../../platform/api-client.ts';
import { useWorkspace } from '../../state/workspace-context.tsx';

const TOOL_LAUNCH_PAGE = '/tool-launch.html';

/** `busy` is `<projectId>/<toolId>` of the tool being started or stopped, or empty. */
export function useToolActions(onChanged: () => Promise<void>) {
  const { notify } = useWorkspace();
  const [busy, setBusy] = useState('');

  const act = async (projectId: string, tool: ProjectTool, action: 'start' | 'stop', openAfter = false) => {
    // Open the tab synchronously so the browser does not treat it as a blocked popup after the await. The
    // placeholder is a KN-served page, not `about:blank`: some shells hand `about:` links to the OS instead.
    const pending = openAfter ? window.open(TOOL_LAUNCH_PAGE, '_blank') : null;
    setBusy(`${projectId}/${tool.id}`);
    try {
      const res = await apiJson<{ tool: ProjectTool }>('POST', `/api/projects/${projectId}/tools/${tool.id}/${action}`);
      notify(action === 'start' ? `已啟動「${tool.name}」` : `已停止「${tool.name}」`, 'success');
      if (pending) pending.location.href = toolUrl(res.tool, window.location);
      await onChanged();
    } catch (err) {
      pending?.close();
      notify(errorMessage(err), 'error');
      await onChanged();
    } finally {
      setBusy('');
    }
  };

  const open = (tool: ProjectTool) => {
    window.open(toolUrl(tool, window.location), '_blank', 'noreferrer');
  };

  /** Opens a running tool, or starts it and opens it once its port answers. */
  const launch = (projectId: string, tool: ProjectTool) => {
    if (isToolUp(tool)) open(tool);
    else void act(projectId, tool, 'start', true);
  };

  const isBusy = (projectId: string, tool: ProjectTool) => busy === `${projectId}/${tool.id}`;

  return { act, open, launch, isBusy };
}

export function isToolUp(tool: ProjectTool): boolean {
  return tool.state === 'running' || tool.state === 'external';
}

export const TOOL_STATE_LABEL: Record<ProjectTool['state'], { text: string; tone: string }> = {
  stopped: { text: '未啟動', tone: 'blocked' },
  starting: { text: '啟動中', tone: 'pending' },
  running: { text: '運行中', tone: 'done' },
  external: { text: '運行中（外部啟動）', tone: 'done' },
};
