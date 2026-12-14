/**
 * @file Dependency panel at the top of the node info tab: what this node waits for (its own and its ancestors'
 * prerequisites), what waits for it, and whether a not-yet-started node is ready to dispatch.
 */
import { Link2 } from 'lucide-react';
import type { KumaNode } from '../../../shared/domain/node.ts';
import { nodeStatusNames } from '../../../shared/domain/node.ts';
import {
  type DispatchReadiness,
  type NodeDependencyOverview,
  dispatchReadinessNames,
} from '../../../shared/node-readiness.ts';
import { navigate } from '../../router.ts';
import { NodeStatusMark } from '../../shared-ui/NodeStatusMark.tsx';

export function DependencySection({
  projectId,
  node,
  overview,
  readinessById,
}: {
  projectId: string;
  node: KumaNode;
  overview: NodeDependencyOverview;
  readinessById: Map<string, DispatchReadiness>;
}) {
  const { dependencies, blocking, inherited, dependents, readiness } = overview;
  const inheritedCount = new Set(inherited.flatMap(i => i.blocking.map(d => d.id))).size;
  const empty = dependencies.length === 0 && inherited.length === 0 && dependents.length === 0;

  const verdict =
    readiness === 'ready'
      ? dependencies.length > 0
        ? '前置依賴都已完成'
        : '沒有前置依賴'
      : readiness === 'waiting'
        ? [
            blocking.length > 0 ? `${blocking.length} 個前置未完成` : '',
            inheritedCount > 0 ? `上層還有 ${inheritedCount} 個前置未完成` : '',
          ]
            .filter(Boolean)
            .join('，')
        : '';

  const renderRow = (item: KumaNode) => (
    <button
      key={item.id}
      type="button"
      className="card card-hover dep-row"
      onClick={() => navigate({ kind: 'node', projectId, nodeId: item.id })}
    >
      <span className="dep-row-main">
        <NodeStatusMark status={item.status} readiness={readinessById.get(item.id)} />
        <span className="dep-row-title">{item.title}</span>
        <span className="node-code">{item.shortCode}</span>
      </span>
      <span className="row" style={{ gap: 6, flexWrap: 'nowrap', flexShrink: 0 }}>
        {item.lifecycle === 'archived' ? <span className="badge">已封存</span> : null}
        <span className={`badge ${item.status}`}>{nodeStatusNames[item.status]}</span>
      </span>
    </button>
  );

  return (
    <div className="panel stack">
      <div className="panel-header" style={{ marginBottom: 0 }}>
        <h3 className="panel-title">
          <Link2 size={15} />
          <span>依賴關係</span>
          {readiness ? <span className={`badge ${readiness}`}>{dispatchReadinessNames[readiness]}</span> : null}
          {verdict ? (
            <span className="muted" style={{ fontSize: 12.5, fontWeight: 400 }}>
              {verdict}
            </span>
          ) : null}
        </h3>
      </div>

      {empty ? (
        <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
          沒有前置依賴，也沒有其他節點在等它。用{' '}
          <code className="mono">kn node update {node.shortCode} --dep &lt;節點短碼&gt;</code> 設定前置依賴。
        </p>
      ) : (
        <>
          {dependencies.length > 0 ? (
            <div className="stack" style={{ gap: 5 }}>
              <span className="dep-group-label">
                前置依賴（要先完成）· 已完成 {dependencies.length - blocking.length}/{dependencies.length}
              </span>
              {dependencies.map(renderRow)}
            </div>
          ) : null}
          {inherited.map(({ ancestor, blocking: list }) => (
            <div key={ancestor.id} className="stack" style={{ gap: 5 }}>
              <span className="dep-group-label">
                上層「{ancestor.title}」{ancestor.shortCode} 還在等的前置
              </span>
              {list.map(renderRow)}
            </div>
          ))}
          {dependents.length > 0 ? (
            <div className="stack" style={{ gap: 5 }}>
              <span className="dep-group-label">後續節點（在等本節點完成）</span>
              {dependents.map(renderRow)}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
