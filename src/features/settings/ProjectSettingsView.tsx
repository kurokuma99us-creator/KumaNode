/**
 * @file Per-project settings editor (`localPath`, `remoteUrl`, `integrationBranch`, `commitUrlTemplate`, `demoPort`)
 * and owner project deletion.
 */
import { Save, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Project, ProjectKind } from '../../../shared/domain/node.ts';
import { projectKindDescriptions, projectKindNames, projectKinds } from '../../../shared/domain/node.ts';
import { errorMessage } from '../../../shared/error-message.ts';
import { apiJson } from '../../platform/api-client.ts';
import { navigate } from '../../router.ts';
import { useWorkspace } from '../../state/workspace-context.tsx';

export function ProjectSettingsView({ project, rootTitle }: { project: Project; rootTitle: string }) {
  const { auth, notify } = useWorkspace();
  const [kind, setKind] = useState<ProjectKind>(project.kind);
  const [localPath, setLocalPath] = useState(project.localPath);
  const [remoteUrl, setRemoteUrl] = useState(project.remoteUrl);
  const [integrationBranch, setIntegrationBranch] = useState(project.integrationBranch);
  const [commitUrlTemplate, setCommitUrlTemplate] = useState(project.commitUrlTemplate);
  const [demoPort, setDemoPort] = useState(project.demoPort);

  useEffect(() => {
    setKind(project.kind);
    setLocalPath(project.localPath);
    setRemoteUrl(project.remoteUrl);
    setIntegrationBranch(project.integrationBranch);
    setCommitUrlTemplate(project.commitUrlTemplate);
    setDemoPort(project.demoPort);
  }, [project]);

  const save = async () => {
    try {
      await apiJson('PATCH', `/api/projects/${project.id}`, {
        revision: project.revision,
        kind,
        localPath,
        remoteUrl,
        integrationBranch,
        commitUrlTemplate,
        demoPort: Number(demoPort),
      });
      notify('已更新專案設定', 'success');
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  const removeProject = async () => {
    if (
      !window.confirm(
        `確定要刪除專案「${rootTitle}」與其所有節點、提案與 Demo 發佈紀錄嗎？（不會改動硬碟上的原始倉庫）`,
      )
    ) {
      return;
    }
    try {
      await apiJson('DELETE', `/api/projects/${project.id}`);
      notify('專案已刪除', 'success');
      navigate({ kind: 'inbox' });
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  return (
    <div className="panel stack">
      <h3 className="panel-title">專案環境設定</h3>
      <div className="grid-2">
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted">專案規範範本（決定此專案繼承的通用規則與技能）</span>
          <select className="select" value={kind} onChange={e => setKind(e.target.value as ProjectKind)}>
            {projectKinds.map(k => (
              <option key={k} value={k}>
                {projectKindNames[k]}
              </option>
            ))}
          </select>
          <span className="muted" style={{ fontSize: 12 }}>
            {projectKindDescriptions[kind]}
          </span>
        </label>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted">
            伺服器端本機主檢出路徑（localPath，留空則不讀本機 Git；與 KN 同一磁碟時會以相對於 KN
            的路徑儲存，整批搬移資料夾後不必重設）
          </span>
          <input className="input mono" value={localPath} onChange={e => setLocalPath(e.target.value)} />
        </label>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted">Git 遠端網址（remoteUrl，供各機器 kn 自動辨識專案）</span>
          <input className="input mono" value={remoteUrl} onChange={e => setRemoteUrl(e.target.value)} />
        </label>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted">整合分支名稱</span>
          <input
            className="input mono"
            value={integrationBranch}
            onChange={e => setIntegrationBranch(e.target.value)}
          />
        </label>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted">Commit 外部連結樣板（例 https://github.com/org/repo/commit/{'{sha}'}）</span>
          <input
            className="input mono"
            value={commitUrlTemplate}
            onChange={e => setCommitUrlTemplate(e.target.value)}
          />
        </label>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted">專用 Demo 埠號</span>
          <input
            className="input mono"
            type="number"
            min={1024}
            max={65535}
            value={demoPort}
            onChange={e => setDemoPort(Number(e.target.value))}
          />
        </label>
      </div>
      <div className="row-between" style={{ marginTop: 8 }}>
        {auth?.member?.role === 'owner' ? (
          <button type="button" className="btn btn-danger btn-sm" onClick={removeProject}>
            <Trash2 size={13} /> 刪除專案
          </button>
        ) : (
          <span />
        )}
        <button type="button" className="btn btn-primary" onClick={save}>
          <Save size={14} /> 儲存設定
        </button>
      </div>
    </div>
  );
}
