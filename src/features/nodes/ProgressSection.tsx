/**
 * @file Concise key progress timeline (`progress`/`blocker`/`decision`/`handoff`) with blocker resolution action.
 */
import { CheckCircle2, Plus } from 'lucide-react';
import { useState } from 'react';
import type { KumaNode } from '../../../shared/domain/node.ts';
import type { NodeProgress, ProgressKind } from '../../../shared/domain/writeback.ts';
import { progressKindNames, progressKinds } from '../../../shared/domain/writeback.ts';
import { errorMessage } from '../../../shared/error-message.ts';
import { apiJson } from '../../platform/api-client.ts';
import { CopyButton } from '../../shared-ui/CopyButton.tsx';
import { useWorkspace } from '../../state/workspace-context.tsx';

export function ProgressSection({ node, logs }: { node: KumaNode; logs: NodeProgress[] }) {
  const { notify } = useWorkspace();
  const [kind, setKind] = useState<ProgressKind>('progress');
  const [text, setText] = useState('');

  const addLog = async () => {
    if (!text.trim()) return;
    try {
      await apiJson('POST', `/api/projects/${node.projectId}/nodes/${node.id}/progress`, {
        kind,
        text: text.trim(),
        byAgent: false,
      });
      setText('');
      notify('已新增進展紀錄', 'success');
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  const supersede = async (id: string) => {
    const reason = window.prompt('作廢原因（例如：舊平台指示，已不適用）');
    if (!reason?.trim()) return;
    try {
      await apiJson('POST', `/api/progress/${id}/supersede`, { reason: reason.trim() });
      notify('已標為作廢', 'success');
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  const resolveBlocker = async (id: string) => {
    try {
      await apiJson('POST', `/api/progress/${id}/resolve`, {});
      notify('已解除阻塞', 'success');
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  return (
    <div className="panel stack">
      <div className="panel-header" style={{ marginBottom: 4 }}>
        <h3 className="panel-title">
          <span>關鍵進展紀錄</span>
          <span className="badge">{logs.length}</span>
        </h3>
      </div>

      <div className="row">
        <select
          className="select"
          style={{ width: 110 }}
          value={kind}
          onChange={e => setKind(e.target.value as ProgressKind)}
        >
          {progressKinds.map(k => (
            <option key={k} value={k}>
              {progressKindNames[k]}
            </option>
          ))}
        </select>
        <input
          className="input"
          style={{ flex: 1, minWidth: 200 }}
          placeholder="記一筆關鍵進展、目前狀態、決定、交接或阻塞..."
          value={text}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') void addLog();
          }}
        />
        <button type="button" className="btn btn-primary" disabled={!text.trim()} onClick={addLog}>
          <Plus size={14} /> 記錄
        </button>
      </div>

      {logs.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          尚無進展紀錄。
        </p>
      ) : (
        <div className="stack" style={{ gap: 8 }}>
          {[...logs].reverse().map(item => (
            <div
              key={item.id}
              className={`card stack ${item.supersededAt ? 'progress-superseded' : ''}`}
              style={{
                gap: 6,
                borderColor:
                  item.kind === 'blocker' && !item.resolvedAt && !item.supersededAt
                    ? 'rgba(239, 120, 136, 0.45)'
                    : undefined,
              }}
            >
              <div className="row-between">
                <div className="row">
                  <span className={`badge ${item.kind === 'blocker' && !item.resolvedAt ? 'blocked' : ''}`}>
                    {progressKindNames[item.kind]}
                    {item.kind === 'blocker' && item.resolvedAt ? '（已解除）' : ''}
                  </span>
                  {item.supersededAt ? (
                    <span className="badge withdrawn" title={item.supersedeReason}>
                      已作廢{item.supersedeReason ? `：${item.supersedeReason}` : ''}
                    </span>
                  ) : null}
                  {item.author ? <span className="muted">{item.author}</span> : null}
                  {item.commit ? <span className="badge mono">{item.commit.slice(0, 7)}</span> : null}
                  <span className="muted" style={{ fontSize: 12 }}>
                    {new Date(item.createdAt).toLocaleString()}
                  </span>
                </div>
                <div className="row">
                  <CopyButton text={item.text} />
                  {item.kind === 'blocker' && !item.resolvedAt && !item.supersededAt ? (
                    <button type="button" className="btn btn-sm btn-success" onClick={() => resolveBlocker(item.id)}>
                      <CheckCircle2 size={13} /> 解除阻塞
                    </button>
                  ) : null}
                  {!item.supersededAt ? (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      title="標為作廢：Agent 開工時不再看到這筆"
                      onClick={() => supersede(item.id)}
                    >
                      作廢
                    </button>
                  ) : null}
                </div>
              </div>
              <div className="progress-text" style={{ whiteSpace: 'pre-wrap' }}>
                {item.text}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
