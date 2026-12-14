/**
 * @file Small status mark shown before a node title. A `todo` node splits into two marks: a hollow ring when its
 * prerequisites are all done (ready to dispatch) and a lock when some are still open (better not dispatched yet).
 */
import { Lock } from 'lucide-react';
import type { NodeStatus } from '../../shared/domain/node.ts';
import { nodeStatusNames } from '../../shared/domain/node.ts';
import type { DispatchReadiness } from '../../shared/node-readiness.ts';

export function NodeStatusMark({
  status,
  readiness,
  hint,
}: {
  status: NodeStatus;
  readiness?: DispatchReadiness | null;
  /** Tooltip; defaults to the status name. */
  hint?: string;
}) {
  const title = hint || nodeStatusNames[status];
  if (status === 'todo' && readiness === 'waiting') {
    return (
      <span className="status-mark waiting" role="img" title={title} aria-label={title}>
        <Lock size={10} strokeWidth={2.6} />
      </span>
    );
  }
  const variant = status === 'todo' && readiness === 'ready' ? 'ready' : status;
  return <span className={`status-dot ${variant}`} role="img" title={title} aria-label={title} />;
}
