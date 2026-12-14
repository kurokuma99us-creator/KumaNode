/**
 * @file Unified Node page rendered identically for `N-0` project root nodes and arbitrary-depth child nodes.
 * Root nodes expose project-level tabs (Overview, Board, Demo, Git, Rules, Audit, Settings) on top of the exact same
 * node detail surface.
 */
import {
  Activity,
  BookOpen,
  Edit3,
  Gamepad2,
  GitBranch,
  LayoutGrid,
  Move,
  Paperclip,
  Plus,
  Settings,
  Terminal,
  Trash2,
  Upload,
  Users,
  Wrench,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatAgentStartCommand, formatFullNodeSnapshot } from '../../../shared/copy-format.ts';
import type { KumaNode, NodeKind, NodeStatus } from '../../../shared/domain/node.ts';
import { byPosition, nodeKindNames, nodeStatuses, nodeStatusNames } from '../../../shared/domain/node.ts';
import { errorMessage } from '../../../shared/error-message.ts';
import { buildDispatchReadiness, describeNodeDependencies } from '../../../shared/node-readiness.ts';
import { checkProjectReadme, formatProjectReadmeGaps } from '../../../shared/project-readme-check.ts';
import type { ProjectRulesResponse } from '../../../shared/domain/rules.ts';
import { apiJson, apiUpload } from '../../platform/api-client.ts';
import { navigate, type ProjectRootTab } from '../../router.ts';
import { CopyButton } from '../../shared-ui/CopyButton.tsx';
import { MarkdownView } from '../../shared-ui/MarkdownView.tsx';
import { NodeStatusMark } from '../../shared-ui/NodeStatusMark.tsx';
import { type MediaItem, mediaKind, useMediaViewer } from '../../shared-ui/MediaViewer.tsx';
import { useWorkspace } from '../../state/workspace-context.tsx';
import { ProjectDemoView } from '../demos/ProjectDemoView.tsx';
import { ProjectGitView } from '../git/ProjectGitView.tsx';
import { RulesView } from '../rules/RulesView.tsx';
import { AuditView } from '../settings/AuditView.tsx';
import { ProjectSettingsView } from '../settings/ProjectSettingsView.tsx';
import { ProjectToolsView } from '../tools/ProjectToolsView.tsx';
import { DependencySection } from './DependencySection.tsx';
import { initialNodeSectionTab, type NodeSectionTab, NodeSectionTabs } from './NodeSectionTabs.tsx';
import { ProgressSection } from './ProgressSection.tsx';
import { ProjectBoardView } from './ProjectBoardView.tsx';
import { ProposalSection } from './ProposalSection.tsx';

