/**
 * @file 工具中心: every tool declared by every active project (`tools/<id>/kn-tool.json`) as a grid of cards, so a
 * click opens the tool directly (starting it first when needed) instead of going through each project's 工具 tab.
 */
import { ArrowRight, ExternalLink, Power, PowerOff, RefreshCw, Wrench } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PROJECT_TOOL_MANIFEST, type ProjectTool, type ToolHubSnapshot } from '../../../shared/domain/tools.ts';
import { errorMessage } from '../../../shared/error-message.ts';
import { apiJson } from '../../platform/api-client.ts';
import { navigate } from '../../router.ts';
import { useWorkspace } from '../../state/workspace-context.tsx';
import { isToolUp, TOOL_STATE_LABEL, useToolActions } from './use-tool-actions.ts';

const POLL_MS = 5000;

type HubCard = { projectId: string; projectTitle: string; tool: ProjectTool };

export function ToolHubView() {
  const { workspace } = useWorkspace();
  const [snapshot, setSnapshot] = useState<ToolHubSnapshot | null>(null);
  const [loadError, setLoadError] = useState('');
  const [filter, setFilter] = useState('');

  const load = useCallback(async () => {
    try {
      setSnapshot(await apiJson<ToolHubSnapshot>('GET', '/api/tools'));
      setLoadError('');
    } catch (err) {
      setLoadError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const { act, launch, isBusy } = useToolActions(load);

  const rootOf = useCallback(
    (projectId: string) => workspace?.nodes.find(n => n.projectId === projectId && n.parentId === null),
    [workspace],
  );

  const cards = useMemo<HubCard[]>(() => {
    if (!snapshot) return [];
    const term = filter.trim().toLowerCase();
    return snapshot.projects
      .flatMap(p => {
        const projectTitle = rootOf(p.projectId)?.title ?? p.projectId;
        return p.tools.map(tool => ({ projectId: p.projectId, projectTitle, tool }));
      })
      .filter(
        c =>
          !term ||
          c.tool.name.toLowerCase().includes(term) ||
          c.tool.description.toLowerCase().includes(term) ||
          c.projectTitle.toLowerCase().includes(term),
      )
      .sort((a, b) => a.projectTitle.localeCompare(b.projectTitle) || a.tool.name.localeCompare(b.tool.name));
  }, [snapshot, filter, rootOf]);

  const problems = snapshot?.projects.flatMap(p =>
    p.problems.map(problem => ({ ...problem, projectTitle: rootOf(p.projectId)?.title ?? p.projectId })),
  );

  const goToProjectTools = (projectId: string) => {
    const root = rootOf(projectId);
    if (root) navigate({ kind: 'node', projectId, nodeId: root.id, tab: 'tools' });
  };

  return (
    <div className="page-inner">
      <div className="row-between">
        <div>
          <h2 style={{ margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Wrench size={20} />
            <span>工具中心</span>
          </h2>
          <p className="muted" style={{ margin: 0 }}>
            所有專案在 <code>tools/&lt;工具名&gt;/{PROJECT_TOOL_MANIFEST}</code>{' '}
            宣告的編輯器與開發工具。點卡片直接開啟，未啟動的會先由 KN 啟動。
          </p>
        </div>
        <div className="row">
          <input
            className="input"
            style={{ width: 200 }}
            placeholder="篩選工具或專案..."
            value={filter}
            onChange={e => setFilter(e.target.value)}
          />
          <button type="button" className="btn" onClick={() => void load()}>
            <RefreshCw size={14} /> 重新整理
          </button>
        </div>
      </div>

      {loadError && !snapshot ? <div className="panel muted">無法讀取工具清單：{loadError}</div> : null}
      {!snapshot && !loadError ? <div className="panel muted">讀取中…</div> : null}

      {snapshot && cards.length === 0 ? (
        <div className="panel muted" style={{ textAlign: 'center', padding: 36 }}>
          {filter.trim()
            ? '沒有符合篩選的工具。'
            : snapshot.projects.length === 0
              ? '還沒有專案設定本機路徑。到專案的「專案設定」填好本機路徑後，KN 才能找到專案工具。'
              : `已設定本機路徑的專案都還沒有宣告工具。在專案根目錄新增 tools/<工具名>/${PROJECT_TOOL_MANIFEST} 即會出現在這裡。`}
        </div>
      ) : null}

      {cards.length > 0 ? (
        <div className="tool-hub-grid">
          {cards.map(({ projectId, projectTitle, tool }) => {
            const label = TOOL_STATE_LABEL[tool.state];
            const busy = isBusy(projectId, tool);
            const up = isToolUp(tool);
            return (
              <div
                key={`${projectId}/${tool.id}`}
                className={`panel tool-card ${busy ? 'busy' : ''}`}
                role="button"
                tabIndex={0}
                title={up ? `開啟「${tool.name}」` : `啟動並開啟「${tool.name}」`}
                onClick={() => {
                  if (!busy) launch(projectId, tool);
                }}
                onKeyDown={e => {
                  if ((e.key === 'Enter' || e.key === ' ') && !busy) {
                    e.preventDefault();
                    launch(projectId, tool);
                  }
                }}
              >
                <div className="row-between" style={{ alignItems: 'flex-start', gap: 8 }}>
                  <div className="tool-card-icon">
                    <Wrench size={18} />
                  </div>
                  <span className={`badge ${label.tone}`}>{busy ? '處理中…' : label.text}</span>
                </div>
                <strong className="tool-card-name">{tool.name}</strong>
                <div className="tool-card-desc muted">{tool.description || '（沒有描述）'}</div>
                <div className="tool-card-foot">
                  <button
                    type="button"
                    className="tool-card-project"
                    title={`前往「${projectTitle}」的工具頁`}
                    onClick={e => {
                      e.stopPropagation();
                      goToProjectTools(projectId);
                    }}
                  >
                    {projectTitle} <ArrowRight size={11} />
                  </button>
                  <span className="row" style={{ gap: 6 }}>
                    <span className="muted mono" style={{ fontSize: 11.5 }}>
                      :{tool.port}
                    </span>
                    {tool.state === 'running' || tool.state === 'starting' ? (
                      <button
                        type="button"
                        className="btn btn-sm"
                        title="停止"
                        disabled={busy}
                        onClick={e => {
                          e.stopPropagation();
                          void act(projectId, tool, 'stop');
                        }}
                      >
                        <PowerOff size={13} />
                      </button>
                    ) : null}
                    <span className="tool-card-go">{up ? <ExternalLink size={14} /> : <Power size={14} />}</span>
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {problems && problems.length > 0 ? (
        <div className="stack" style={{ gap: 8 }}>
          {problems.map(p => (
            <div key={`${p.projectTitle}/${p.dir}`} className="panel" style={{ color: 'var(--warn)', fontSize: 12.5 }}>
              {p.projectTitle} · {p.dir}/{PROJECT_TOOL_MANIFEST}：{p.message}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
