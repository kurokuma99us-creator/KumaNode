/**
 * @file Structured proposal card for Plan, Review and Delivery submissions:
 * version switcher, unified version diff, Markdown TOC outline, raw/rendered toggle,
 * evidence/verification/demo/artifact/attachment blocks and a browser-only decision bar that sticks to the screen bottom.
 */
import { createTwoFilesPatch } from 'diff';
import {
  Bot,
  CheckCircle2,
  Clock,
  Code2,
  FileText,
  Gamepad2,
  GitCommitHorizontal,
  GitCompare,
  ListTree,
  RotateCcw,
  User,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';
import { formatProposalDecisionFeedback } from '../../../shared/copy-format.ts';
import type { KumaNode, Project } from '../../../shared/domain/node.ts';
import type { NodeProposal, ProposalVersion } from '../../../shared/domain/writeback.ts';
import { proposalKindNames, proposalStateNames } from '../../../shared/domain/writeback.ts';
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

function ProposalVersionDiff({
  prevVersion,
  currVersion,
  proposalTitle,
}: {
  prevVersion: ProposalVersion;
  currVersion: ProposalVersion;
  proposalTitle: string;
}) {
  const prevBody = normalizeProposalDisplay(prevVersion, proposalTitle).bodyMarkdown;
  const currBody = normalizeProposalDisplay(currVersion, proposalTitle).bodyMarkdown;
  const patch = createTwoFilesPatch(`v${prevVersion.version}`, `v${currVersion.version}`, prevBody, currBody);
  const lines = patch.split('\n');
  return (
    <pre className="rules-diff-pre proposal-diff">
      {lines.map((line, idx) => {
        const cls =
          line.startsWith('+++') || line.startsWith('---') || line.startsWith('===') || line.startsWith('Index:')
            ? 'meta'
            : line.startsWith('@@')
              ? 'hunk'
              : line.startsWith('+')
                ? 'added'
                : line.startsWith('-')
                  ? 'removed'
                  : '';
        return (
          <span key={idx} className={`rules-diff-line ${cls}`}>
            {line}
          </span>
        );
      })}
    </pre>
  );
}

const assetUrl = (storagePath: string, name: string) =>
  `/api/assets/file?path=${encodeURIComponent(storagePath)}&name=${encodeURIComponent(name)}`;

export function ProposalCard({
  project,
  node,
  proposal,
  memberNameById,
  isTrueLoopback,
  dataDirectory,
}: {
  project: Project;
  node: KumaNode;
  proposal: NodeProposal;
  memberNameById: Map<string, string>;
  isTrueLoopback: boolean;
  dataDirectory: string;
}) {
  const { notify } = useWorkspace();
  const [selectedVerNum, setSelectedVerNum] = useState<number | undefined>(undefined);
  const [viewMode, setViewMode] = useState<'rendered' | 'raw' | 'diff'>('rendered');
  const [decisionNote, setDecisionNote] = useState('');
  const { open: openViewer, viewer } = useMediaViewer();
  const [pickState, setPickState] = useState<{ version: number; picks: ChoicePicks } | null>(null);

  const latestVer = proposal.versions[proposal.versions.length - 1];
  const ver =
    (selectedVerNum !== undefined ? proposal.versions.find(v => v.version === selectedVerNum) : undefined) ?? latestVer;
  if (!ver) return null;

  const verIdx = proposal.versions.findIndex(v => v.version === ver.version);
  const prevVer = verIdx > 0 ? proposal.versions[verIdx - 1] : undefined;

  const kindLabel = proposalKindNames[proposal.kind];
  const display = normalizeProposalDisplay(ver, proposal.title);
  const sections = extractMarkdownSections(display.bodyMarkdown);
  const headingPrefix = `prop-${proposal.id}-v${ver.version}`;
  const authorLabel = ver.author || memberNameById.get(ver.memberId) || (ver.byAgent ? 'Agent' : '成員');
  const feedbackText = formatProposalDecisionFeedback(proposal, ver, node.shortCode, ver.decidedBy);

  const isGridKind = (att: { mime: string; name: string }) => {
    const kind = mediaKind(att);
    return kind === 'image' || kind === 'video';
  };
  // Attachments tagged with an option id render inside that option's card instead of the general list.
  const optionIds = choiceOptionIds(ver);
  const looseAttachments = ver.attachments.filter(att => !att.candidate || !optionIds.has(att.candidate));
  const imageAttachments = looseAttachments.filter(isGridKind);
  const otherAttachments = looseAttachments.filter(att => !isGridKind(att));
  // Picks belong to one version; switching versions or a new resubmission starts clean.
  const picks = pickState?.version === ver.version ? pickState.picks : {};
  const setPicks = (next: ChoicePicks) => setPickState({ version: ver.version, picks: next });
  const pickError = validateSelections(ver.choices, picks, true);
  const viewerItems: MediaItem[] = [...imageAttachments, ...otherAttachments].map(att => ({
    url: assetUrl(att.storagePath, att.name),
    name: att.name,
    mime: att.mime,
    size: att.size,
  }));

  const resolveAssetAbsPath = (storagePath: string) =>
    `${dataDirectory.replace(/[\\/]+$/, '')}/${storagePath}`.replace(/\\/g, '/');

  const handleDecide = async (state: 'approved' | 'changes' | 'rejected') => {
    try {
      await apiJson('POST', `/api/proposals/${proposal.id}/decide`, {
        version: ver.version,
        state,
        decision: decisionNote,
        ...(ver.choices?.length ? { selections: picks } : {}),
      });
      setDecisionNote('');
      setPickState(null);
      notify(`已完成${kindLabel}決議：${proposalStateNames[state]}`, 'success');
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  const handleWithdraw = async () => {
    if (!window.confirm(`確定撤回${kindLabel}「${proposal.title}」v${ver.version}？`)) return;
    try {
      await apiJson('POST', `/api/proposals/${proposal.id}/withdraw`, { reason: decisionNote });
      setDecisionNote('');
      notify(`已撤回${kindLabel}`, 'success');
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  return (
    <article className={`proposal-card state-${ver.state}`}>
      {/* Header: Title, Badges, Version Switcher & Tools */}
      <header className="proposal-header">
        <div className="proposal-title-wrap">
          <div className="proposal-title-row">
            <span className="badge">{kindLabel}</span>
            <h4 className="proposal-title">{proposal.title}</h4>
            <span className={`badge ${ver.state}`}>{proposalStateNames[ver.state]}</span>
            {ver.candidate ? <span className="badge">方案 {ver.candidate}</span> : null}
          </div>
          <div className="proposal-meta">
            <span className="proposal-meta-item">
              {ver.byAgent ? <Bot size={13} /> : <User size={13} />}
              <span>{authorLabel}</span>
            </span>
            <span className="proposal-meta-item">
              <Clock size={12} />
              <span>{new Date(ver.createdAt).toLocaleString()}</span>
            </span>
            {ver.commit ? (
              <span className="badge mono" style={{ padding: '1px 6px', fontSize: 11 }}>
                <GitCommitHorizontal size={11} />
                {ver.commit.slice(0, 7)}
                {ver.dirty ? ' dirty' : ''}
              </span>
            ) : null}
            {sections.length > 0 ? <span className="badge">{sections.length} 章節</span> : null}
            {ver.documents.length > 0 ? <span className="badge">{ver.documents.length} 份文件</span> : null}
            {ver.attachments.length > 0 ? <span className="badge">{ver.attachments.length} 附件</span> : null}
          </div>
        </div>

        <div className="proposal-toolbar">
          {proposal.versions.length > 1 ? (
            <div className="proposal-version-bar" role="group" aria-label="版本切換">
              {proposal.versions.map(v => (
                <button
                  key={v.version}
                  type="button"
                  className={`proposal-ver-btn ${v.version === ver.version ? 'active' : ''}`}
                  onClick={() => {
                    setSelectedVerNum(v.version);
                    if (v.version === 1 && viewMode === 'diff') setViewMode('rendered');
                  }}
                >
                  <span className={`proposal-ver-dot ${v.state}`} />v{v.version}
                </button>
              ))}
            </div>
          ) : (
            <span className="badge mono">v{ver.version}</span>
          )}

          {prevVer ? (
            <button
              type="button"
              className={`btn btn-sm ${viewMode === 'diff' ? 'btn-primary' : ''}`}
              onClick={() => setViewMode(m => (m === 'diff' ? 'rendered' : 'diff'))}
              title={`對比 v${prevVer.version} 與 v${ver.version} 差異`}
            >
              <GitCompare size={13} /> 對比 v{prevVer.version}
            </button>
          ) : null}

          {display.bodyMarkdown ? (
            <button
              type="button"
              className={`btn btn-sm ${viewMode === 'raw' ? 'btn-primary' : ''}`}
              onClick={() => setViewMode(m => (m === 'raw' ? 'rendered' : 'raw'))}
            >
              {viewMode === 'raw' ? (
                <>
                  <FileText size={13} /> 排版檢視
                </>
              ) : (
                <>
                  <Code2 size={13} /> 原始碼
                </>
              )}
            </button>
          ) : null}

          <CopyButton text={display.bodyMarkdown || display.summaryText} label="複製全文" />
        </div>
      </header>

      {/* Summary Callout */}
      {display.showSummaryCallout ? (
        <div className="proposal-summary">
          <span className="proposal-summary-label">摘要</span>
          <span>{display.summaryText}</span>
        </div>
      ) : null}

      {/* H5 Demo Link: first among the attached evidence so reviewers try it before reading files. */}
      {ver.demoPublishId ? (
        <div className="row-between" style={{ background: 'var(--teal-soft)', padding: '9px 12px', borderRadius: 6 }}>
          <span className="row">
            <Gamepad2 size={15} style={{ color: 'var(--teal)' }} />
            <span>已關聯 H5 Demo 快照：</span>
            <code className="mono">{ver.demoPublishId}</code>
          </span>
          <div className="row">
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => navigate({ kind: 'node', projectId: project.id, nodeId: node.id, tab: 'demo' })}
            >
              在專案 Demo 頁試玩
            </button>
            <a
              className="btn btn-sm"
              href={`http://${window.location.hostname}:${project.demoPort}/${ver.demoPublishId}/`}
              target="_blank"
              rel="noreferrer"
            >
              新分頁直開
            </a>
          </div>
        </div>
      ) : null}

      {/* Section Outline (TOC) */}
      {viewMode === 'rendered' && sections.length >= 2 ? (
        <nav className="proposal-toc" aria-label="計畫章節目錄">
          <span className="proposal-toc-label">
            <ListTree size={13} /> 目錄
          </span>
          {sections.map(sec => (
            <button
              key={sec.id}
              type="button"
              className={`proposal-toc-pill ${sec.isDecision ? 'proposal-toc-pill--decision' : ''}`}
              onClick={() =>
                document.getElementById(`${headingPrefix}-${sec.id}`)?.scrollIntoView({
                  behavior: 'smooth',
                  block: 'start',
                })
              }
            >
              {sec.text}
            </button>
          ))}
        </nav>
      ) : null}

      {/* Main Document Surface */}
      {viewMode === 'diff' && prevVer ? (
        <div className="proposal-doc" style={{ padding: 12 }}>
          <ProposalVersionDiff prevVersion={prevVer} currVersion={ver} proposalTitle={proposal.title} />
        </div>
      ) : display.bodyMarkdown ? (
        <div className="proposal-doc">
          {viewMode === 'raw' ? (
            <pre className="proposal-raw">{display.bodyMarkdown}</pre>
          ) : (
            <MarkdownView content={display.bodyMarkdown} headingIdPrefix={headingPrefix} />
          )}
        </div>
      ) : null}

      {/* Evidence */}
      {ver.evidence.trim() ? (
        <div className="proposal-subblock">
          <div className="row-between">
            <span className="proposal-subblock-title">驗證與證據</span>
            <CopyButton text={ver.evidence} />
          </div>
          <MarkdownView content={ver.evidence} />
        </div>
      ) : null}

      {/* Delivery Verification */}
      {ver.verification?.trim() ? (
        <div className="proposal-subblock">
          <div className="row-between">
            <span className="proposal-subblock-title">交付驗證說明</span>
            <CopyButton text={ver.verification} />
          </div>
          <MarkdownView content={ver.verification} />
        </div>
      ) : null}

      {/* Delivery Artifacts */}
      {ver.artifacts && ver.artifacts.length > 0 ? (
        <div className="proposal-subblock">
          <span className="proposal-subblock-title">交付產出物 ({ver.artifacts.length})</span>
          {ver.artifacts.map((art, i) => (
            <div
              key={i}
              className="row-between"
              style={{ background: 'var(--well)', padding: '6px 10px', borderRadius: 6 }}
            >
              <span>
                <strong>{art.label}</strong> <span className="mono muted">{art.path}</span>
              </span>
              <CopyButton text={art.path} label="複製路徑" />
            </div>
          ))}
        </div>
      ) : null}

      {/* Uploaded Document Snapshots */}
      {ver.documents.length > 0 ? (
        <div className="proposal-subblock">
          <span className="proposal-subblock-title">關聯文件快照（提交當下上傳 · {ver.documents.length}）</span>
          {ver.documents.map((doc, i) => (
            <details key={i} style={{ background: 'var(--well)', padding: '8px 12px', borderRadius: 6 }}>
              <summary className="row-between" style={{ cursor: 'pointer' }}>
                <span className="mono">{doc.path}</span>
                <CopyButton text={doc.content} label="複製全文" />
              </summary>
              <div style={{ marginTop: 10 }}>
                <MarkdownView content={doc.content} />
              </div>
            </details>
          ))}
        </div>
      ) : null}

      {/* Attachments (Image gallery + File rows) */}
      {looseAttachments.length > 0 ? (
        <div className="proposal-subblock">
          <span className="proposal-subblock-title">提案附件 ({looseAttachments.length})</span>
          {imageAttachments.length > 0 ? (
            <div className="media-grid">
              {imageAttachments.map((att, i) => {
                const url = assetUrl(att.storagePath, att.name);
                return (
                  <div key={att.id} className="card stack" style={{ gap: 6, background: 'var(--well)' }}>
                    <button
                      type="button"
                      className={
                        mediaKind(att) === 'video' ? 'media-thumb-button media-thumb-video' : 'media-thumb-button'
                      }
                      onClick={() => openViewer(viewerItems, i)}
                      title="在頁面內查看（←/→ 翻頁）"
                    >
                      {mediaKind(att) === 'video' ? (
                        <video className="media-thumb" src={url} preload="metadata" muted />
                      ) : (
                        <img className="media-thumb" src={url} alt={att.name} />
                      )}
                    </button>
                    <div className="row-between" style={{ fontSize: 12 }}>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {att.name}
                      </span>
                      {isTrueLoopback && dataDirectory ? (
                        <CopyButton text={resolveAssetAbsPath(att.storagePath)} label="路徑" />
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}
          {otherAttachments.map((att, i) => {
            return (
              <div
                key={att.id}
                className="row-between"
                style={{ background: 'var(--well)', padding: '6px 10px', borderRadius: 6 }}
              >
                <button
                  type="button"
                  className="link-button"
                  onClick={() => openViewer(viewerItems, imageAttachments.length + i)}
                >
                  {att.name} ({Math.max(1, Math.round(att.size / 1024))} KB)
                </button>
                {isTrueLoopback && dataDirectory ? (
                  <CopyButton text={resolveAssetAbsPath(att.storagePath)} label="複製絕對路徑" />
                ) : (
                  <span className="muted" style={{ fontSize: 12 }}>
                    由 <code className="mono">kn node show {node.shortCode}</code> 取得路徑
                  </span>
                )}
              </div>
            );
          })}
        </div>
      ) : null}

      {/* Click-to-pick choices (picked here, sent with the decision) */}
      {ver.choices?.length ? (
        <div className="proposal-subblock">
          <span className="proposal-subblock-title">
            {ver.state === 'pending' ? '請點選要採用的選項' : '使用者點選的選項'}
          </span>
          <ProposalChoices version={ver} picks={picks} onChange={setPicks} openViewer={openViewer} />
        </div>
      ) : null}

      {/* Pending Decision Bar or Decision Result */}
      {ver.state === 'pending' ? (
        <div className="proposal-decision-bar">
          <textarea
            className="textarea feedback-textarea"
            rows={3}
            placeholder="決議說明或修改要求（支援多行，將直接回傳給等待中的 kn --wait）"
            value={decisionNote}
            onChange={e => setDecisionNote(e.target.value)}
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
              onClick={() => handleDecide('approved')}
              disabled={Boolean(pickError)}
              title={pickError ?? undefined}
            >
              {proposal.kind === 'delivery' ? '驗收通過' : '通過'}
            </button>
            <button type="button" className="btn btn-warn" onClick={() => handleDecide('changes')}>
              需修改
            </button>
            <button type="button" className="btn btn-danger" onClick={() => handleDecide('rejected')}>
              退回
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              title="以提交者身分撤回此版本（不算審批決議）"
              onClick={handleWithdraw}
            >
              撤回
            </button>
          </div>
        </div>
      ) : (
        <div className={`proposal-decision-result ${ver.state}`}>
          <div className="stack" style={{ gap: 4, flex: 1 }}>
            <div className="row" style={{ gap: 6 }}>
              {ver.state === 'approved' ? (
                <CheckCircle2 size={15} style={{ color: 'var(--success)' }} />
              ) : ver.state === 'changes' ? (
                <RotateCcw size={15} style={{ color: 'var(--accent-strong)' }} />
              ) : (
                <XCircle size={15} style={{ color: 'var(--danger)' }} />
              )}
              <strong>
                {ver.state === 'withdrawn' ? '' : '決議：'}
                {proposalStateNames[ver.state]}
              </strong>
              {ver.decidedBy ? <span className="muted">· {ver.decidedBy}</span> : null}
              {ver.decidedAt ? (
                <span className="muted" style={{ fontSize: 12 }}>
                  · {new Date(ver.decidedAt).toLocaleString()}
                </span>
              ) : null}
            </div>
            {ver.decision ? <div style={{ whiteSpace: 'pre-wrap' }}>{ver.decision}</div> : null}
          </div>
          <CopyButton text={feedbackText} label="複製審批回饋" variant="primary" />
        </div>
      )}
      {viewer}
    </article>
  );
}
