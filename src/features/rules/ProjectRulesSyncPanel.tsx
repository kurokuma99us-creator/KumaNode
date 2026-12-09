/**
 * @file Project rules synchronization, read-only local checkout diff preview and full merged-files browser.
 * Strictly respects KN Principle 2: the server NEVER writes to project repositories; users apply updates locally
 * via `kn rules apply`.
 */
import { createTwoFilesPatch } from 'diff';
import { AlertTriangle, CheckCircle2, Download, Eye, FolderGit2, RefreshCw, Terminal } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { Project, ProjectKind } from '../../../shared/domain/node.ts';
import { projectKindNames, projectKinds } from '../../../shared/domain/node.ts';
import type {
  MergedRuleFile,
  MergedRulesPayload,
  ProjectRulesInspection,
  RuleFileChange,
} from '../../../shared/domain/rules.ts';
import { localRulesStateNames, ruleChangeActionNames } from '../../../shared/domain/rules.ts';
import { errorMessage } from '../../../shared/error-message.ts';
import { apiJson } from '../../platform/api-client.ts';
import { CopyButton } from '../../shared-ui/CopyButton.tsx';
import { MarkdownView } from '../../shared-ui/MarkdownView.tsx';
import { useWorkspace } from '../../state/workspace-context.tsx';
import { RuleFileTree } from './RuleFileTree.tsx';

