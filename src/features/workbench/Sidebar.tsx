/**
 * @file Left sidebar featuring global navigation, backup warning banner, search and unlimited-depth collapsible node tree.
 */
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  FolderPlus,
  Gamepad2,
  Inbox,
  Plus,
  Settings,
  Wrench,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { KumaNode, Project, ProjectKind } from '../../../shared/domain/node.ts';
import { byPosition, projectKindDescriptions, projectKindNames, projectKinds } from '../../../shared/domain/node.ts';
import { errorMessage } from '../../../shared/error-message.ts';
import {
  type DispatchReadiness,
  buildDispatchReadiness,
  describeNodeDependencies,
  formatReadinessHint,
} from '../../../shared/node-readiness.ts';
import { apiJson } from '../../platform/api-client.ts';
import { navigate, type Route } from '../../router.ts';
import { NodeStatusMark } from '../../shared-ui/NodeStatusMark.tsx';
import { useWorkspace } from '../../state/workspace-context.tsx';

const hideDoneStorageKey = 'kn.sidebar.hideDone';

function readHideDone(): boolean {
  try {
    return localStorage.getItem(hideDoneStorageKey) === '1';
  } catch {
    return false;
  }
}

function writeHideDone(value: boolean) {
  try {
    localStorage.setItem(hideDoneStorageKey, value ? '1' : '0');
  } catch {
    // Storage may be unavailable (private mode); the toggle still works for this page load.
  }
}