export function NodeView({
  projectId,
  nodeId,
  activeTab = 'overview',
}: {
  projectId: string;
  nodeId: string;
  activeTab?: ProjectRootTab;
}) {
  const { workspace, auth, notify } = useWorkspace();
  const [editingDetails, setEditingDetails] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftDetails, setDraftDetails] = useState('');
  const [draftRefs, setDraftRefs] = useState('');
  const [draftLabels, setDraftLabels] = useState('');
  const [draftExecutor, setDraftExecutor] = useState('');
  const [newChildTitle, setNewChildTitle] = useState('');
  const [movingParent, setMovingParent] = useState(false);
  const [moveTargetRef, setMoveTargetRef] = useState('');
  const [nodeTab, setNodeTab] = useState<NodeSectionTab>('info');
  const { open: openViewer, viewer } = useMediaViewer();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const project = workspace?.projects.find(p => p.id === projectId);
  const projectNodes = useMemo(
    () => (workspace ? workspace.nodes.filter(n => n.projectId === projectId) : []),
    [workspace, projectId],
  );
  const node = projectNodes.find(n => n.id === nodeId);
  const rootNode = projectNodes.find(n => n.parentId === null);

  // Project home: advisory list of project README sections a new session relies on but that are missing or blank.
  const viewingRoot = node?.parentId === null;
  const [readmeGaps, setReadmeGaps] = useState('');
  useEffect(() => {
    if (!viewingRoot) return;
    let cancelled = false;
    apiJson<ProjectRulesResponse>('GET', `/api/projects/${projectId}/rules`)
      .then(res => {
        const readme = res.project.files.find(f => f.path === 'rules/project/README.md');
        if (!cancelled) setReadmeGaps(formatProjectReadmeGaps(checkProjectReadme(readme?.content)));
      })
      .catch(() => {
        if (!cancelled) setReadmeGaps('');
      });
    return () => {
      cancelled = true;
    };
  }, [viewingRoot, projectId]);

  const ancestors = useMemo(() => {
    if (!node) return [] as KumaNode[];
    const byId = new Map(projectNodes.map(n => [n.id, n]));
    const list: KumaNode[] = [];
    let cur = node.parentId ? byId.get(node.parentId) : undefined;
    while (cur) {
      list.unshift(cur);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    return list;
  }, [node, projectNodes]);

  const children = useMemo(
    () => (node ? projectNodes.filter(n => n.parentId === node.id && n.lifecycle === 'active').sort(byPosition) : []),
    [node, projectNodes],
  );

  const subtreeRollup = useMemo(() => {
    if (!node) return { total: 0, done: 0 };
    const queue = [...children];
    let total = 0;
    let done = 0;
    while (queue.length > 0) {
      const cur = queue.shift();
      if (!cur) continue;
      total++;
      if (cur.status === 'done') done++;
      for (const next of projectNodes) {
        if (next.parentId === cur.id && next.lifecycle === 'active') queue.push(next);
      }
    }
    return { total, done };
  }, [node, children, projectNodes]);

  const readinessById = useMemo(() => buildDispatchReadiness(projectNodes), [projectNodes]);
  const dependencyOverview = useMemo(
    () => (node ? describeNodeDependencies(node, projectNodes) : null),
    [node, projectNodes],
  );

  const nodeProposals = useMemo(
    () => (workspace && node ? workspace.proposals.filter(p => p.nodeId === node.id) : []),
    [workspace, node],
  );
  const [syncedProposalKey, setSyncedProposalKey] = useState('');
  const proposalSyncKey = workspace && node ? node.id : '';
  if (proposalSyncKey && proposalSyncKey !== syncedProposalKey) {
    setSyncedProposalKey(proposalSyncKey);
    setNodeTab(initialNodeSectionTab(nodeProposals));
  }
  const nodeProgress = useMemo(
    () => (workspace && node ? workspace.progressLogs.filter(g => g.nodeId === node.id) : []),
    [workspace, node],
  );
  const nodeSessions = useMemo(
    () => (workspace && node ? workspace.sessions.filter(s => s.nodeId === node.id) : []),
    [workspace, node],
  );
  const memberNameById = useMemo(
    () => new Map((workspace?.members ?? []).map(m => [m.id, m.name])),
    [workspace?.members],
  );

  if (!project || !node || !rootNode || !workspace || !dependencyOverview) {
    return (
      <div className="page-inner">
        <div className="panel">找不到該節點或專案。</div>
      </div>
    );
  }

  const isRoot = node.parentId === null;
  const isTrueLoopback = Boolean(auth?.isTrueLoopback);
  const dataDirectory = workspace.dataDirectory;
  const resolveAssetAbsPath = (storagePath: string) =>
    `${dataDirectory.replace(/[\\/]+$/, '')}/${storagePath}`.replace(/\\/g, '/');

  const agentStartText = formatAgentStartCommand(node, rootNode.title);
  const fullSnapshotText = formatFullNodeSnapshot({
    projectTitle: rootNode.title,
    node,
    ancestors,
    children,
    proposals: nodeProposals,
    progress: nodeProgress,
    resolveAssetPath: isTrueLoopback && dataDirectory ? resolveAssetAbsPath : undefined,
  });

  const beginEdit = () => {
    setDraftTitle(node.title);
    setDraftDetails(node.details);
    setDraftRefs(node.references.join('\n'));
    setDraftLabels(node.labels.join('、'));
    setDraftExecutor(node.executor);
    setEditingDetails(true);
  };

  const saveEdit = async () => {
    try {
      await apiJson('PATCH', `/api/projects/${projectId}/nodes/${node.id}`, {
        revision: node.revision,
        title: draftTitle.trim() || node.title,
        details: draftDetails,
        references: draftRefs
          .split(/\r?\n/)
          .map(s => s.trim())
          .filter(Boolean),
        labels: draftLabels
          .split(/[、,，]/)
          .map(s => s.trim())
          .filter(Boolean),
        executor: draftExecutor.trim(),
      });
      setEditingDetails(false);
      notify('已儲存節點內容', 'success');
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  const changeKind = async (kind: NodeKind) => {
    try {
      await apiJson('PATCH', `/api/projects/${projectId}/nodes/${node.id}`, { revision: node.revision, kind });
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  const changeStatus = async (status: NodeStatus) => {
    try {
      await apiJson('PATCH', `/api/projects/${projectId}/nodes/${node.id}`, {
        revision: node.revision,
        status,
      });
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  const createChild = async () => {
    if (!newChildTitle.trim()) return;
    try {
      const res = await apiJson<{ node: KumaNode }>('POST', `/api/projects/${projectId}/nodes`, {
        parentId: node.id,
        title: newChildTitle.trim(),
      });
      setNewChildTitle('');
      notify(`已建立子節點「${res.node.title}」`, 'success');
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    for (const file of Array.from(files)) {
      try {
        const form = new FormData();
        form.append('file', file);
        await apiUpload(`/api/projects/${projectId}/nodes/${node.id}/attachments`, form);
        notify(`已上傳「${file.name}」`, 'success');
      } catch (err) {
        notify(errorMessage(err), 'error');
      }
    }
  };

  const removeAttachment = async (attachmentId: string) => {
    try {
      await apiJson('DELETE', `/api/projects/${projectId}/nodes/${node.id}/attachments/${attachmentId}`);
      notify('已移除附件', 'success');
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  /** Swaps a child with its previous/next active sibling. Server positions count archived siblings too. */
  const handleReorder = async (child: KumaNode, direction: -1 | 1) => {
    const idx = children.findIndex(c => c.id === child.id);
    const neighbor = children[idx + direction];
    if (!neighbor) return;
    const others = projectNodes
      .filter(n => n.parentId === child.parentId && n.id !== child.id)
      .sort(byPosition)
      .map(n => n.id);
    const neighborIdx = others.indexOf(neighbor.id);
    const position = direction === -1 ? neighborIdx : neighborIdx + 1;
    try {
      await apiJson('POST', `/api/projects/${projectId}/nodes/${child.id}/move`, {
        parentRef: child.parentId,
        position,
      });
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  const handleMove = async () => {
    if (!moveTargetRef) return;
    try {
      await apiJson('POST', `/api/projects/${projectId}/nodes/${node.id}/move`, { parentRef: moveTargetRef });
      setMovingParent(false);
      notify('已移動節點', 'success');
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  const handleDeleteNode = async () => {
    if (!window.confirm(`確定要永久刪除「${node.title}」及其所有子節點嗎？`)) return;
    try {
      const parentId = node.parentId ?? rootNode.id;
      await apiJson('DELETE', `/api/projects/${projectId}/nodes/${node.id}`);
      notify('已刪除節點', 'success');
      navigate({ kind: 'node', projectId, nodeId: parentId });
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  const nodeMedia = [...node.images, ...node.attachments];
  const nodeMediaItems: MediaItem[] = nodeMedia.map(att => ({
    url: `/api/assets/file?path=${encodeURIComponent(att.storagePath)}&name=${encodeURIComponent(att.name)}`,
    name: att.name,
    mime: att.mime,
    size: att.size,
  }));

  const showProjectSubTab = isRoot || activeTab === 'demo';
  const currentTab: ProjectRootTab = showProjectSubTab ? activeTab : 'overview';

  return (
    <div className="page-inner">
      {/* Breadcrumb + Header */}
      <div className="stack" style={{ gap: 10 }}>
        <div className="row muted" style={{ fontSize: 12.5 }}>
          {ancestors.map(anc => (
            <span key={anc.id} className="row" style={{ gap: 5 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ padding: '2px 5px' }}
                onClick={() => navigate({ kind: 'node', projectId, nodeId: anc.id })}
              >
                {anc.title}
              </button>
              <span>/</span>
            </span>
          ))}
          <span style={{ color: 'var(--text)' }}>{node.title}</span>
        </div>

        <div className="row-between">
          <div className="row" style={{ gap: 10 }}>
            <h2 style={{ margin: 0 }}>{node.title}</h2>
            <span className="node-code" style={{ fontSize: 12 }}>
              {node.shortCode}
            </span>
            {isRoot ? (
              <span className="badge kind-tag">{nodeKindNames.project}</span>
            ) : (
              <select
                className="select"
                style={{ width: 'auto', padding: '4px 10px' }}
                value={node.kind}
                title="節點類型：管理類要等子節點全部完成才能交付；任務交付通過即完成"
                onChange={e => changeKind(e.target.value as NodeKind)}
              >
                {(['group', 'task'] as const).map(k => (
                  <option key={k} value={k}>
                    {nodeKindNames[k]}
                  </option>
                ))}
              </select>
            )}
            {node.labels.map(label => (
              <span key={label} className="badge kind-tag">
                {label}
              </span>
            ))}
            {node.kind === 'task' && node.executor ? (
              <span className="badge kind-tag">執行者：{node.executor}</span>
            ) : null}
            <select
              className="select"
              style={{ width: 'auto', padding: '4px 10px' }}
              value={node.status}
              onChange={e => changeStatus(e.target.value as NodeStatus)}
            >
              {nodeStatuses.map(st => (
                <option key={st} value={st}>
                  {nodeStatusNames[st]}
                </option>
              ))}
            </select>
            {subtreeRollup.total > 0 ? (
              <span className="badge">
                子節點 {subtreeRollup.done}/{subtreeRollup.total}
              </span>
            ) : null}
          </div>

          <div className="row">
            <CopyButton
              text={agentStartText}
              label="複製 Agent 入口"
              variant="primary"
              size="md"
              toastMessage={`已複製「${node.title}」的派工訊息`}
            />
            <CopyButton text={fullSnapshotText} label="複製完整節點" size="md" />
            {!isRoot ? (
              <>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setMoveTargetRef(rootNode.shortCode);
                    setMovingParent(true);
                  }}
                >
                  <Move size={13} /> 移動
                </button>
                <button type="button" className="btn btn-sm btn-danger" onClick={handleDeleteNode}>
                  <Trash2 size={13} />
                </button>
              </>
            ) : null}
          </div>
        </div>

        {isRoot && readmeGaps ? (
          <div className="muted" style={{ fontSize: 12.5, color: 'var(--warn)' }}>
            專案規範{readmeGaps}。新會話開工時會讀這些段落，見通用規範「專案記憶與收尾」。
          </div>
        ) : null}

        {isRoot ? (
          <div className="tabs">
            {(
              [
                ['overview', '節點詳情', Terminal],
                ['board', '樹狀看板', LayoutGrid],
                ['demo', 'H5 Demo', Gamepad2],
                ['tools', '工具', Wrench],
                ['git', 'Git 觀測', GitBranch],
                ['rules', '專案規範', BookOpen],
                ['audit', '活動紀錄', Activity],
                ['settings', '專案設定', Settings],
              ] as const
            ).map(([tabKey, label, Icon]) => (
              <button
                key={tabKey}
                type="button"
                className={`tab-btn ${currentTab === tabKey ? 'active' : ''}`}
                onClick={() => navigate({ kind: 'node', projectId, nodeId: rootNode.id, tab: tabKey })}
              >
                <Icon size={14} />
                <span>{label}</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {currentTab === 'board' ? (
        <ProjectBoardView projectId={projectId} nodes={projectNodes} />
      ) : currentTab === 'demo' ? (
        <ProjectDemoView project={project} />
      ) : currentTab === 'tools' ? (
        <ProjectToolsView project={project} />
      ) : currentTab === 'git' ? (
        <ProjectGitView
          project={project}
          nodes={projectNodes}
          sessions={workspace.sessions.filter(s => s.projectId === projectId)}
        />
      ) : currentTab === 'rules' ? (
        <RulesView projectId={projectId} />
      ) : currentTab === 'audit' ? (
        <AuditView projectId={projectId} />
      ) : currentTab === 'settings' ? (
        <ProjectSettingsView project={project} rootTitle={rootNode.title} />
      ) : (
        /* Unified Node Overview Surface (100% identical for N-0 and every descendant) */
        <div className="stack" style={{ gap: 16 }}>
          <NodeSectionTabs
            active={nodeTab}
            onChange={setNodeTab}
            node={node}
            proposals={nodeProposals}
            progress={nodeProgress}
            childCount={children.length}
          />

          {nodeTab === 'info' ? (
            <>
              {/* Dependencies come first: they decide whether the node can be dispatched at all. */}
              {!isRoot ? (
                <DependencySection
                  projectId={projectId}
                  node={node}
                  overview={dependencyOverview}
                  readinessById={readinessById}
                />
              ) : null}

              {/* Details & References */}
              <div className="panel stack">
                <div className="panel-header" style={{ marginBottom: 4 }}>
                  <h3 className="panel-title">節點說明與參考</h3>
                  <div className="row">
                    <CopyButton text={node.details || node.title} label="複製說明" />
                    {!editingDetails ? (
                      <button type="button" className="btn btn-sm" onClick={beginEdit}>
                        <Edit3 size={13} /> 編輯
                      </button>
                    ) : null}
                  </div>
                </div>

                {editingDetails ? (
                  <div className="stack">
                    <input
                      className="input"
                      value={draftTitle}
                      onChange={e => setDraftTitle(e.target.value)}
                      placeholder="節點標題"
                    />
                    <textarea
                      className="textarea"
                      style={{ minHeight: 160 }}
                      value={draftDetails}
                      onChange={e => setDraftDetails(e.target.value)}
                      placeholder="撰寫任務需求、設計規範或背景說明（支援 Markdown）..."
                    />
                    <textarea
                      className="textarea"
                      style={{ minHeight: 72 }}
                      value={draftRefs}
                      onChange={e => setDraftRefs(e.target.value)}
                      placeholder="參考路徑或連結（每行一筆）"
                    />
                    <div className="row">
                      <input
                        className="input"
                        style={{ flex: 1 }}
                        value={draftLabels}
                        onChange={e => setDraftLabels(e.target.value)}
                        placeholder="標籤（以頓號分隔，例如：里程碑、長期）"
                      />
                      {node.kind === 'task' ? (
                        <input
                          className="input"
                          style={{ flex: 1 }}
                          value={draftExecutor}
                          onChange={e => setDraftExecutor(e.target.value)}
                          placeholder="執行者（例如 Codex、Claude、任何會話）"
                        />
                      ) : null}
                    </div>
                    <div className="row" style={{ justifyContent: 'flex-end' }}>
                      <button type="button" className="btn" onClick={() => setEditingDetails(false)}>
                        取消
                      </button>
                      <button type="button" className="btn btn-primary" onClick={saveEdit}>
                        儲存
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <MarkdownView content={node.details} />
                    {node.references.length > 0 ? (
                      <div className="stack" style={{ gap: 5, marginTop: 6 }}>
                        <span className="muted" style={{ fontSize: 12 }}>
                          參考資料
                        </span>
                        {node.references.map((ref, i) => (
                          <div key={i} className="row-between card" style={{ padding: '6px 10px' }}>
                            <span className="mono" style={{ fontSize: 12.5 }}>
                              {ref}
                            </span>
                            <CopyButton text={ref} />
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </>
                )}
              </div>

              {/* Attachments & Images */}
              <div
                className="panel stack"
                onPaste={e => {
                  if (e.clipboardData.files.length > 0) void handleUploadFiles(e.clipboardData.files);
                }}
              >
                <div className="panel-header" style={{ marginBottom: 4 }}>
                  <h3 className="panel-title">
                    <Paperclip size={15} />
                    <span>附件與圖片</span>
                    <span className="badge">{node.images.length + node.attachments.length}</span>
                  </h3>
                  <div className="row">
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      style={{ display: 'none' }}
                      onChange={e => {
                        void handleUploadFiles(e.target.files);
                        e.target.value = '';
                      }}
                    />
                    <button type="button" className="btn btn-sm" onClick={() => fileInputRef.current?.click()}>
                      <Upload size={13} /> 上傳檔案（或直接貼上圖片）
                    </button>
                  </div>
                </div>

                {node.images.length + node.attachments.length === 0 ? (
                  <p className="muted" style={{ margin: 0 }}>
                    尚無附件或圖片。
                  </p>
                ) : (
                  <div className="media-grid">
                    {nodeMedia.map((att, i) => {
                      const url = `/api/assets/file?path=${encodeURIComponent(att.storagePath)}&name=${encodeURIComponent(att.name)}`;
                      const kind = mediaKind(att);
                      return (
                        <div key={att.id} className="card stack" style={{ gap: 8 }}>
                          {kind === 'image' || kind === 'video' ? (
                            <button
                              type="button"
                              className={
                                kind === 'video' ? 'media-thumb-button media-thumb-video' : 'media-thumb-button'
                              }
                              onClick={() => openViewer(nodeMediaItems, i)}
                              title="在頁面內查看（←/→ 翻頁）"
                            >
                              {kind === 'video' ? (
                                <video className="media-thumb" src={url} preload="metadata" muted />
                              ) : (
                                <img className="media-thumb" src={url} alt={att.name} />
                              )}
                            </button>
                          ) : null}
                          <div style={{ fontSize: 12.5, wordBreak: 'break-all' }}>
                            <button type="button" className="link-button" onClick={() => openViewer(nodeMediaItems, i)}>
                              {att.name}
                            </button>
                            <div className="muted" style={{ fontSize: 11.5 }}>
                              {Math.max(1, Math.round(att.size / 1024))} KB
                            </div>
                          </div>
                          <div className="row-between">
                            {isTrueLoopback && dataDirectory ? (
                              <CopyButton
                                text={resolveAssetAbsPath(att.storagePath)}
                                label="複製絕對路徑"
                                toastMessage="已複製附件本機絕對路徑"
                              />
                            ) : (
                              <CopyButton
                                text={`kn node show ${node.shortCode}`}
                                label="由 kn node show 取得"
                                toastMessage="已複製取得附件本機快取路徑的指令"
                              />
                            )}
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              onClick={() => removeAttachment(att.id)}
                              title="移除附件"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          ) : nodeTab === 'progress' ? (
            <ProgressSection node={node} logs={nodeProgress} />
          ) : nodeTab === 'children' ? (
            <div className="grid-2">
              <div className="panel stack">
                <h3 className="panel-title">
                  <Users size={15} />
                  <span>誰在做（會話指標與 Git 關聯）</span>
                </h3>
                {nodeSessions.length === 0 && node.gitRefs.length === 0 ? (
                  <p className="muted" style={{ margin: 0 }}>
                    尚未有外部 Agent 呼叫 <code className="mono">kn node start {node.shortCode}</code>。
                  </p>
                ) : (
                  <div className="stack" style={{ gap: 8 }}>
                    {nodeSessions.map(sess => (
                      <div key={sess.id} className="card stack" style={{ gap: 4 }}>
                        <div className="row-between">
                          <span className="row">
                            <strong>{memberNameById.get(sess.memberId) ?? sess.memberId}</strong>
                            <span className="badge">{sess.client}</span>
                            {sess.branch ? <span className="badge mono">{sess.branch}</span> : null}
                          </span>
                          <span className="muted" style={{ fontSize: 11.5 }}>
                            {new Date(sess.lastSeenAt).toLocaleString()}
                          </span>
                        </div>
                        {sess.cwd ? (
                          <div className="row-between">
                            <span className="mono muted" style={{ fontSize: 12, wordBreak: 'break-all' }}>
                              {sess.cwd}
                            </span>
                            <CopyButton text={sess.cwd} />
                          </div>
                        ) : null}
                        {sess.resumeHint ? (
                          <div className="row-between">
                            <code className="mono" style={{ fontSize: 12 }}>
                              {sess.resumeHint}
                            </code>
                            <CopyButton text={sess.resumeHint} label="接續指令" />
                          </div>
                        ) : null}
                      </div>
                    ))}
                    {node.gitRefs.length > 0 ? (
                      <div className="row" style={{ gap: 6 }}>
                        {node.gitRefs.map((ref, idx) => (
                          <span key={idx} className="badge mono" title={`來源：${ref.source}`}>
                            {ref.kind}: {ref.value}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                )}
              </div>

              <div className="panel stack">
                <div className="panel-header" style={{ marginBottom: 4 }}>
                  <h3 className="panel-title">
                    <span>子節點</span>
                    <span className="badge">{children.length}</span>
                  </h3>
                </div>
                <div className="row">
                  <input
                    className="input"
                    style={{ flex: 1 }}
                    placeholder={`在「${node.title}」下快速新增子節點...`}
                    value={newChildTitle}
                    onChange={e => setNewChildTitle(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') void createChild();
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={!newChildTitle.trim()}
                    onClick={createChild}
                  >
                    <Plus size={14} /> 新增
                  </button>
                </div>
                {children.length === 0 ? (
                  <p className="muted" style={{ margin: 0 }}>
                    目前沒有子節點（可往下無限拆分子層級）。
                  </p>
                ) : (
                  <div className="stack" style={{ gap: 6 }}>
                    {children.map((child, childIdx) => (
                      <div
                        key={child.id}
                        className="row-between card card-hover"
                        style={{ cursor: 'pointer', padding: '8px 10px' }}
                        onClick={() => navigate({ kind: 'node', projectId, nodeId: child.id })}
                      >
                        <span className="row">
                          <NodeStatusMark status={child.status} readiness={readinessById.get(child.id)} />
                          <span>{child.title}</span>
                          <span className="node-code">{child.shortCode}</span>
                          <span className="muted" style={{ fontSize: 11.5 }}>
                            {child.labels.length ? child.labels.join('、') : nodeKindNames[child.kind]}
                          </span>
                        </span>
                        <span className="row" style={{ gap: 6 }}>
                          <span className={`badge ${child.status}`}>{nodeStatusNames[child.status]}</span>
                          <span className="reorder-buttons">
                            <button
                              type="button"
                              className="btn btn-ghost btn-xs"
                              title="上移"
                              aria-label={`上移「${child.title}」`}
                              disabled={childIdx === 0}
                              onClick={e => {
                                e.stopPropagation();
                                void handleReorder(child, -1);
                              }}
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-xs"
                              title="下移"
                              aria-label={`下移「${child.title}」`}
                              disabled={childIdx === children.length - 1}
                              onClick={e => {
                                e.stopPropagation();
                                void handleReorder(child, 1);
                              }}
                            >
                              ↓
                            </button>
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <ProposalSection
              project={project}
              node={node}
              kind={nodeTab}
              proposals={nodeProposals}
              memberNameById={memberNameById}
              isTrueLoopback={isTrueLoopback}
              dataDirectory={dataDirectory}
            />
          )}
        </div>
      )}

      {movingParent ? (
        <div className="modal-backdrop" onClick={() => setMovingParent(false)}>
          <div className="modal-card stack" onClick={e => e.stopPropagation()}>
            <h3 style={{ margin: 0 }}>移動「{node.title}」</h3>
            <label className="stack" style={{ gap: 4 }}>
              <span className="muted">選擇新的父節點</span>
              <select className="select" value={moveTargetRef} onChange={e => setMoveTargetRef(e.target.value)}>
                {projectNodes
                  .filter(n => n.lifecycle === 'active' && n.id !== node.id)
                  .map(candidate => (
                    <option key={candidate.id} value={candidate.shortCode}>
                      {candidate.title}（{candidate.shortCode}）
                    </option>
                  ))}
              </select>
            </label>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={() => setMovingParent(false)}>
                取消
              </button>
              <button type="button" className="btn btn-primary" onClick={handleMove}>
                確認移動
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {viewer}
    </div>
  );
}
