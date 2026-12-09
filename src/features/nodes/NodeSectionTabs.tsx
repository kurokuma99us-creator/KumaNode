/**
 * @file Top tab bar of the unified node page: switches between info, plan, review, delivery, progress and children
 * instead of stacking every section on one long scroll. Badges show counts, pending proposals and open blockers.
 */
import { ClipboardList, Eye, FileText, History, Network, PackageCheck } from 'lucide-react';
import type { KumaNode } from '../../../shared/domain/node.ts';
import type { NodeProgress, NodeProposal } from '../../../shared/domain/writeback.ts';

export type NodeSectionTab = 'info' | 'plan' | 'review' | 'delivery' | 'progress' | 'children';

const nodeSectionTabs = [
  ['info', '訊息', FileText],
  ['plan', '計畫', ClipboardList],
  ['review', '審閱', Eye],
  ['delivery', '交付', PackageCheck],
  ['progress', '進展', History],
  ['children', '子節點與會話', Network],
] as const;

/** First proposal tab holding a pending latest version, so a node opened from the inbox lands on what needs a decision. */
export function initialNodeSectionTab(proposals: NodeProposal[]): NodeSectionTab {
  const order = ['plan', 'review', 'delivery'] as const;
  return order.find(k => proposals.some(p => p.kind === k && isPending(p))) ?? 'info';
}

function isPending(p: NodeProposal): boolean {
  return p.versions[p.versions.length - 1]?.state === 'pending';
}

export function NodeSectionTabs({
  active,
  onChange,
  node,
  proposals,
  progress,
  childCount,
}: {
  active: NodeSectionTab;
  onChange: (tab: NodeSectionTab) => void;
  node: KumaNode;
  proposals: NodeProposal[];
  progress: NodeProgress[];
  childCount: number;
}) {
  return (
    <div className="tabs node-section-tabs" role="tablist" aria-label="節點內容">
      {nodeSectionTabs.map(([k, label, Icon]) => {
        const isProposalTab = k === 'plan' || k === 'review' || k === 'delivery';
        const count =
          k === 'info'
            ? node.images.length + node.attachments.length
            : k === 'progress'
              ? progress.length
              : k === 'children'
                ? childCount
                : proposals.filter(p => p.kind === k).length;
        const pendingCount = isProposalTab ? proposals.filter(p => p.kind === k && isPending(p)).length : 0;
        const openBlockers =
          k === 'progress' ? progress.filter(g => g.kind === 'blocker' && !g.resolvedAt && !g.supersededAt).length : 0;
        return (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={active === k}
            className={`tab-btn ${active === k ? 'active' : ''}`}
            onClick={() => onChange(k)}
          >
            <Icon size={14} />
            <span>{label}</span>
            {count > 0 ? <span className="badge">{count}</span> : null}
            {pendingCount > 0 ? <span className="badge pending">{pendingCount} 待審</span> : null}
            {openBlockers > 0 ? <span className="badge blocked">{openBlockers} 阻塞</span> : null}
          </button>
        );
      })}
    </div>
  );
}