function DiffViewer({ change }: { change: RuleFileChange }) {
  const patch = createTwoFilesPatch(
    change.before === null ? '/dev/null' : `a/${change.path}`,
    change.after === null ? '/dev/null' : `b/${change.path}`,
    change.before ?? '',
    change.after ?? '',
  );
  const lines = patch.split('\n');
  return (
    <pre className="rules-diff-pre">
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

function stateBadgeClass(state: ProjectRulesInspection['state']): string {
  if (state === 'current') return 'done';
  if (state === 'conflict' || state === 'modified') return 'blocked';
  if (state === 'outdated' || state === 'unmanaged') return 'review';
  return 'todo';
}

export function ProjectRulesSyncPanel({
  project,
  projectTitle,
  generation,
  onImported,
}: {
  project: Project;
  projectTitle: string;
  generation: number;
  onImported?: () => void;
}) {
  const { notify } = useWorkspace();
  const [inspection, setInspection] = useState<ProjectRulesInspection | null>(null);
  const [merged, setMerged] = useState<MergedRulesPayload | null>(null);
  const [showMergedFiles, setShowMergedFiles] = useState(false);
  const [selectedMerged, setSelectedMerged] = useState<MergedRuleFile | null>(null);
  const [mergedPreviewMd, setMergedPreviewMd] = useState(true);
  const [busy, setBusy] = useState(false);

  const syncTrigger = `${project.id}:${project.kind}:${project.localPath}:${generation}`;

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const [inspectRes, mergedRes] = await Promise.all([
        apiJson<ProjectRulesInspection>('GET', `/api/projects/${project.id}/rules/inspect`),
        apiJson<MergedRulesPayload>('GET', `/api/projects/${project.id}/rules/merged`),
      ]);
      setInspection(inspectRes);
      setMerged(mergedRes);
      setSelectedMerged(prev =>
        prev
          ? (mergedRes.files.find(f => f.path === prev.path) ?? mergedRes.files[0] ?? null)
          : (mergedRes.files[0] ?? null),
      );
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }, [project.id, notify]);

  useEffect(() => {
    if (!syncTrigger) return;
    void load();
  }, [load, syncTrigger]);

  const handleChangeKind = async (nextKind: ProjectKind) => {
    if (nextKind === project.kind) return;
    setBusy(true);
    try {
      await apiJson('PATCH', `/api/projects/${project.id}`, {
        revision: project.revision,
        kind: nextKind,
      });
      notify(`已將「${projectTitle}」切換為 ${projectKindNames[nextKind]}範本`, 'success');
      onImported?.();
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleImportLocal = async () => {
    setBusy(true);
    try {
      const res = await apiJson<{ imported: string[] }>('POST', `/api/projects/${project.id}/rules/import-local`, {});
      notify(`已從本機倉庫唯讀匯入 ${res.imported.length} 個專案規範檔案`, 'success');
      onImported?.();
      await load();
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const pendingChanges = inspection?.changes.filter(c => c.action !== 'unchanged') ?? [];
  const unchangedCount = inspection ? inspection.changes.length - pendingChanges.length : 0;

  return (
    <div className="panel stack">
      <div className="panel-header" style={{ marginBottom: 4 }}>
        <div className="row" style={{ gap: 8 }}>
          <h3 className="panel-title">
            <Terminal size={15} />
            <span>同步到工作區與差異預覽</span>
          </h3>
          {merged ? <span className="badge mono">v {merged.version}</span> : null}
          {merged ? <span className="badge">{merged.files.length} 個受管檔</span> : null}
          {inspection ? (
            <span className={`badge ${stateBadgeClass(inspection.state)}`}>
              {localRulesStateNames[inspection.state]}
            </span>
          ) : null}
        </div>
        <div className="row">
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void load()}>
            <RefreshCw size={13} /> 重新檢查差異
          </button>
          {inspection?.localPathExists ? (
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy || project.lifecycle !== 'active'}
              onClick={() => void handleImportLocal()}
              title="唯讀掃描本機倉庫的 rules/project/ 並匯入 KumaNode 資料庫（不寫入倉庫）"
            >
              <Download size={13} /> 從本機匯入專案規範
            </button>
          ) : null}
          <button type="button" className="btn btn-sm" onClick={() => setShowMergedFiles(prev => !prev)}>
            <Eye size={13} /> {showMergedFiles ? '隱藏合併檔案清單' : '預覽全部合併檔案'}
          </button>
        </div>
      </div>

      {/* Project metadata & template kind selector */}
      <div className="row-between card" style={{ padding: '10px 12px' }}>
        <div className="row" style={{ gap: 10 }}>
          <span className="row" style={{ gap: 6 }}>
            <FolderGit2 size={14} className="muted" />
            <strong>{projectTitle}</strong>
          </span>
          <label className="row" style={{ gap: 6, fontSize: 12.5 }}>
            <span className="muted">套用範本</span>
            <select
              className="select"
              style={{ width: 'auto', padding: '3px 8px', fontSize: 12.5 }}
              disabled={busy || project.lifecycle !== 'active'}
              value={project.kind}
              onChange={e => void handleChangeKind(e.target.value as ProjectKind)}
            >
              {projectKinds.map(k => (
                <option key={k} value={k}>
                  {projectKindNames[k]}
                </option>
              ))}
            </select>
          </label>
          {project.localPath ? (
            <code className="mono muted" style={{ fontSize: 12 }}>
              {project.localPath}
            </code>
          ) : (
            <span className="muted" style={{ fontSize: 12 }}>
              未設定 localPath（可由各成員在自己檢出執行 kn rules status / apply）
            </span>
          )}
        </div>

        <div className="row" style={{ gap: 6 }}>
          <CopyButton
            text={inspection && inspection.conflictCount > 0 ? 'kn rules apply --force' : 'kn rules apply'}
            label={inspection && inspection.conflictCount > 0 ? '複製覆蓋指令 (--force)' : '複製 kn rules apply'}
            variant="primary"
          />
          <CopyButton text="kn rules diff" label="複製 kn rules diff" />
          <CopyButton text="kn rules apply --dry-run" label="複製 --dry-run" />
        </div>
      </div>

      <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
        KumaNode 伺服器僅保存規範與進行唯讀比對，<strong>絕不會直接寫入或自動提交任何專案倉庫</strong>；請在工作區執行{' '}
        <code className="mono">kn rules apply</code> 同步 <code className="mono">AGENTS.md</code> 受控區塊、
        <code className="mono">CLAUDE.md</code>、<code className="mono">rules/</code> 與{' '}
        <code className="mono">.agents/skills/</code>。
      </p>

      {inspection?.hasLegacyKpDir ? (
        <div className="rules-alert row" style={{ gap: 8 }}>
          <AlertTriangle size={15} style={{ flexShrink: 0 }} />
          <span>
            偵測到本機倉庫仍存在舊版 <code className="mono">.kumaplatform/</code> 目錄；執行{' '}
            <code className="mono">kn rules apply</code> 預設會安全中止，若確認切換由 KumaNode 管理請加{' '}
            <code className="mono">--force</code>。
          </span>
        </div>
      ) : null}

      {inspection?.hasLocalPath && !inspection.localPathExists ? (
        <div className="rules-alert danger">
          登記的本機路徑不存在或無法存取：<code className="mono">{inspection.localPath}</code>。請至專案設定確認{' '}
          <code className="mono">localPath</code>。
        </div>
      ) : null}

      {inspection?.localPathExists ? (
        <div className="stack" style={{ gap: 8 }}>
          <div className="row-between">
            <span style={{ fontSize: 13, fontWeight: 600 }}>
              本機工作區唯讀比對結果
              {inspection.localVersion ? (
                <span className="muted mono" style={{ fontWeight: 400, marginLeft: 8, fontSize: 12 }}>
                  本機 v {inspection.localVersion} → 伺服器 v {inspection.serverVersion}
                </span>
              ) : null}
            </span>
            <span className="muted" style={{ fontSize: 12 }}>
              待變更 {pendingChanges.length} 檔 · 衝突 {inspection.conflictCount} 檔 · 未變更 {unchangedCount} 檔
            </span>
          </div>

          {pendingChanges.length === 0 ? (
            <div className="rules-alert success row" style={{ gap: 8 }}>
              <CheckCircle2 size={15} />
              <span>本機工作區所有規範檔案與伺服器最新合併版本（v {inspection.serverVersion}）完全一致。</span>
            </div>
          ) : (
            <div className="stack" style={{ gap: 6 }}>
              {pendingChanges.map(change => (
                <details key={change.path} className="rules-diff-details">
                  <summary>
                    <span
                      className={`badge ${
                        change.action === 'delete'
                          ? 'blocked'
                          : change.action === 'add'
                            ? 'done'
                            : change.conflict
                              ? 'review'
                              : 'doing'
                      }`}
                    >
                      {ruleChangeActionNames[change.action]}
                    </span>
                    <code className="mono">{change.path}</code>
                    {change.owner !== 'meta' ? (
                      <span className={`rules-owner-chip ${change.owner}`}>
                        {change.owner === 'project' ? '專案' : '通用'}
                      </span>
                    ) : null}
                    {change.conflict ? (
                      <span className="badge blocked" style={{ marginLeft: 'auto' }}>
                        衝突：{change.reason ?? '需加 --force 覆蓋'}
                      </span>
                    ) : null}
                  </summary>
                  <DiffViewer change={change} />
                </details>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {showMergedFiles && merged ? (
        <div className="stack" style={{ gap: 10, marginTop: 4 }}>
          <div className="row-between">
            <strong style={{ fontSize: 13.5 }}>
              合併後完整規範清單（{projectKindNames[merged.kind]}通用規範 + 專案專屬規範 · 共 {merged.files.length} 檔）
            </strong>
            <button type="button" className="btn btn-sm" onClick={() => setMergedPreviewMd(prev => !prev)}>
              {mergedPreviewMd ? '切換原始文字' : '切換 Markdown 渲染'}
            </button>
          </div>
          <div className="rules-editor">
            <RuleFileTree
              files={merged.files}
              selectedPath={selectedMerged?.path}
              showOwnerBadge
              onSelect={item => {
                const match = merged.files.find(f => f.path === item.path);
                if (match) setSelectedMerged(match);
              }}
            />
            {selectedMerged ? (
              <div className="rules-form">
                <div className="row-between">
                  <div className="row" style={{ gap: 8 }}>
                    <code className="mono">{selectedMerged.path}</code>
                    <span className={`rules-owner-chip ${selectedMerged.owner}`}>
                      {selectedMerged.owner === 'project' ? '專案專屬' : '通用範本'}
                    </span>
                    <span className="muted mono" style={{ fontSize: 11.5 }}>
                      sha256 {selectedMerged.sha256.slice(0, 10)}
                    </span>
                  </div>
                  <CopyButton text={selectedMerged.content} label="複製此檔" />
                </div>
                <div className="rules-editor-body">
                  {mergedPreviewMd ? (
                    <div className="rules-md-preview">
                      <MarkdownView content={selectedMerged.content} />
                    </div>
                  ) : (
                    <textarea className="textarea rules-textarea" readOnly value={selectedMerged.content} />
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
