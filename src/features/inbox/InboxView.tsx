/**
 * @file Cross-project Inbox view aggregating all pending proposals (plan/review/delivery) and unresolved blockers,
 * with inline Markdown expansion so human reviewers can inspect full plans before deciding.
 */
import {
  AlertOctagon,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Gamepad2,
  Inbox,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { InboxItem, NodeProposal, ProposalKind, ProposalVersion } from '../../../shared/domain/writeback.ts';
import { proposalKindNames } from '../../../shared/domain/writeback.ts';
import { errorMessage } from '../../../shared/error-message.ts';
import { validateSelections } from '../../../shared/proposal-choices.ts';
import { extractMarkdownSections, normalizeProposalDisplay } from '../../../shared/proposal-format.ts';
import { apiJson } from '../../platform/api-client.ts';
import { navigate } from '../../router.ts';
import { CopyButton } from '../../shared-ui/CopyButton.tsx';
import { MarkdownView } from '../../shared-ui/MarkdownView.tsx';
import { type MediaItem, mediaKind, useMediaViewer } from '../../shared-ui/MediaViewer.tsx';
import { type ChoicePicks, choiceOptionIds, ProposalChoices } from '../../shared-ui/ProposalChoices.tsx';
import { useWorkspace } from '../../state/workspace-context.tsx';
import { InboxHistory } from './InboxHistory.tsx';

const isGridKind = (att: { mime: string; name: string }) => {
  const kind = mediaKind(att);
  return kind === 'image' || kind === 'video';
};

const assetUrl = (storagePath: string, name: string) =>
  `/api/assets/file?path=${encodeURIComponent(storagePath)}&name=${encodeURIComponent(name)}`;

type RichInboxProposalItem = Extract<InboxItem, { type: 'proposal' }> & {
  proposal: NodeProposal;
  latestVersion: ProposalVersion;
  demoPort: number;
};

type RichInboxItem = RichInboxProposalItem | Extract<InboxItem, { type: 'blocker' }>;

export function InboxView() {
  const { workspace, notify } = useWorkspace();
  const [filter, setFilter] = useState<'all' | ProposalKind | 'blocker'>('all');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});
  const [recentFeedback, setRecentFeedback] = useState<Record<string, string>>({});
  const { open: openViewer, viewer } = useMediaViewer();
  /** Picks keyed by `<proposalId>:v<version>` so a resubmitted version starts clean. */
  const [picksByVersion, setPicksByVersion] = useState<Record<string, ChoicePicks>>({});

  const items = useMemo<RichInboxItem[]>(() => {
    if (!workspace) return [];
    const activeProjMap = new Map(workspace.projects.filter(p => p.lifecycle === 'active').map(p => [p.id, p]));
    const nodeMap = new Map(workspace.nodes.filter(n => activeProjMap.has(n.projectId)).map(n => [n.id, n]));
    const projTitle = new Map<string, string>();
    for (const n of nodeMap.values()) {
      if (n.parentId === null) projTitle.set(n.projectId, n.title);
    }

    const list: RichInboxItem[] = [];
    for (const p of workspace.proposals) {
      const node = nodeMap.get(p.nodeId);
      if (node?.lifecycle !== 'active') continue;
      const latest = p.versions[p.versions.length - 1];
      if (latest?.state !== 'pending') continue;
      const display = normalizeProposalDisplay(latest, p.title);
      list.push({
        type: 'proposal',
        id: p.id,
        projectId: p.projectId,
        projectTitle: projTitle.get(p.projectId) ?? '',
        nodeId: node.id,
        nodeShortCode: node.shortCode,
        nodeTitle: node.title,
        proposalKind: p.kind,
        title: p.title,
        version: latest.version,
        summary: display.singleLineSummary,
        author: latest.author,
        createdAt: latest.createdAt,
        proposal: p,
        latestVersion: latest,
        demoPort: activeProjMap.get(p.projectId)?.demoPort ?? 4900,
      });
    }
    for (const g of workspace.progressLogs) {
      if (g.kind !== 'blocker' || g.resolvedAt) continue;
      const node = nodeMap.get(g.nodeId);
      if (node?.lifecycle !== 'active') continue;
      list.push({
        type: 'blocker',
        id: g.id,
        projectId: g.projectId,
        projectTitle: projTitle.get(g.projectId) ?? '',
        nodeId: node.id,
        nodeShortCode: node.shortCode,
        nodeTitle: node.title,
        text: g.text,
        author: g.author,
        createdAt: g.createdAt,
      });
    }
    return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [workspace]);

  const filtered = items.filter(item => {
    if (filter === 'all') return true;
    if (filter === 'blocker') return item.type === 'blocker';
    return item.type === 'proposal' && item.proposalKind === filter;
  });

  const decide = async (proposalId: string, state: 'approved' | 'changes' | 'rejected', version: ProposalVersion) => {
    try {
      const res = await apiJson<{ feedback: string }>('POST', `/api/proposals/${proposalId}/decide`, {
        version: version.version,
        state,
        decision: decisionNotes[proposalId] ?? '',
        ...(version.choices?.length ? { selections: picksByVersion[`${proposalId}:v${version.version}`] ?? {} } : {}),
      });
      setRecentFeedback(prev => ({ ...prev, [proposalId]: res.feedback }));
      notify('已送出審批決議', 'success');
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  const resolveBlocker = async (progressId: string) => {
    try {
      await apiJson('POST', `/api/progress/${progressId}/resolve`, {});
      notify('已解除阻塞', 'success');
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  return (
    <div className="page-inner">
      <div className="row-between">
        <div>
          <h2 style={{ margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Inbox size={20} />
            <span>待處理互動中心</span>
          </h2>
          <p className="muted" style={{ margin: 0 }}>
            跨專案彙總所有待審批的計畫、審閱、交付與未解除阻塞；決議僅能由本瀏覽器提交。
          </p>
        </div>
        <div className="row">
          {(
            [
              ['all', '全部'],
              ['plan', '計畫'],
              ['review', '審閱'],
              ['delivery', '交付'],
              ['blocker', '阻塞'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`tab-btn ${filter === key ? 'active' : ''}`}
              onClick={() => setFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {Object.keys(recentFeedback).length > 0 ? (
        <div className="panel stack">
          <div className="row-between">
            <strong>剛完成的審批回饋（若 Agent 的 --wait 已結束，可一鍵複製貼回）</strong>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRecentFeedback({})}>
              清除
            </button>
          </div>
          {Object.entries(recentFeedback).map(([id, text]) => (
            <div key={id} className="row-between card">
              <span className="mono muted" style={{ fontSize: 12 }}>
                {text.split('\n')[0]}
              </span>
              <CopyButton text={text} label="複製審批回饋" variant="primary" />
            </div>
          ))}
        </div>
      ) : null}

      {filtered.length === 0 ? (
        <div className="panel" style={{ textAlign: 'center', padding: 36 }}>
          <CheckCircle2 size={28} style={{ color: 'var(--success)', marginBottom: 8 }} />
          <div>目前沒有待處理項目，所有提案與阻塞都已清空。</div>
        </div>
      ) : (
        <div className="stack">
          {filtered.map(item => {
            if (item.type === 'proposal') {
              const ver = item.latestVersion;
              const display = normalizeProposalDisplay(ver, item.title);
              const sections = extractMarkdownSections(display.bodyMarkdown);
              const optionIds = choiceOptionIds(ver);
              const looseAttachments = ver.attachments.filter(att => !att.candidate || !optionIds.has(att.candidate));
              const gridAttachments = looseAttachments.filter(isGridKind);
              const otherAttachments = looseAttachments.filter(att => !isGridKind(att));
              const pickKey = `${item.id}:v${ver.version}`;
              const picks = picksByVersion[pickKey] ?? {};
              const pickError = validateSelections(ver.choices, picks, true);
              const viewerItems: MediaItem[] = [...gridAttachments, ...otherAttachments].map(att => ({
                url: assetUrl(att.storagePath, att.name),
                name: att.name,
                mime: att.mime,
                size: att.size,
              }));
              const isExpanded = Boolean(expandedIds[item.id]);
              const hasFullContent = Boolean(
                display.bodyMarkdown || ver.evidence.trim() || ver.verification?.trim() || ver.attachments.length > 0,
              );

              return (
                <div key={item.id} className="panel stack" style={{ borderLeft: '3px solid var(--warn)' }}>
                  <div className="row-between">
                    <div className="row">
                      <span className="badge pending">
                        {proposalKindNames[item.proposalKind]} v{item.version}
                      </span>
                      <span className="mono muted">{item.projectTitle}</span>
                      <strong style={{ fontSize: 15.5 }}>{item.title}</strong>
                      {ver.candidate ? <span className="badge pending">候選 {ver.candidate}</span> : null}
                      {ver.choices?.length ? (
                        <span className="badge pending">待點選 {ver.choices.length} 題</span>
                      ) : null}
                      <span className="muted">{item.nodeTitle}</span>
                      <span className="node-code">{item.nodeShortCode}</span>
                    </div>
                    <div className="row">
                      {hasFullContent ? (
                        <button
                          type="button"
                          className={`btn btn-sm ${isExpanded ? 'btn-primary' : ''}`}
                          onClick={() => setExpandedIds(prev => ({ ...prev, [item.id]: !isExpanded }))}
                        >
                          {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                          <span>{isExpanded ? '收合內容' : '展開完整內容'}</span>
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => navigate({ kind: 'node', projectId: item.projectId, nodeId: item.nodeId })}
                      >
                        <ExternalLink size={13} />
                        <span>檢視完整節點</span>
                      </button>
                    </div>
                  </div>

                  <div className="proposal-meta">
                    {item.author ? (
                      <span className="proposal-meta-item">
                        <Bot size={12} /> {item.author}
                      </span>
                    ) : null}
                    <span className="proposal-meta-item">
                      <Clock size={12} /> {new Date(item.createdAt).toLocaleString()}
                    </span>
                    {ver.commit ? (
                      <span className="badge mono" style={{ padding: '1px 6px', fontSize: 11 }}>
                        {ver.commit.slice(0, 7)}
                        {ver.dirty ? ' dirty' : ''}
                      </span>
                    ) : null}
                    {sections.length > 0 ? <span className="badge">{sections.length} 章節</span> : null}
                    {ver.demoPublishId ? <span className="badge mono">Demo {ver.demoPublishId}</span> : null}
                  </div>

                  <div style={{ color: 'var(--text-secondary)', lineHeight: 1.55 }}>{item.summary}</div>

                  {/* Demo first: it is the primary evidence, so it stays visible while the card is collapsed. */}
                  {ver.demoPublishId ? (
                    <div
                      className="row-between"
                      style={{ background: 'var(--teal-soft)', padding: '8px 10px', borderRadius: 6 }}
                    >
                      <span className="row">
                        <Gamepad2 size={15} style={{ color: 'var(--teal)' }} />
                        <span className="mono">Demo: {ver.demoPublishId}</span>
                      </span>
                      <div className="row">
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() =>
                            navigate({ kind: 'node', projectId: item.projectId, nodeId: item.nodeId, tab: 'demo' })
                          }
                        >
                          在專案 Demo 頁試玩
                        </button>
                        <a
                          className="btn btn-sm"
                          href={`http://${window.location.hostname}:${item.demoPort}/${ver.demoPublishId}/`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          新分頁直開
                        </a>
                      </div>
                    </div>
                  ) : null}

                  {gridAttachments.length > 0 ? (
                    <div className="media-grid">
                      {gridAttachments.map((att, i) => {
                        const url = assetUrl(att.storagePath, att.name);
                        const isVideo = mediaKind(att) === 'video';
                        return (
                          <div key={att.id} className="card stack" style={{ gap: 6, background: 'var(--well)' }}>
                            <button
                              type="button"
                              className={isVideo ? 'media-thumb-button media-thumb-video' : 'media-thumb-button'}
                              onClick={() => openViewer(viewerItems, i)}
                              title="在頁面內查看（←/→ 翻頁）"
                            >
                              {isVideo ? (
                                <video className="media-thumb" src={url} preload="metadata" muted />
                              ) : (
                                <img className="media-thumb" src={url} alt={att.name} />
                              )}
                            </button>
                            <span
                              className="muted"
                              style={{
                                fontSize: 12,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {att.name}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}

                  {!isExpanded && sections.length > 0 ? (
                    <div className="row" style={{ gap: 5 }}>
                      {sections.slice(0, 6).map(sec => (
                        <span
                          key={sec.id}
                          className={`badge ${sec.isDecision ? 'pending' : ''}`}
                          style={{ fontWeight: 500 }}
                        >
                          {sec.text}
                        </span>
                      ))}
                      {sections.length > 6 ? <span className="muted">+{sections.length - 6}</span> : null}
                    </div>
                  ) : null}

                  {isExpanded ? (
                    <div className="inbox-proposal-preview stack" style={{ gap: 14 }}>
                      {display.bodyMarkdown ? <MarkdownView content={display.bodyMarkdown} /> : null}
                      {ver.evidence.trim() ? (
                        <div className="proposal-subblock">
                          <span className="proposal-subblock-title">驗證與證據</span>
                          <MarkdownView content={ver.evidence} />
                        </div>
                      ) : null}
                      {ver.verification?.trim() ? (
                        <div className="proposal-subblock">
                          <span className="proposal-subblock-title">交付驗證說明</span>
                          <MarkdownView content={ver.verification} />
                        </div>
                      ) : null}
                      {otherAttachments.map((att, i) => (
                        <button
                          key={att.id}
                          type="button"
                          className="link-button"
                          onClick={() => openViewer(viewerItems, gridAttachments.length + i)}
                        >
                          {att.name} ({Math.max(1, Math.round(att.size / 1024))} KB)
                        </button>
                      ))}
                    </div>
                  ) : null}

                  {ver.choices?.length ? (
                    <ProposalChoices
                      version={ver}
                      picks={picks}
                      onChange={next => setPicksByVersion(prev => ({ ...prev, [pickKey]: next }))}
                      openViewer={openViewer}
                    />
                  ) : null}

                  {/* Sticks to the screen bottom while the card's content scrolls past. */}
                  <div className="proposal-decision-bar">
                    <textarea
                      className="textarea feedback-textarea"
                      rows={3}
                      placeholder="選填審批說明或修改建議（支援多行）..."
                      value={decisionNotes[item.id] ?? ''}
                      onChange={e => setDecisionNotes(prev => ({ ...prev, [item.id]: e.target.value }))}
                    />
                    <div className="proposal-decision-actions">
                      {pickError ? (
                        <span className="muted" style={{ fontSize: 12 }}>
                          {pickError}
                        </span>
                      ) : null}
                      <button
                        type="button"
                        className="btn btn-success"
                        onClick={() => decide(item.id, 'approved', ver)}
                        disabled={Boolean(pickError)}
                        title={pickError ?? undefined}
                      >
                        {item.proposalKind === 'delivery' ? '驗收通過' : '通過'}
                      </button>
                      <button type="button" className="btn btn-warn" onClick={() => decide(item.id, 'changes', ver)}>
                        需修改
                      </button>
                      <button type="button" className="btn btn-danger" onClick={() => decide(item.id, 'rejected', ver)}>
                        退回
                      </button>
                    </div>
                  </div>
                </div>
              );
            }

            return (
              <div key={item.id} className="panel stack" style={{ borderColor: 'rgba(239, 120, 136, 0.4)' }}>
                <div className="row-between">
                  <div className="row">
                    <span className="badge blocked">
                      <AlertOctagon size={12} /> 阻塞
                    </span>
                    <span className="mono muted">{item.projectTitle}</span>
                    <strong>{item.nodeTitle}</strong>
                    <span className="node-code">{item.nodeShortCode}</span>
                  </div>
                  <div className="row">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => navigate({ kind: 'node', projectId: item.projectId, nodeId: item.nodeId })}
                    >
                      前往節點
                    </button>
                    <button type="button" className="btn btn-sm btn-success" onClick={() => resolveBlocker(item.id)}>
                      解除阻塞
                    </button>
                  </div>
                </div>
                <div>{item.text}</div>
              </div>
            );
          })}
        </div>
      )}
      <InboxHistory filter={filter} />
      {viewer}
    </div>
  );
}
