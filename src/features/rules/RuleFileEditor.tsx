/**
 * @file Multi-file rule editor panel (shared by common templates and per-project rule drafts):
 * file tree + path/rename + Markdown preview + skill starter + link checker + reset to built-in defaults.
 */
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  FileCode2,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectKind } from '../../../shared/domain/node.ts';
import type {
  CommonRulesResponse,
  ProjectRulesResponse,
  RuleDraft,
  RuleFile,
  RuleLinkIssue,
} from '../../../shared/domain/rules.ts';
import { COMMON_ENTRY_PATH, PROJECT_ENTRY_PATH } from '../../../shared/domain/rules.ts';
import { errorMessage } from '../../../shared/error-message.ts';
import { apiJson } from '../../platform/api-client.ts';
import { CopyButton } from '../../shared-ui/CopyButton.tsx';
import { MarkdownView } from '../../shared-ui/MarkdownView.tsx';
import { useWorkspace } from '../../state/workspace-context.tsx';
import { RuleFileTree } from './RuleFileTree.tsx';

export type RuleEditorTarget = { scope: 'common'; kind: ProjectKind } | { scope: 'project'; projectId: string };

const NEW_RULE_STARTER = (scope: 'common' | 'project') => ({
  path: `rules/${scope}/custom-rule.md`,
  content: `# 自訂規範標題\n\n在此撰寫適用情境、具體規則與驗證方式。\n`,
});

const NEW_SKILL_STARTER = () => ({
  path: '.agents/skills/my-skill/SKILL.md',
  content: `---\nname: my-skill\ndescription: 說明何時應讀取此技能以及能解決什麼工作。\n---\n\n# 技能名稱\n\n## 使用步驟\n\n1. 步驟一\n2. 步驟二\n`,
});

