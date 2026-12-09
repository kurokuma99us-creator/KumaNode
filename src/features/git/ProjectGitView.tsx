/**
 * @file Read-only Git status & worktree view: always shows CLI-reported sessions/refs; adds read-only
 * `--no-optional-locks` worktrees, recent commits and commit diff when `localPath` is configured.
 */
import { ExternalLink, FileDiff, GitBranch, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { CommitDiffResponse, ProjectGitSnapshot } from '../../../shared/domain/git.ts';
import type { KumaNode, NodeSession, Project } from '../../../shared/domain/node.ts';
import { errorMessage } from '../../../shared/error-message.ts';
import { apiJson } from '../../platform/api-client.ts';
import { navigate } from '../../router.ts';
import { useWorkspace } from '../../state/workspace-context.tsx';

export function ProjectGitView({
  project,
  nodes,
  sessions,
}: {
  project: Project;
  nodes: KumaNode[];
  sessions: NodeSession[];
}) {
  const { notify } = useWorkspace();
  const [snapshot, setSnapshot] = useState<ProjectGitSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedDiff, setSelectedDiff] = useState<CommitDiffResponse | null>(null);

  const loadGit = useCallback(async () => {
    setLoading(true);
    try {
      const snap = await apiJson<ProjectGitSnapshot>('GET', `/api/projects/${project.id}/git`);
      setSnapshot(snap);
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [project.id, notify]);

  useEffect(() => {
    void loadGit();
    if (!project.localPath) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void loadGit();
    }, 15_000);
    return () => clearInterval(timer);
  }, [loadGit, project.localPath]);

  const openDiff = async (sha: string) => {
    try {
      const diff = await apiJson<CommitDiffResponse>('GET', `/api/projects/${project.id}/git/commits/${sha}`);
      setSelectedDiff(diff);
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  const nodeByCode = new Map(nodes.map(n => [n.shortCode.toUpperCase(), n]));
  const nodeById = new Map(nodes.map(n => [n.id, n]));

  return (
    <div className="stack" style={{ gap: 14 }}>
      {/* Always available: CLI-reported activity */}
      <div className="panel stack">
        <div className="panel-header" style={{ marginBottom: 4 }}>
          <h3 className="panel-title">
            <GitBranch size={15} />
            <span>CLI 回報的活躍分支與會話</span>
          </h3>
          <button type="button" className="btn btn-sm" onClick={loadGit} disabled={loading}>
            <RefreshCw size={13} /> 重新整理
          </button>
        </div>
        {sessions.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            尚未收到外部 <code className="mono">kn</code> 回報的分支或工作區紀錄。
          </p>
        ) : (
          <div className="stack" style={{ gap: 6 }}>
            {sessions.map(sess => {
              const node = nodeById.get(sess.nodeId);
              return (
                <div key={sess.id} className="row-between card">
                  <div className="row">
                    {node ? (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => navigate({ kind: 'node', projectId: project.id, nodeId: node.id })}
                      >
                        {node.title}
                      </button>
                    ) : null}
                    <span className="badge">{sess.client}</span>
                    {sess.branch ? <span className="badge mono">{sess.branch}</span> : null}
                    <span className="mono muted" style={{ fontSize: 12 }}>
                      {sess.cwd}
                    </span>
                  </div>
                  <span className="muted" style={{ fontSize: 12 }}>
                    {new Date(sess.lastSeenAt).toLocaleString()}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Read-only localPath inspection */}
      {!snapshot?.hasLocalPath ? (
        <div className="panel muted">
          此專案未在伺服器端登記本機倉庫路徑（<code className="mono">localPath</code>），因此不執行本機 Git 讀取；僅顯示{' '}
          <code className="mono">kn</code> 回報資訊。如需唯讀檢視 Worktree 與 Commit
          Diff，可在「專案設定」填入本機路徑。
        </div>
      ) : snapshot.error ? (
        <div className="panel" style={{ color: 'var(--danger)' }}>
          {snapshot.error}（路徑：<code className="mono">{snapshot.localPath}</code>）
        </div>
      ) : (
        <>
          <div className="panel stack">
            <div className="panel-header" style={{ marginBottom: 4 }}>
              <h3 className="panel-title">
                <span>本機唯讀 Worktree 一覽（整合分支：{snapshot.integrationBranch}）</span>
              </h3>
              <span className="badge mono">HEAD {snapshot.integrationHead.slice(0, 7) || '-'}</span>
            </div>
            <div className="stack" style={{ gap: 8 }}>
              {snapshot.worktrees.map(wt => (
                <div key={wt.path} className="card stack" style={{ gap: 6 }}>
                  <div className="row-between">
                    <div className="row">
                      <span className="badge mono">{wt.branch}</span>
                      {wt.isMain ? <span className="badge">主檢出</span> : <span className="badge">Worktree</span>}
                      {wt.dirtyCount > 0 ? <span className="badge review">{wt.dirtyCount} 變更未提交</span> : null}
                      {wt.ahead > 0 ? <span className="badge doing">領先 +{wt.ahead}</span> : null}
                      {wt.behind > 0 ? <span className="badge">落後 -{wt.behind}</span> : null}
                      {wt.rebasing ? <span className="badge blocked">Rebase 中</span> : null}
                      {wt.merging ? <span className="badge blocked">Merge 中</span> : null}
                    </div>
                    <div className="row">
                      {wt.matchedShortCodes.map(code => {
                        const matchedNode = nodeByCode.get(code.toUpperCase());
                        return matchedNode ? (
                          <button
                            key={code}
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => navigate({ kind: 'node', projectId: project.id, nodeId: matchedNode.id })}
                          >
                            {matchedNode.title}
                          </button>
                        ) : (
                          <span key={code} className="badge mono">
                            {code}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                  <div className="mono muted" style={{ fontSize: 12 }}>
                    {wt.path} · {wt.head.slice(0, 10)}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="panel stack">
            <h3 className="panel-title">最近 Commit 紀錄（唯讀，每 15 秒自動更新）</h3>
            <div className="stack" style={{ gap: 6 }}>
              {snapshot.commits.map(c => (
                <div key={c.sha} className="row-between card">
                  <div className="row" style={{ flex: 1, minWidth: 0 }}>
                    <code className="badge mono">{c.shortSha}</code>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.subject}</span>
                    {c.matchedShortCodes.map(code => {
                      const matchedNode = nodeByCode.get(code.toUpperCase());
                      return matchedNode ? (
                        <button
                          key={code}
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => navigate({ kind: 'node', projectId: project.id, nodeId: matchedNode.id })}
                        >
                          {matchedNode.title}
                        </button>
                      ) : null;
                    })}
                  </div>
                  <div className="row">
                    <span className="muted" style={{ fontSize: 12 }}>
                      {c.author}
                    </span>
                    <button type="button" className="btn btn-sm" onClick={() => openDiff(c.sha)}>
                      <FileDiff size={13} /> Diff
                    </button>
                    {c.url ? (
                      <a className="btn btn-sm" href={c.url} target="_blank" rel="noreferrer">
                        <ExternalLink size={13} />
                      </a>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {selectedDiff ? (
        <div className="modal-backdrop" onClick={() => setSelectedDiff(null)}>
          <div className="modal-card stack" style={{ maxWidth: 920 }} onClick={e => e.stopPropagation()}>
            <div className="row-between">
              <div>
                <h3 style={{ margin: 0 }}>
                  <code className="mono">{selectedDiff.sha.slice(0, 10)}</code> · {selectedDiff.subject}
                </h3>
                <div className="muted" style={{ fontSize: 12 }}>
                  {selectedDiff.author} · {new Date(selectedDiff.time).toLocaleString()}
                </div>
              </div>
              <button type="button" className="btn btn-sm" onClick={() => setSelectedDiff(null)}>
                關閉
              </button>
            </div>
            {selectedDiff.stat ? (
              <pre className="diff-view" style={{ maxHeight: 140 }}>
                {selectedDiff.stat}
              </pre>
            ) : null}
            <pre className="diff-view">{selectedDiff.diff || '（無文字差異）'}</pre>
          </div>
        </div>
      ) : null}
    </div>
  );
}
