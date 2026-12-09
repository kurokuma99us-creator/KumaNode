/**
 * @file 5-column status board displaying all active nodes across arbitrary tree depths of a project.
 */
import type { KumaNode, NodeStatus } from '../../../shared/domain/node.ts';
import { nodeStatuses, nodeStatusNames } from '../../../shared/domain/node.ts';
import { errorMessage } from '../../../shared/error-message.ts';
import { apiJson } from '../../platform/api-client.ts';
import { navigate } from '../../router.ts';
import { useWorkspace } from '../../state/workspace-context.tsx';

export function ProjectBoardView({ projectId, nodes }: { projectId: string; nodes: KumaNode[] }) {
  const { notify } = useWorkspace();
  const activeNodes = nodes.filter(n => n.lifecycle === 'active');
  const byId = new Map(activeNodes.map(n => [n.id, n]));

  const quickStatus = async (node: KumaNode, nextStatus: NodeStatus) => {
    try {
      await apiJson('PATCH', `/api/projects/${projectId}/nodes/${node.id}`, {
        revision: node.revision,
        status: nextStatus,
      });
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  return (
    <div className="board-columns">
      {nodeStatuses.map(status => {
        const colNodes = activeNodes.filter(n => n.status === status);
        return (
          <div key={status} className="board-col">
            <div className="row-between" style={{ padding: '2px 4px' }}>
              <span className="row" style={{ gap: 6 }}>
                <span className={`status-dot ${status}`} />
                <strong>{nodeStatusNames[status]}</strong>
              </span>
              <span className="badge">{colNodes.length}</span>
            </div>
            {colNodes.map(node => {
              const parent = node.parentId ? byId.get(node.parentId) : undefined;
              return (
                <div
                  key={node.id}
                  className="card card-hover stack"
                  style={{ gap: 6, cursor: 'pointer' }}
                  onClick={() => navigate({ kind: 'node', projectId, nodeId: node.id })}
                >
                  <div className="row-between" style={{ alignItems: 'baseline' }}>
                    <div style={{ fontWeight: 500 }}>{node.title}</div>
                    <span className="node-code">{node.shortCode}</span>
                  </div>
                  {parent ? (
                    <span className="muted" style={{ fontSize: 11.5 }}>
                      ↳ {parent.title}
                    </span>
                  ) : null}
                  <select
                    className="select"
                    style={{ padding: '3px 6px', fontSize: 12 }}
                    value={node.status}
                    onClick={e => e.stopPropagation()}
                    onChange={e => quickStatus(node, e.target.value as NodeStatus)}
                  >
                    {nodeStatuses.map(st => (
                      <option key={st} value={st}>
                        {nodeStatusNames[st]}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