export function RuleFileEditor({
  target,
  title,
  readOnly = false,
  externalVersion = 0,
  onMutated,
}: {
  target: RuleEditorTarget;
  title: string;
  readOnly?: boolean;
  externalVersion?: number;
  onMutated?: () => void;
}) {
  const { notify } = useWorkspace();
  const [draft, setDraft] = useState<RuleDraft | null>(null);
  const [builtinPaths, setBuiltinPaths] = useState<string[]>([]);
  const [modifiedPaths, setModifiedPaths] = useState<string[]>([]);
  const [missingBuiltinPaths, setMissingBuiltinPaths] = useState<string[]>([]);
  const [linkIssues, setLinkIssues] = useState<RuleLinkIssue[]>([]);
  const [originalPath, setOriginalPath] = useState<string | undefined>(undefined);
  const [editingFile, setEditingFile] = useState<RuleFile | null>(null);
  const [previewMarkdown, setPreviewMarkdown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmResetAll, setConfirmResetAll] = useState(false);

  const originalPathRef = useRef(originalPath);
  originalPathRef.current = originalPath;
  const isDirtyRef = useRef(false);
  const lastExternalVersionRef = useRef(externalVersion);

  const fixedEntry = target.scope === 'common' ? COMMON_ENTRY_PATH : PROJECT_ENTRY_PATH;
  const targetKind = target.scope === 'common' ? target.kind : undefined;
  const targetProjectId = target.scope === 'project' ? target.projectId : undefined;

  const applyLoadedState = useCallback(
    (nextDraft: RuleDraft, nextIssues: RuleLinkIssue[], commonMeta?: CommonRulesResponse, keepPath?: string) => {
      setDraft(nextDraft);
      setLinkIssues(nextIssues);
      if (commonMeta) {
        setBuiltinPaths(commonMeta.builtinPaths);
        setModifiedPaths(commonMeta.modifiedPaths);
        setMissingBuiltinPaths(commonMeta.missingBuiltinPaths);
      } else {
        setBuiltinPaths([]);
        setModifiedPaths([]);
        setMissingBuiltinPaths([]);
      }
      const preferred = keepPath ?? originalPathRef.current;
      const selected =
        nextDraft.files.find(row => row.path === preferred) ??
        nextDraft.files.find(row => row.path === fixedEntry) ??
        nextDraft.files[0] ??
        null;
      setOriginalPath(selected?.path);
      setEditingFile(selected ? { ...selected } : null);
    },
    [fixedEntry],
  );

  const load = useCallback(
    async (keepPath?: string) => {
      setBusy(true);
      try {
        if (targetKind) {
          const res = await apiJson<CommonRulesResponse>(
            'GET',
            `/api/rules/common?kind=${encodeURIComponent(targetKind)}`,
          );
          applyLoadedState(res.draft, res.linkIssues, res, keepPath);
        } else if (targetProjectId) {
          const res = await apiJson<ProjectRulesResponse>('GET', `/api/projects/${targetProjectId}/rules`);
          applyLoadedState(res.project, res.linkIssues, undefined, keepPath);
        }
      } catch (err) {
        notify(errorMessage(err), 'error');
      } finally {
        setBusy(false);
      }
    },
    [targetKind, targetProjectId, applyLoadedState, notify],
  );

  useEffect(() => {
    setOriginalPath(undefined);
    setPreviewMarkdown(false);
    void load();
  }, [load]);

  const modifiedSet = useMemo(() => new Set(modifiedPaths), [modifiedPaths]);
  const builtinSet = useMemo(() => new Set(builtinPaths), [builtinPaths]);

  const savedFile = useMemo(
    () => (originalPath && draft ? draft.files.find(f => f.path === originalPath) : undefined),
    [draft, originalPath],
  );
  const isDirty = Boolean(
    editingFile && (!savedFile || savedFile.path !== editingFile.path || savedFile.content !== editingFile.content),
  );
  isDirtyRef.current = isDirty;

  useEffect(() => {
    if (externalVersion === lastExternalVersionRef.current) return;
    lastExternalVersionRef.current = externalVersion;
    if (!isDirtyRef.current) {
      void load(originalPathRef.current);
    }
  }, [externalVersion, load]);
  const isNewFile = Boolean(editingFile && !originalPath);
  const isFixedSelected = originalPath === fixedEntry;
  const canResetSingleFile = Boolean(
    !readOnly &&
      target.scope === 'common' &&
      originalPath &&
      builtinSet.has(originalPath) &&
      modifiedSet.has(originalPath),
  );

  const openFile = (file: RuleFile) => {
    setOriginalPath(file.path);
    setEditingFile({ ...file });
  };

  const startNewFile = (preset: 'rule' | 'skill') => {
    const starter = preset === 'skill' ? NEW_SKILL_STARTER() : NEW_RULE_STARTER(target.scope);
    setOriginalPath(undefined);
    setEditingFile(starter);
    setPreviewMarkdown(false);
  };

  const saveFile = async (next: RuleFile | null) => {
    if (!draft || !editingFile || readOnly) return;
    setBusy(true);
    try {
      const payload = {
        revision: draft.revision,
        path: originalPath ?? editingFile.path.trim(),
        file: next ? { path: next.path.trim(), content: next.content } : null,
      };
      if (targetKind) {
        const res = await apiJson<CommonRulesResponse>(
          'PATCH',
          `/api/rules/common?kind=${encodeURIComponent(targetKind)}`,
          { ...payload, kind: targetKind },
        );
        applyLoadedState(res.draft, res.linkIssues, res, next ? payload.file?.path : fixedEntry);
      } else if (targetProjectId) {
        const res = await apiJson<ProjectRulesResponse>('PATCH', `/api/projects/${targetProjectId}/rules`, payload);
        applyLoadedState(res.project, res.linkIssues, undefined, next ? payload.file?.path : fixedEntry);
      }
      setConfirmDelete(false);
      notify(next ? '已儲存規範修訂' : '已刪除規範檔案', 'success');
      onMutated?.();
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const resetTemplate = async (singlePath?: string) => {
    if (readOnly) return;
    setBusy(true);
    try {
      if (targetKind) {
        const res = await apiJson<CommonRulesResponse>('POST', '/api/rules/common/reset', {
          kind: targetKind,
          ...(singlePath ? { path: singlePath } : {}),
        });
        applyLoadedState(res.draft, res.linkIssues, res, singlePath ?? originalPath);
        notify(singlePath ? `已還原「${singlePath}」為內建範本` : '已還原整套通用範本為內建預設', 'success');
      } else if (targetProjectId) {
        const res = await apiJson<ProjectRulesResponse>('POST', `/api/projects/${targetProjectId}/rules/reset`, {
          ...(singlePath ? { path: singlePath } : {}),
        });
        applyLoadedState(res.project, res.linkIssues, undefined, PROJECT_ENTRY_PATH);
        notify('已重設專案專屬規範範本', 'success');
      }
      setConfirmResetAll(false);
      onMutated?.();
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const syncMissingBuiltins = async () => {
    if (!targetKind || readOnly) return;
    setBusy(true);
    try {
      const res = await apiJson<CommonRulesResponse>('POST', '/api/rules/common/sync-missing', { kind: targetKind });
      applyLoadedState(res.draft, res.linkIssues, res, originalPath);
      notify('已補齊缺少的內建範本檔案', 'success');
      onMutated?.();
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel stack">
      <div className="panel-header" style={{ marginBottom: 4 }}>
        <div className="row" style={{ gap: 8 }}>
          <h3 className="panel-title">{title}</h3>
          {draft ? <span className="badge mono">{draft.files.length} 檔</span> : null}
          {draft ? <span className="badge mono">rev {draft.revision.slice(0, 7)}</span> : null}
          {draft && linkIssues.length === 0 ? (
            <span className="badge done">
              <CheckCircle2 size={12} /> 連結檢查通過
            </span>
          ) : null}
          {modifiedPaths.length > 0 ? <span className="badge review">已自訂 {modifiedPaths.length} 檔</span> : null}
        </div>
        <div className="row">
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void load(originalPath)}>
            <RefreshCw size={13} /> 重新載入
          </button>
          {!readOnly ? (
            <>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!draft || busy}
                onClick={() => startNewFile('rule')}
              >
                <Plus size={13} /> 新增規範檔
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!draft || busy}
                onClick={() => startNewFile('skill')}
              >
                <Plus size={13} /> 新增技能
              </button>
              {target.scope === 'common' && missingBuiltinPaths.length > 0 ? (
                <button
                  type="button"
                  className="btn btn-sm btn-warn"
                  disabled={busy}
                  onClick={() => void syncMissingBuiltins()}
                >
                  補齊內建檔 ({missingBuiltinPaths.length})
                </button>
              ) : null}
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setConfirmResetAll(true)}>
                <RotateCcw size={13} /> {target.scope === 'common' ? '還原整套範本' : '重設專案範本'}
              </button>
            </>
          ) : null}
        </div>
      </div>

      {linkIssues.length > 0 ? (
        <div className="rules-alert stack" style={{ gap: 6 }}>
          <div className="row" style={{ gap: 6 }}>
            <AlertTriangle size={14} />
            <strong>偵測到 {linkIssues.length} 筆失效的相對連結或標題錨點</strong>
          </div>
          <div className="stack" style={{ gap: 4 }}>
            {linkIssues.slice(0, 8).map((issue, idx) => (
              <div key={`${issue.file}:${issue.href}:${idx}`} className="row-between" style={{ fontSize: 12 }}>
                <span className="mono">
                  {issue.file} → {issue.href}（{issue.reason}）
                </span>
                {draft?.files.some(f => f.path === issue.file) ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => {
                      const match = draft.files.find(f => f.path === issue.file);
                      if (match) openFile(match);
                    }}
                  >
                    定位檔案
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {draft ? (
        <div className="rules-editor">
          <RuleFileTree
            files={draft.files}
            selectedPath={originalPath}
            modifiedPaths={modifiedSet}
            onSelect={openFile}
          />

          {editingFile ? (
            <form
              className="rules-form"
              onSubmit={e => {
                e.preventDefault();
                void saveFile(editingFile);
              }}
            >
              <div className="stack" style={{ gap: 6 }}>
                <div className="row-between">
                  <div className="row" style={{ gap: 6 }}>
                    <span className="muted" style={{ fontSize: 12 }}>
                      {isNewFile ? '新建規範路徑' : '部署相對路徑'}
                    </span>
                    {isFixedSelected ? (
                      <span className="badge" title="固定規範入口不可改名或刪除">
                        <Lock size={11} /> 固定入口
                      </span>
                    ) : null}
                    {isDirty ? <span className="badge review">尚未儲存</span> : null}
                  </div>
                  <div className="row">
                    {isNewFile ? (
                      <>
                        <button type="button" className="btn btn-sm btn-ghost" onClick={() => startNewFile('rule')}>
                          套用規範範本
                        </button>
                        <button type="button" className="btn btn-sm btn-ghost" onClick={() => startNewFile('skill')}>
                          套用 SKILL 範本
                        </button>
                      </>
                    ) : null}
                    <CopyButton text={editingFile.content} label="複製全文" />
                    <button type="button" className="btn btn-sm" onClick={() => setPreviewMarkdown(prev => !prev)}>
                      {previewMarkdown ? (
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
                <input
                  className="input mono"
                  required
                  value={editingFile.path}
                  readOnly={readOnly || isFixedSelected}
                  placeholder={
                    target.scope === 'common'
                      ? 'rules/common/example.md、.agents/skills/example/SKILL.md 或其 references/example.md'
                      : 'rules/project/example.md、.agents/skills/example/SKILL.md 或其 references/example.md'
                  }
                  onChange={e => setEditingFile({ ...editingFile, path: e.target.value })}
                />
              </div>

              <div className="rules-editor-body">
                {previewMarkdown ? (
                  <div className="rules-md-preview">
                    <MarkdownView content={editingFile.content} />
                  </div>
                ) : (
                  <textarea
                    key={originalPath ?? 'new-rule-file'}
                    className="textarea rules-textarea"
                    readOnly={readOnly}
                    value={editingFile.content}
                    onChange={e => setEditingFile({ ...editingFile, content: e.target.value })}
                    placeholder="輸入 Markdown 規範內容..."
                  />
                )}
              </div>

              <div className="row-between">
                <div className="row">
                  {!readOnly ? (
                    <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                      <Save size={14} /> {isNewFile ? '建立並儲存' : '儲存修訂'}
                    </button>
                  ) : null}
                  {canResetSingleFile && originalPath ? (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busy}
                      onClick={() => void resetTemplate(originalPath)}
                    >
                      <RotateCcw size={13} /> 還原此檔為內建範本
                    </button>
                  ) : null}
                  {!readOnly && originalPath && !isFixedSelected ? (
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={busy}
                      onClick={() => setConfirmDelete(true)}
                    >
                      <Trash2 size={13} /> 刪除檔案
                    </button>
                  ) : null}
                </div>
                <span className="muted mono" style={{ fontSize: 11.5 }}>
                  {editingFile.content.split('\n').length} 行 · {editingFile.content.length} 字元
                </span>
              </div>
            </form>
          ) : (
            <div className="card">
              <p className="muted" style={{ margin: 0 }}>
                請從左側目錄選擇一個規範檔案，或點擊上方「新增規範檔／新增技能」。
              </p>
            </div>
          )}
        </div>
      ) : (
        <p className="muted" style={{ margin: 0 }}>
          載入規範目錄中...
        </p>
      )}

      {confirmDelete && originalPath ? (
        <div className="modal-backdrop" onClick={() => setConfirmDelete(false)}>
          <div className="modal-card stack" onClick={e => e.stopPropagation()}>
            <h3 style={{ margin: 0 }}>確認刪除規範檔案</h3>
            <p style={{ margin: 0 }}>
              確定要刪除 <code className="mono">{originalPath}</code> 嗎？下次於工作區執行{' '}
              <code className="mono">kn rules apply</code> 時會列出此檔案的刪除差異。
            </p>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={() => setConfirmDelete(false)}>
                取消
              </button>
              <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void saveFile(null)}>
                確認刪除
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {confirmResetAll ? (
        <div className="modal-backdrop" onClick={() => setConfirmResetAll(false)}>
          <div className="modal-card stack" onClick={e => e.stopPropagation()}>
            <h3 style={{ margin: 0 }}>{target.scope === 'common' ? '還原整套內建通用範本' : '重設專案專屬規範'}</h3>
            <p style={{ margin: 0 }}>
              {target.scope === 'common'
                ? '此操作會將此範本類型的所有通用規範檔案覆蓋還原為 KumaNode 內建預設內容（不會更動任何專案倉庫，僅更新伺服器端草稿）。'
                : '此操作會將本專案的專屬規範重設為預設入口檔 rules/project/README.md（不會更動本機硬碟檔案）。'}
            </p>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={() => setConfirmResetAll(false)}>
                取消
              </button>
              <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void resetTemplate()}>
                確認還原
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
