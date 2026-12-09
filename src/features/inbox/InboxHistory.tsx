/**
 * @file Inbox history: decided proposal versions (approved/changes/rejected/withdrawn) and resolved blockers,
 * newest first, shown below the pending list and following the same kind filter.
 */
import { AlertOctagon, ChevronDown, ChevronUp, Clock, ExternalLink, History, User } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { NodeProposal, ProposalKind, ProposalVersion } from '../../../shared/domain/writeback.ts';
import { proposalKindNames, proposalStateNames } from '../../../shared/domain/writeback.ts';
import { normalizeProposalDisplay } from '../../../shared/proposal-format.ts';
import { navigate } from '../../router.ts';
import { MarkdownView } from '../../shared-ui/MarkdownView.tsx';
import { useWorkspace } from '../../state/workspace-context.tsx';

const PAGE_SIZE = 20;

type NodeRef = { projectId: string; projectTitle: string; nodeId: string; nodeShortCode: string; nodeTitle: string };

type HistoryEntry =
  | (NodeRef & {
      type: 'proposal';
      key: string;
      at: string;
      proposal: NodeProposal;
      version: ProposalVersion;
    })
  | (NodeRef & { type: 'blocker'; key: string; at: string; text: string; resolvedBy?: string });

export function InboxHistory({ filter }: { filter: 'all' | ProposalKind | 'blocker' }) {
  const { workspace } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const entries = useMemo<HistoryEntry[]>(() => {
    if (!workspace) return [];
    const activeProjects = new Set(workspace.projects.filter(p => p.lifecycle === 'active').map(p => p.id));
    const nodeMap = new Map(workspace.nodes.filter(n => activeProjects.has(n.projectId)).map(n => [n.id, n]));
    const projTitle = new Map<string, string>();
    for (const n of nodeMap.values()) if (n.parentId === null) projTitle.set(n.projectId, n.title);
    const refOf = (nodeId: string): NodeRef | null => {
      const node = nodeMap.get(nodeId);
      if (!node) return null;
      return {
        projectId: node.projectId,
        projectTitle: projTitle.get(node.projectId) ?? '',
        nodeId: node.id,
        nodeShortCode: node.shortCode,
        nodeTitle: node.title,
      };
    };

    const list: HistoryEntry[] = [];
    for (const p of workspace.proposals) {
      const ref = refOf(p.nodeId);
      if (!ref) continue;
      for (const v of p.versions) {
        if (v.state === 'pending') continue;
        list.push({
          ...ref,
          type: 'proposal',
          key: `${p.id}:v${v.version}`,
          at: v.decidedAt ?? v.createdAt,
          proposal: p,
          version: v,
        });
      }
    }
    for (const g of workspace.progressLogs) {
      if (g.kind !== 'blocker' || !g.resolvedAt) continue;
      const ref = refOf(g.nodeId);
      if (!ref) continue;
      list.push({ ...ref, type: 'blocker', key: g.id, at: g.resolvedAt, text: g.text, resolvedBy: g.resolvedBy });
    }
    return list.sort((a, b) => b.at.localeCompare(a.at));
  }, [workspace]);

  const filtered = entries.filter(e => {
    if (filter === 'all') return true;
    if (filter === 'blocker') return e.type === 'blocker';
    return e.type === 'proposal' && e.proposal.kind === filter;
  });
  const shown = filtered.slice(0, limit);

  return (
    <div className="panel stack inbox-history">
      <button type="button" className="inbox-history-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="panel-title">
          <History size={15} />
          <span>歷史紀錄</span>
          <span className="badge">{filtered.length}</span>
        </span>
        <span className="muted row" style={{ gap: 4, fontSize: 12.5 }}>
          {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          {open ? '收合' : '查看已處理的提案與阻塞'}
        </span>
      </button>

      {open ? (
        filtered.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            尚無已處理的紀錄。
          </p>
        ) : (
          <div className="stack" style={{ gap: 8 }}>
            {shown.map(entry => {
              const goToNode = () => navigate({ kind: 'node', projectId: entry.projectId, nodeId: entry.nodeId });
              const header = (
                <>
                  <span className="mono muted">{entry.projectTitle}</span>
                  <span className="muted">{entry.nodeTitle}</span>
                  <span className="node-code">{entry.nodeShortCode}</span>
                </>
              );
              if (entry.type === 'blocker') {
                return (
                  <div key={entry.key} className="card stack" style={{ gap: 6 }}>
                    <div className="row-between">
                      <span className="row">
                        <span className="badge done">
                          <AlertOctagon size={12} /> 阻塞已解除
                        </span>
                        {header}
                      </span>
                      <HistoryMeta at={entry.at} by={entry.resolvedBy} onOpen={goToNode} />
                    </div>
                    <div style={{ color: 'var(--text-secondary)' }}>{entry.text}</div>
                  </div>
                );
              }
              const { proposal, version } = entry;
              const display = normalizeProposalDisplay(version, proposal.title);
              const isOpen = Boolean(expanded[entry.key]);
              return (
                <div key={entry.key} className="card stack" style={{ gap: 6 }}>
                  <div className="row-between">
                    <span className="row">
                      <span className={`badge ${version.state}`}>{proposalStateNames[version.state]}</span>
                      <span className="badge">
                        {proposalKindNames[proposal.kind]} v{version.version}
                      </span>
                      <strong>{proposal.title}</strong>
                      {header}
                    </span>
                    <HistoryMeta at={entry.at} by={version.decidedBy} onOpen={goToNode} />
                  </div>
                  <div style={{ color: 'var(--text-secondary)', lineHeight: 1.55 }}>{display.singleLineSummary}</div>
                  {version.decision.trim() ? (
                    <div className="proposal-subblock">
                      <span className="proposal-subblock-title">審批說明</span>
                      <div style={{ whiteSpace: 'pre-wrap' }}>{version.decision}</div>
                    </div>
                  ) : null}
                  {display.bodyMarkdown ? (
                    <div>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => setExpanded(prev => ({ ...prev, [entry.key]: !isOpen }))}
                      >
                        {isOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                        <span>{isOpen ? '收合內容' : '展開完整內容'}</span>
                      </button>
                      {isOpen ? (
                        <div className="inbox-proposal-preview" style={{ marginTop: 8 }}>
                          <MarkdownView content={display.bodyMarkdown} />
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
            {filtered.length > limit ? (
              <button type="button" className="btn btn-sm" onClick={() => setLimit(limit + PAGE_SIZE)}>
                顯示更多（還有 {filtered.length - limit} 筆）
              </button>
            ) : null}
          </div>
        )
      ) : null}
    </div>
  );
}

function HistoryMeta({ at, by, onOpen }: { at: string; by?: string; onOpen: () => void }) {
  return (
    <span className="row" style={{ gap: 8 }}>
      {by ? (
        <span className="proposal-meta-item muted">
          <User size={12} /> {by}
        </span>
      ) : null}
      <span className="proposal-meta-item muted">
        <Clock size={12} /> {new Date(at).toLocaleString()}
      </span>
      <button type="button" className="btn btn-sm" onClick={onOpen}>
        <ExternalLink size={13} />
        <span>前往節點</span>
      </button>
    </span>
  );
}
