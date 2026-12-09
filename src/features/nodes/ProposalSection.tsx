/**
 * @file Unified multi-version proposal section shared by Plan, Review and Delivery tabs on every node.
 * Hosts format guidelines, starter templates for manual submissions, empty-state CLI hints and `ProposalCard` list.
 */
import { BookOpen, Eye, FileCode2, Send, Sparkles } from 'lucide-react';
import { useState } from 'react';
import type { KumaNode, Project } from '../../../shared/domain/node.ts';
import type { NodeProposal, ProposalKind } from '../../../shared/domain/writeback.ts';
import { proposalKindNames } from '../../../shared/domain/writeback.ts';
import { errorMessage } from '../../../shared/error-message.ts';
import { PROPOSAL_GUIDES, PROPOSAL_TEMPLATES } from '../../../shared/proposal-format.ts';
import { apiJson } from '../../platform/api-client.ts';
import { CopyButton } from '../../shared-ui/CopyButton.tsx';
import { MarkdownView } from '../../shared-ui/MarkdownView.tsx';
import { useWorkspace } from '../../state/workspace-context.tsx';
import { ProposalCard } from './ProposalCard.tsx';

export function ProposalSection({
  project,
  node,
  kind,
  proposals,
  memberNameById,
  isTrueLoopback,
  dataDirectory,
}: {
  project: Project;
  node: KumaNode;
  kind: ProposalKind;
  proposals: NodeProposal[];
  memberNameById: Map<string, string>;
  isTrueLoopback: boolean;
  dataDirectory: string;
}) {
  const { notify } = useWorkspace();
  const [showGuide, setShowGuide] = useState(false);
  const [showNewForm, setShowNewForm] = useState(false);
  const [previewNew, setPreviewNew] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newSummary, setNewSummary] = useState('');
  const [newContent, setNewContent] = useState('');

  const kindLabel = proposalKindNames[kind];
  const guide = PROPOSAL_GUIDES[kind];
  const template = PROPOSAL_TEMPLATES[kind];
  const filtered = proposals.filter(p => p.kind === kind);
  const cmdExample =
    kind === 'delivery'
      ? `kn deliver ${node.shortCode} --summary "<一句話交付結論>" --file delivery.md --wait`
      : `kn ${kind} submit ${node.shortCode} --title "<標題>" --summary "<一句話結論>" --file ${kind}.md --wait`;

  const submitManual = async () => {
    if (!newSummary.trim() && !newContent.trim()) return;
    try {
      await apiJson('POST', `/api/projects/${project.id}/nodes/${node.id}/proposals`, {
        kind,
        title: newTitle.trim() || undefined,
        summary: newSummary.trim(),
        content: newContent,
        byAgent: false,
      });
      setShowNewForm(false);
      setPreviewNew(false);
      setNewTitle('');
      setNewSummary('');
      setNewContent('');
      notify(`已新增${kindLabel}`, 'success');
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  return (
    <div className="panel stack">
      <div className="panel-header" style={{ marginBottom: 4 }}>
        <h3 className="panel-title">
          <span>{kindLabel}</span>
          <span className="badge">{filtered.length}</span>
        </h3>
        <div className="row">
          <button
            type="button"
            className={`btn btn-sm ${showGuide ? 'btn-primary' : ''}`}
            onClick={() => setShowGuide(v => !v)}
          >
            <BookOpen size={13} /> 格式指引
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setShowNewForm(v => !v)}>
            {showNewForm ? '收合' : `手動新增${kindLabel}`}
          </button>
        </div>
      </div>

      {showGuide ? (
        <div className="proposal-guide-box">
          <div className="row-between">
            <strong>{kindLabel}撰寫與 CLI 提交規範</strong>
            <div className="row">
              <CopyButton text={cmdExample} label="複製指令" />
              <CopyButton text={template} label="複製範本" variant="primary" />
            </div>
          </div>
          <div style={{ color: 'var(--text-secondary)' }}>{guide.summaryRule}</div>
          <div className="row" style={{ gap: 6 }}>
            <span className="muted" style={{ fontSize: 12 }}>
              建議章節：
            </span>
            {guide.recommendedSections.map(sec => (
              <span key={sec} className="badge mono">
                ## {sec}
              </span>
            ))}
          </div>
          <div className="row-between" style={{ background: 'var(--panel)', padding: '6px 10px', borderRadius: 6 }}>
            <code className="mono" style={{ fontSize: 12 }}>
              {cmdExample}
            </code>
            <span className="muted" style={{ fontSize: 11.5 }}>
              或執行 <code className="mono">{guide.templateCmd}</code>
            </span>
          </div>
        </div>
      ) : null}

      {showNewForm ? (
        <div className="card stack">
          <div className="row-between">
            <strong style={{ fontSize: 13.5 }}>新增{kindLabel}</strong>
            <div className="row">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setNewContent(template);
                  setPreviewNew(false);
                }}
              >
                <Sparkles size={13} /> 套用標準範本
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setPreviewNew(v => !v)}>
                {previewNew ? (
                  <>
                    <FileCode2 size={13} /> 返回編輯
                  </>
                ) : (
                  <>
                    <Eye size={13} /> 預覽渲染
                  </>
                )}
              </button>
            </div>
          </div>
          <label className="stack" style={{ gap: 4 }}>
            <span className="muted" style={{ fontSize: 12 }}>
              標題（可留空自動產生）
            </span>
            <input
              className="input"
              placeholder={`${kindLabel}標題（不需放節點編號）`}
              value={newTitle}
              onChange={e => setNewTitle(e.target.value)}
            />
          </label>
          <label className="stack" style={{ gap: 4 }}>
            <span className="muted" style={{ fontSize: 12 }}>
              精簡摘要（1–2 句純文字結論；留空且填寫下方內文時將自動擷取）
            </span>
            <input
              className="input"
              placeholder="一句話說明目標、變更重點或需拍板的決定..."
              value={newSummary}
              onChange={e => setNewSummary(e.target.value)}
            />
          </label>
          <label className="stack" style={{ gap: 4 }}>
            <span className="muted" style={{ fontSize: 12 }}>
              詳細內容（結構化 Markdown，支援 GFM 表格與程式碼區塊）
            </span>
            {previewNew ? (
              <div className="proposal-doc">
                <MarkdownView content={newContent} />
              </div>
            ) : (
              <textarea
                className="textarea"
                style={{ minHeight: 200 }}
                placeholder="建議從 ## 章節標題開始撰寫，或點擊上方「套用標準範本」..."
                value={newContent}
                onChange={e => setNewContent(e.target.value)}
              />
            )}
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={submitManual}
              disabled={!newSummary.trim() && !newContent.trim()}
            >
              <Send size={13} /> 提交
            </button>
          </div>
        </div>
      ) : null}

      {filtered.length === 0 ? (
        <div className="proposal-empty">
          <div style={{ color: 'var(--text-secondary)' }}>
            尚無{kindLabel}紀錄。外部 Agent 可先執行 <code className="mono">{guide.templateCmd}</code>{' '}
            取得標準格式，再提交：
          </div>
          <div className="row-between" style={{ gap: 8 }}>
            <code className="mono" style={{ fontSize: 12.5, wordBreak: 'break-all' }}>
              {cmdExample}
            </code>
            <CopyButton text={cmdExample} label="複製指令" />
          </div>
        </div>
      ) : (
        <div className="stack" style={{ gap: 14 }}>
          {filtered.map(proposal => (
            <ProposalCard
              key={proposal.id}
              project={project}
              node={node}
              proposal={proposal}
              memberNameById={memberNameById}
              isTrueLoopback={isTrueLoopback}
              dataDirectory={dataDirectory}
            />
          ))}
        </div>
      )}
    </div>
  );
}
