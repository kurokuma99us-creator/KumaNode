/**
 * @file Project 工具 tab: lists the editors and dev tools a project declares in `tools/<id>/kn-tool.json` and starts,
 * opens or stops them, so every project has one stable entry for its skill editor, value editor and similar tools.
 */
import { ExternalLink, Power, PowerOff, RefreshCw, Wrench } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { Project } from '../../../shared/domain/node.ts';
import { PROJECT_TOOL_MANIFEST, type ProjectToolsSnapshot } from '../../../shared/domain/tools.ts';
import { errorMessage } from '../../../shared/error-message.ts';
import { apiJson } from '../../platform/api-client.ts';
import { isToolUp, TOOL_STATE_LABEL, useToolActions } from './use-tool-actions.ts';

const POLL_MS = 5000;

const MANIFEST_EXAMPLE = `{
  "name": "技能管理器",
  "description": "瀏覽與修改技能，存檔寫回遊戲資料",
  "command": ["node", "tools/skill-manager/serve.mjs"],
  "port": 5175,
  "path": "/"
}`;

export function ProjectToolsView({ project }: { project: Project }) {
  const [snapshot, setSnapshot] = useState<ProjectToolsSnapshot | null>(null);
  const [loadError, setLoadError] = useState('');

  const load = useCallback(async () => {
    try {
      setSnapshot(await apiJson<ProjectToolsSnapshot>('GET', `/api/projects/${project.id}/tools`));
      setLoadError('');
    } catch (err) {
      setLoadError(errorMessage(err));
    }
  }, [project.id]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const { act, open, isBusy } = useToolActions(load);

  if (loadError && !snapshot) {
    return <div className="panel muted">無法讀取工具清單：{loadError}</div>;
  }
  if (!snapshot) return <div className="panel muted">讀取中…</div>;
  if (!snapshot.hasLocalPath) {
    return (
      <div className="panel muted">
        這個專案還沒有設定本機路徑。到「專案設定」填好專案在這台電腦上的位置後，KN 才能找到並啟動專案工具。
      </div>
    );
  }

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="row-between">
        <div className="muted" style={{ fontSize: 12.5 }}>
          專案在 <code>tools/&lt;工具名&gt;/{PROJECT_TOOL_MANIFEST}</code> 宣告的編輯器與開發工具。由 KN
          啟動後可存檔寫回專案檔案；其他裝置開啟時用同一個區域網位址。
        </div>
        <button type="button" className="btn btn-sm" onClick={() => void load()}>
          <RefreshCw size={13} /> 重新整理
        </button>
      </div>

      {snapshot.tools.map(tool => {
        const label = TOOL_STATE_LABEL[tool.state];
        const busy = isBusy(project.id, tool);
        const isUp = isToolUp(tool);
        return (
          <div key={tool.id} className="panel stack" style={{ gap: 8 }}>
            <div className="row-between">
              <div className="row" style={{ gap: 10 }}>
                <Wrench size={15} />
                <strong>{tool.name}</strong>
                <span className={`badge ${label.tone}`}>
                  {label.text} · 埠 {tool.port}
                </span>
              </div>
              <div className="row">
                {isUp ? (
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => open(tool)}>
                    <ExternalLink size={13} /> 開啟
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={busy}
                    onClick={() => void act(project.id, tool, 'start', true)}
                  >
                    <Power size={13} /> {busy ? '啟動中…' : '啟動並開啟'}
                  </button>
                )}
                {tool.state === 'running' || tool.state === 'starting' ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busy}
                    onClick={() => void act(project.id, tool, 'stop')}
                  >
                    <PowerOff size={13} /> 停止
                  </button>
                ) : null}
              </div>
            </div>
            {tool.description ? <div>{tool.description}</div> : null}
            <div className="muted mono" style={{ fontSize: 12 }}>
              {tool.dir} · {tool.command.join(' ')}
            </div>
            {tool.state === 'stopped' && tool.lastExitCode !== undefined && tool.logTail.length > 0 ? (
              <details>
                <summary className="muted" style={{ fontSize: 12.5 }}>
                  上次執行已結束（結束碼 {String(tool.lastExitCode)}），查看輸出
                </summary>
                <pre className="mono" style={{ fontSize: 12, whiteSpace: 'pre-wrap' }}>
                  {tool.logTail.join('\n')}
                </pre>
              </details>
            ) : null}
          </div>
        );
      })}

      {snapshot.problems.map(p => (
        <div key={p.dir} className="panel" style={{ color: 'var(--warn)' }}>
          {p.dir}/{PROJECT_TOOL_MANIFEST}：{p.message}
        </div>
      ))}

      {snapshot.tools.length === 0 ? (
        <div className="panel stack" style={{ gap: 8 }}>
          <div>
            這個專案還沒有宣告工具。在專案根目錄新增 <code>tools/&lt;工具名&gt;/{PROJECT_TOOL_MANIFEST}</code>：
          </div>
          <pre className="mono" style={{ fontSize: 12 }}>
            {MANIFEST_EXAMPLE}
          </pre>
          <div className="muted" style={{ fontSize: 12.5 }}>
            <code>command</code> 在專案根目錄執行；工具要監聽 <code>port</code> 並開放區網，其他裝置才打得開。
          </div>
        </div>
      ) : null}
    </div>
  );
}
