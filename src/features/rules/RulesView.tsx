/**
 * @file Full Rules Workspace modeled after KumaPlatform's RulesWorkspace and adapted to KumaNode's
 * Five Core Principles: template tabs (H5 Game / Unity Game / General), per-project rules editor,
 * link validation, built-in template reset and read-only local checkout diff preview.
 */
import { BookOpen, Layers } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Project, ProjectKind } from '../../../shared/domain/node.ts';
import { projectKindDescriptions, projectKindNames, projectKinds } from '../../../shared/domain/node.ts';
import type { RuleTemplateSummary } from '../../../shared/domain/rules.ts';
import { errorMessage } from '../../../shared/error-message.ts';
import { apiJson } from '../../platform/api-client.ts';
import { useWorkspace } from '../../state/workspace-context.tsx';
import { ProjectRulesSyncPanel } from './ProjectRulesSyncPanel.tsx';
import { type RuleEditorTarget, RuleFileEditor } from './RuleFileEditor.tsx';

type GlobalRulesArea = ProjectKind | 'project';
type ProjectRulesTab = 'project' | 'template' | 'sync';

export function RulesView({ projectId }: { projectId?: string }) {
  const { workspace, rulesVersions, notify } = useWorkspace();
  const [templates, setTemplates] = useState<RuleTemplateSummary[]>([]);
  const [globalArea, setGlobalArea] = useState<GlobalRulesArea>('h5-game');
  const [projectTab, setProjectTab] = useState<ProjectRulesTab>('project');
  const [selectedProjectId, setSelectedProjectId] = useState<string>(projectId ?? '');
  const [generation, setGeneration] = useState(0);
  const [projectReloadKey, setProjectReloadKey] = useState(0);

  const activeProjects = useMemo(() => {
    if (!workspace) return [];
    const rootByProject = new Map(
      workspace.nodes.filter(n => n.parentId === null).map(root => [root.projectId, root.title]),
    );
    return workspace.projects
      .filter(p => p.lifecycle === 'active')
      .map(project => ({
        project,
        title: rootByProject.get(project.id) ?? project.id,
      }));
  }, [workspace]);

  const allProjectsById = useMemo(() => {
    if (!workspace) return new Map<string, { project: Project; title: string }>();
    const rootByProject = new Map(
      workspace.nodes.filter(n => n.parentId === null).map(root => [root.projectId, root.title]),
    );
    return new Map(
      workspace.projects.map(project => [project.id, { project, title: rootByProject.get(project.id) ?? project.id }]),
    );
  }, [workspace]);

  useEffect(() => {
    if (projectId) {
      setSelectedProjectId(projectId);
      return;
    }
    if (!selectedProjectId && activeProjects[0]) {
      setSelectedProjectId(activeProjects[0].project.id);
    }
  }, [projectId, selectedProjectId, activeProjects]);

  const loadTemplates = useCallback(async () => {
    try {
      const res = await apiJson<{ templates: RuleTemplateSummary[] }>('GET', '/api/rules/templates');
      setTemplates(res.templates);
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  }, [notify]);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  const summaryByKind = useMemo(() => new Map(templates.map(t => [t.kind, t])), [templates]);
  const bumpGeneration = useCallback(() => {
    setGeneration(v => v + 1);
    void loadTemplates();
  }, [loadTemplates]);
  const handleExternalProjectChange = useCallback(() => {
    setGeneration(v => v + 1);
    setProjectReloadKey(v => v + 1);
    void loadTemplates();
  }, [loadTemplates]);

  // Embedded per-project Rules tab (inside NodeView N-0)
  if (projectId) {
    const entry = allProjectsById.get(projectId);
    if (!entry) {
      return <div className="panel muted">找不到此專案。</div>;
    }
    const { project, title } = entry;
    const isArchived = project.lifecycle !== 'active';
    const sseRulesVersion = rulesVersions[project.id] ?? 0;

    return (
      <div className="rules-workspace">
        {isArchived ? (
          <div className="rules-alert">專案「{title}」已封存，專屬規範為唯讀狀態；如需修改請先還原專案。</div>
        ) : null}

        <div className="row-between">
          <div className="tabs" style={{ borderBottom: 0, paddingBottom: 0 }}>
            <button
              type="button"
              className={`tab-btn ${projectTab === 'project' ? 'active' : ''}`}
              onClick={() => setProjectTab('project')}
            >
              專案專屬規範
            </button>
            <button
              type="button"
              className={`tab-btn ${projectTab === 'template' ? 'active' : ''}`}
              onClick={() => setProjectTab('template')}
            >
              套用中的通用範本（{projectKindNames[project.kind]}）
            </button>
            <button
              type="button"
              className={`tab-btn ${projectTab === 'sync' ? 'active' : ''}`}
              onClick={() => setProjectTab('sync')}
            >
              工作區同步與差異預覽
            </button>
          </div>
          <span className="muted" style={{ fontSize: 12 }}>
            {projectKindDescriptions[project.kind]}
          </span>
        </div>

        {projectTab === 'project' ? (
          <RuleFileEditor
            key={`project:${project.id}:${projectReloadKey}`}
            target={{ scope: 'project', projectId: project.id }}
            title={`${title} · 專案專屬規範`}
            readOnly={isArchived}
            externalVersion={sseRulesVersion}
            onMutated={bumpGeneration}
          />
        ) : projectTab === 'template' ? (
          <RuleFileEditor
            key={`common:${project.kind}`}
            target={{ scope: 'common', kind: project.kind }}
            title={`${projectKindNames[project.kind]} · 通用規範範本（所有同類專案共享）`}
            onMutated={bumpGeneration}
          />
        ) : null}

        <ProjectRulesSyncPanel
          project={project}
          projectTitle={title}
          generation={generation + sseRulesVersion}
          onImported={handleExternalProjectChange}
        />
      </div>
    );
  }

  // Global Rules Workspace (`#rules`)
  const targetEntry = selectedProjectId ? allProjectsById.get(selectedProjectId) : undefined;
  const targetProject = targetEntry?.project;
  const targetTitle = targetEntry?.title ?? '';
  const targetArchived = Boolean(targetProject && targetProject.lifecycle !== 'active');
  const targetSseRulesVersion = targetProject ? (rulesVersions[targetProject.id] ?? 0) : 0;

  const editorTarget: RuleEditorTarget | null =
    globalArea === 'project'
      ? targetProject
        ? { scope: 'project', projectId: targetProject.id }
        : null
      : { scope: 'common', kind: globalArea };

  const editorTitle =
    globalArea === 'project'
      ? `${targetTitle || '專案'} · 專案專屬規範`
      : `${projectKindNames[globalArea]} · 通用規範範本`;

  return (
    <div className="page-inner rules-workspace">
      <div className="row-between">
        <div>
          <h2 className="row" style={{ margin: 0, gap: 8 }}>
            <BookOpen size={20} />
            <span>專案規範</span>
          </h2>
          <p className="muted" style={{ margin: '4px 0 0', fontSize: 12.5 }}>
            集中維護三套專案通用範本（H5 遊戲／Unity 遊戲／一般專案）與各專案專屬規範，並唯讀預覽工作區同步差異。
          </p>
        </div>

        <label className="row" style={{ gap: 8 }}>
          <span className="muted" style={{ fontSize: 12.5 }}>
            同步目標專案
          </span>
          <select
            className="select"
            style={{ width: 'auto', minWidth: 220 }}
            value={targetProject && !targetArchived ? targetProject.id : ''}
            onChange={e => setSelectedProjectId(e.target.value)}
          >
            <option value="">（未選擇專案）</option>
            {activeProjects.map(({ project, title }) => (
              <option key={project.id} value={project.id}>
                {title}（{projectKindNames[project.kind]}）
              </option>
            ))}
          </select>
        </label>
      </div>

      {targetArchived && targetEntry ? (
        <div className="rules-alert">專案「{targetEntry.title}」已封存，規範為唯讀狀態；請切換其他活躍專案。</div>
      ) : null}

      <nav className="tabs" aria-label="專案規範導覽">
        {projectKinds.map(kind => {
          const summary = summaryByKind.get(kind);
          return (
            <button
              key={kind}
              type="button"
              className={`tab-btn ${globalArea === kind ? 'active' : ''}`}
              onClick={() => setGlobalArea(kind)}
            >
              <Layers size={14} />
              <span>{projectKindNames[kind]}範本</span>
              {summary ? <span className="badge mono">{summary.fileCount}</span> : null}
              {summary && summary.modifiedCount > 0 ? (
                <span className="badge review">改 {summary.modifiedCount}</span>
              ) : null}
            </button>
          );
        })}
        <button
          type="button"
          className={`tab-btn ${globalArea === 'project' ? 'active' : ''}`}
          onClick={() => setGlobalArea('project')}
        >
          <span>專案專屬規範</span>
          {targetTitle ? <span className="badge">{targetTitle}</span> : null}
        </button>
      </nav>

      {globalArea !== 'project' ? (
        <p className="muted" style={{ margin: '-4px 0 0', fontSize: 12.5 }}>
          {projectKindDescriptions[globalArea]}
        </p>
      ) : null}

      {editorTarget ? (
        <RuleFileEditor
          key={
            editorTarget.scope === 'project'
              ? `project:${editorTarget.projectId}:${projectReloadKey}`
              : `common:${editorTarget.kind}`
          }
          target={editorTarget}
          title={editorTitle}
          readOnly={editorTarget.scope === 'project' && targetArchived}
          externalVersion={editorTarget.scope === 'project' ? targetSseRulesVersion : 0}
          onMutated={bumpGeneration}
        />
      ) : (
        <div className="panel muted">
          請先在右上角選擇一個活躍專案（或由左側建立新專案），即可編輯其專案專屬規範與檢視工作區差異。
        </div>
      )}

      {targetProject && !targetArchived ? (
        <ProjectRulesSyncPanel
          project={targetProject}
          projectTitle={targetTitle}
          generation={generation + targetSseRulesVersion}
          onImported={handleExternalProjectChange}
        />
      ) : null}
    </div>
  );
}