export function Sidebar({
  route,
  mobileOpen,
  onCloseMobile,
}: {
  route: Route;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}) {
  const { workspace, notify } = useWorkspace();
  const [search, setSearch] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [hideDone, setHideDone] = useState(readHideDone);
  const [creatingProject, setCreatingProject] = useState(false);
  const [newProjTitle, setNewProjTitle] = useState('');
  const [newProjKind, setNewProjKind] = useState<ProjectKind>('h5-game');
  const [newProjLocalPath, setNewProjLocalPath] = useState('');
  const [newProjRemoteUrl, setNewProjRemoteUrl] = useState('');
  const [quickChildParent, setQuickChildParent] = useState<{ projectId: string; parent: KumaNode } | null>(null);
  const [quickChildTitle, setQuickChildTitle] = useState('');

  const pendingInboxCount = useMemo(() => {
    if (!workspace) return 0;
    const activeProjectIds = new Set(workspace.projects.filter(p => p.lifecycle === 'active').map(p => p.id));
    const activeNodeIds = new Set(
      workspace.nodes.filter(n => n.lifecycle === 'active' && activeProjectIds.has(n.projectId)).map(n => n.id),
    );
    let count = 0;
    for (const p of workspace.proposals) {
      if (!activeNodeIds.has(p.nodeId)) continue;
      const latest = p.versions[p.versions.length - 1];
      if (latest?.state === 'pending') count++;
    }
    for (const g of workspace.progressLogs) {
      if (activeNodeIds.has(g.nodeId) && g.kind === 'blocker' && !g.resolvedAt) count++;
    }
    return count;
  }, [workspace]);

  const pendingByNode = useMemo(() => {
    const map = new Map<string, number>();
    if (!workspace) return map;
    for (const p of workspace.proposals) {
      const latest = p.versions[p.versions.length - 1];
      if (latest?.state === 'pending') map.set(p.nodeId, (map.get(p.nodeId) ?? 0) + 1);
    }
    for (const g of workspace.progressLogs) {
      if (g.kind === 'blocker' && !g.resolvedAt) map.set(g.nodeId, (map.get(g.nodeId) ?? 0) + 1);
    }
    return map;
  }, [workspace]);

  // Mark and tooltip for each not-yet-started node: ready to dispatch, or which prerequisites it still waits for.
  const readinessByNode = useMemo(() => {
    const marks = new Map<string, { readiness: DispatchReadiness; hint: string }>();
    if (!workspace) return marks;
    const byProject = new Map<string, KumaNode[]>();
    for (const n of workspace.nodes) {
      const list = byProject.get(n.projectId) ?? [];
      list.push(n);
      byProject.set(n.projectId, list);
    }
    for (const nodes of byProject.values()) {
      for (const [id, readiness] of buildDispatchReadiness(nodes)) {
        const n = nodes.find(item => item.id === id);
        if (n) marks.set(id, { readiness, hint: formatReadinessHint(describeNodeDependencies(n, nodes)) });
      }
    }
    return marks;
  }, [workspace]);

  const { treeByProject, hiddenDoneCount } = useMemo(() => {
    type ProjectTree = { project: Project; root: KumaNode; childrenMap: Map<string, KumaNode[]> };
    if (!workspace) return { treeByProject: [] as ProjectTree[], hiddenDoneCount: 0 };
    const term = search.trim().toLowerCase();
    let hiddenCount = 0;
    const trees = workspace.projects
      .filter(p => p.lifecycle === 'active')
      .map(project => {
        const allNodes = workspace.nodes.filter(n => n.projectId === project.id && n.lifecycle === 'active');
        const root = allNodes.find(n => n.parentId === null);
        if (!root) return null;
        // Hiding a done node hides its whole subtree; the project root always stays.
        let nodes = allNodes;
        if (hideDone) {
          const allById = new Map(allNodes.map(n => [n.id, n]));
          const hiddenMemo = new Map<string, boolean>();
          const isHidden = (node: KumaNode): boolean => {
            if (node.parentId === null) return false;
            const known = hiddenMemo.get(node.id);
            if (known !== undefined) return known;
            const parent = allById.get(node.parentId);
            const hidden = node.status === 'done' || (parent ? isHidden(parent) : false);
            hiddenMemo.set(node.id, hidden);
            return hidden;
          };
          nodes = allNodes.filter(n => !isHidden(n));
          hiddenCount += allNodes.length - nodes.length;
        }
        const visibleIds = new Set<string>();
        if (term) {
          const byId = new Map(nodes.map(n => [n.id, n]));
          for (const node of nodes) {
            const matches = node.title.toLowerCase().includes(term) || node.shortCode.toLowerCase().includes(term);
            if (!matches) continue;
            let cur: KumaNode | undefined = node;
            while (cur) {
              visibleIds.add(cur.id);
              cur = cur.parentId ? byId.get(cur.parentId) : undefined;
            }
          }
          if (visibleIds.size === 0) return null;
        }
        const childrenMap = new Map<string, KumaNode[]>();
        for (const n of nodes) {
          if (n.parentId === null) continue;
          if (term && !visibleIds.has(n.id)) continue;
          const list = childrenMap.get(n.parentId) ?? [];
          list.push(n);
          childrenMap.set(n.parentId, list);
        }
        for (const list of childrenMap.values()) list.sort(byPosition);
        return { project, root, childrenMap };
      })
      .filter((x): x is ProjectTree => x !== null);
    return { treeByProject: trees, hiddenDoneCount: hiddenCount };
  }, [workspace, search, hideDone]);

  const toggleHideDone = () => {
    setHideDone(prev => {
      writeHideDone(!prev);
      return !prev;
    });
  };

  const toggleCollapse = (nodeId: string) => {
    setCollapsed(prev => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  };

  const handleCreateProject = async () => {
    if (!newProjTitle.trim()) return;
    try {
      const res = await apiJson<{ project: Project; rootNode: KumaNode }>('POST', '/api/projects', {
        title: newProjTitle.trim(),
        kind: newProjKind,
        localPath: newProjLocalPath.trim(),
        remoteUrl: newProjRemoteUrl.trim(),
      });
      setCreatingProject(false);
      setNewProjTitle('');
      setNewProjKind('h5-game');
      setNewProjLocalPath('');
      setNewProjRemoteUrl('');
      notify(`已建立專案「${res.rootNode.title}」`, 'success');
      navigate({ kind: 'node', projectId: res.project.id, nodeId: res.rootNode.id });
      onCloseMobile();
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  const handleCreateChild = async () => {
    if (!quickChildParent || !quickChildTitle.trim()) return;
    try {
      const res = await apiJson<{ node: KumaNode }>('POST', `/api/projects/${quickChildParent.projectId}/nodes`, {
        parentId: quickChildParent.parent.id,
        title: quickChildTitle.trim(),
      });
      setQuickChildParent(null);
      setQuickChildTitle('');
      notify(`已建立節點 ${res.node.shortCode}`, 'success');
      navigate({ kind: 'node', projectId: res.node.projectId, nodeId: res.node.id });
      onCloseMobile();
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  const renderNodeBranch = (projectId: string, node: KumaNode, childrenMap: Map<string, KumaNode[]>, depth: number) => {
    const kids = childrenMap.get(node.id) ?? [];
    const isCollapsed = collapsed.has(node.id) && !search.trim();
    const isActive = route.kind === 'node' && route.projectId === projectId && route.nodeId === node.id;
    const pending = pendingByNode.get(node.id) ?? 0;
    const readinessMark = readinessByNode.get(node.id);

    return (
      <div key={node.id}>
        <div
          className={`tree-row ${isActive ? 'active' : ''}`}
          style={{ paddingLeft: `${6 + depth * 14}px` }}
          onClick={() => {
            navigate({ kind: 'node', projectId, nodeId: node.id });
            onCloseMobile();
          }}
        >
          <button
            type="button"
            className="tree-toggle"
            onClick={e => {
              e.stopPropagation();
              if (kids.length > 0) toggleCollapse(node.id);
            }}
            aria-label="展開或收合"
          >
            {kids.length > 0 ? isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} /> : null}
          </button>
          <NodeStatusMark status={node.status} readiness={readinessMark?.readiness} hint={readinessMark?.hint} />
          <span className="tree-title" title={`${node.title}（${node.shortCode}）`}>
            {node.title}
          </span>
          <span className="tree-code">{node.shortCode}</span>
          {pending > 0 ? <span className="nav-badge">{pending}</span> : null}
          <button
            type="button"
            className="tree-add-btn"
            title={`在「${node.title}」下新增子節點`}
            onClick={e => {
              e.stopPropagation();
              setQuickChildParent({ projectId, parent: node });
              setQuickChildTitle('');
            }}
          >
            <Plus size={13} />
          </button>
        </div>
        {!isCollapsed && kids.map(child => renderNodeBranch(projectId, child, childrenMap, depth + 1))}
      </div>
    );
  };

  return (
    <>
      {mobileOpen ? <div className="drawer-backdrop" onClick={onCloseMobile} /> : null}
      <aside className={`sidebar ${mobileOpen ? 'open' : ''}`}>
        <div className="sidebar-header">
          <div className="brand">
            <img src="/kumanode-icon.svg" alt="KumaNode" />
            <span>KumaNode</span>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => setCreatingProject(true)} title="新建專案">
            <FolderPlus size={14} />
            <span>專案</span>
          </button>
        </div>

        <nav className="sidebar-nav">
          <button
            type="button"
            className={`nav-item ${route.kind === 'tools' ? 'active' : ''}`}
            onClick={() => {
              navigate({ kind: 'tools' });
              onCloseMobile();
            }}
          >
            <Wrench size={15} />
            <span>工具中心</span>
          </button>
          <button
            type="button"
            className={`nav-item ${route.kind === 'inbox' ? 'active' : ''}`}
            onClick={() => {
              navigate({ kind: 'inbox' });
              onCloseMobile();
            }}
          >
            <Inbox size={15} />
            <span>待處理互動</span>
            {pendingInboxCount > 0 ? <span className="nav-badge">{pendingInboxCount}</span> : null}
          </button>
          <button
            type="button"
            className={`nav-item ${route.kind === 'demos' ? 'active' : ''}`}
            onClick={() => {
              navigate({ kind: 'demos' });
              onCloseMobile();
            }}
          >
            <Gamepad2 size={15} />
            <span>Demo 遊樂場</span>
          </button>
          <button
            type="button"
            className={`nav-item ${route.kind === 'rules' ? 'active' : ''}`}
            onClick={() => {
              navigate({ kind: 'rules' });
              onCloseMobile();
            }}
          >
            <BookOpen size={15} />
            <span>專案規範</span>
          </button>
          <button
            type="button"
            className={`nav-item ${route.kind === 'settings' ? 'active' : ''}`}
            onClick={() => {
              navigate({ kind: 'settings' });
              onCloseMobile();
            }}
          >
            <Settings size={15} />
            <span>系統設定</span>
          </button>
        </nav>

        {workspace?.backup.warning ? (
          <button
            type="button"
            className="backup-alert"
            onClick={() => {
              navigate({ kind: 'settings' });
              onCloseMobile();
            }}
          >
            <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{workspace.backup.warning}</span>
          </button>
        ) : null}

        <div className="sidebar-tree-wrap">
          <div className="sidebar-section-bar">
            <span>專案與節點樹</span>
            <span className="row" style={{ gap: 6 }}>
              <button
                type="button"
                className={`tree-filter-toggle ${hideDone ? 'on' : ''}`}
                onClick={toggleHideDone}
                aria-pressed={hideDone}
                title={hideDone ? `已隱藏 ${hiddenDoneCount} 個完成節點，點擊顯示` : '點擊隱藏已完成的節點'}
              >
                {hideDone ? <EyeOff size={12} /> : <Eye size={12} />}
                <span>{hideDone ? `隱藏完成 ${hiddenDoneCount}` : '顯示完成'}</span>
              </button>
              <span>{treeByProject.length}</span>
            </span>
          </div>
          <input
            className="tree-search"
            placeholder="篩選節點短碼或名稱..."
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          {treeByProject.length === 0 ? (
            <p className="muted" style={{ fontSize: 12.5, padding: '6px 4px' }}>
              尚未建立專案，點擊上方「專案」開始。
            </p>
          ) : (
            <div className="stack" style={{ gap: 6 }}>
              {treeByProject.map(({ project, root, childrenMap }) =>
                renderNodeBranch(project.id, root, childrenMap, 0),
              )}
            </div>
          )}
        </div>
      </aside>

      {creatingProject ? (
        <div className="modal-backdrop" onClick={() => setCreatingProject(false)}>
          <div className="modal-card stack" onClick={e => e.stopPropagation()}>
            <h3 style={{ margin: 0 }}>新建專案（自動建立根節點 N-0）</h3>
            <label className="stack" style={{ gap: 4 }}>
              <span className="muted">專案名稱 *</span>
              <input
                className="input"
                placeholder="例如：星際彈珠 H5"
                value={newProjTitle}
                onChange={e => setNewProjTitle(e.target.value)}
                autoFocus
              />
            </label>
            <label className="stack" style={{ gap: 4 }}>
              <span className="muted">專案規範範本</span>
              <select
                className="select"
                value={newProjKind}
                onChange={e => setNewProjKind(e.target.value as ProjectKind)}
              >
                {projectKinds.map(k => (
                  <option key={k} value={k}>
                    {projectKindNames[k]}
                  </option>
                ))}
              </select>
              <span className="muted" style={{ fontSize: 12 }}>
                {projectKindDescriptions[newProjKind]}
              </span>
            </label>
            <label className="stack" style={{ gap: 4 }}>
              <span className="muted">伺服器本機倉庫路徑（選填，用於唯讀 Git 面板與本機專案辨識）</span>
              <input
                className="input mono"
                placeholder="例如：C:\Projects\MyGame"
                value={newProjLocalPath}
                onChange={e => setNewProjLocalPath(e.target.value)}
              />
            </label>
            <label className="stack" style={{ gap: 4 }}>
              <span className="muted">Git 遠端網址（選填，供遠端電腦自動辨識專案）</span>
              <input
                className="input mono"
                placeholder="例如：https://github.com/user/my-game.git"
                value={newProjRemoteUrl}
                onChange={e => setNewProjRemoteUrl(e.target.value)}
              />
            </label>
            <div className="row" style={{ justifyContent: 'flex-end', marginTop: 6 }}>
              <button type="button" className="btn" onClick={() => setCreatingProject(false)}>
                取消
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!newProjTitle.trim()}
                onClick={handleCreateProject}
              >
                建立專案
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {quickChildParent ? (
        <div className="modal-backdrop" onClick={() => setQuickChildParent(null)}>
          <div className="modal-card stack" onClick={e => e.stopPropagation()}>
            <h3 style={{ margin: 0 }}>
              在 {quickChildParent.parent.shortCode}「{quickChildParent.parent.title}」下新增子節點
            </h3>
            <input
              className="input"
              placeholder="輸入子節點標題..."
              value={quickChildTitle}
              onChange={e => setQuickChildTitle(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') void handleCreateChild();
              }}
              autoFocus
            />
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={() => setQuickChildParent(null)}>
                取消
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!quickChildTitle.trim()}
                onClick={handleCreateChild}
              >
                建立節點
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
