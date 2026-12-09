/**
 * @file Project H5 Demo player embedding the project's dedicated Demo port with viewport presets and fullscreen mode.
 */
import { ExternalLink, Maximize2, Monitor, Power, PowerOff, RefreshCw, Smartphone, Tablet } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DemoPortRuntime } from '../../../shared/domain/demo.ts';
import type { ProjectGitSnapshot } from '../../../shared/domain/git.ts';
import type { Project } from '../../../shared/domain/node.ts';
import { errorMessage } from '../../../shared/error-message.ts';
import { apiJson } from '../../platform/api-client.ts';
import { CopyButton } from '../../shared-ui/CopyButton.tsx';
import { useWorkspace } from '../../state/workspace-context.tsx';

type ViewportMode = 'desktop' | 'phone-portrait' | 'phone-landscape' | 'tablet';

const VIEWPORT_STYLES: Record<ViewportMode, { width: string; height: string; label: string }> = {
  desktop: { width: '100%', height: '620px', label: '桌面自適應' },
  'phone-portrait': { width: '390px', height: '740px', label: '手機直屏' },
  'phone-landscape': { width: '780px', height: '390px', label: '手機橫屏' },
  tablet: { width: '768px', height: '640px', label: '平板' },
};

export function ProjectDemoView({ project }: { project: Project }) {
  const { workspace, notify } = useWorkspace();
  const publishes = useMemo(
    () => (workspace ? workspace.demoPublishes.filter(d => d.projectId === project.id) : []),
    [workspace, project.id],
  );
  const portRuntime = workspace?.demoPorts.find(p => p.projectId === project.id);
  const [selectedId, setSelectedId] = useState<string>('');
  const [viewport, setViewport] = useState<ViewportMode>('desktop');
  const [reloadNonce, setReloadNonce] = useState(0);
  const [integrationHead, setIntegrationHead] = useState<string>('');
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [toggling, setToggling] = useState(false);

  const toggleServer = async (start: boolean) => {
    setToggling(true);
    try {
      const res = await apiJson<{ runtime: DemoPortRuntime }>(
        'POST',
        `/api/projects/${project.id}/demos/server/${start ? 'start' : 'stop'}`,
      );
      if (start && !res.runtime.running) {
        notify(`Demo 埠 ${res.runtime.port} 啟動失敗：${res.runtime.error ?? '未知原因'}`, 'error');
      } else {
        notify(start ? `已啟動 Demo 埠 ${res.runtime.port}` : `已關閉 Demo 埠 ${res.runtime.port}`, 'success');
      }
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setToggling(false);
    }
  };

  const activePublish = publishes.find(p => p.id === selectedId) ?? publishes[0];

  useEffect(() => {
    if (!project.localPath) {
      setIntegrationHead('');
      return;
    }
    apiJson<ProjectGitSnapshot>('GET', `/api/projects/${project.id}/git`)
      .then(snap => setIntegrationHead(snap.integrationHead))
      .catch(() => setIntegrationHead(''));
  }, [project.id, project.localPath]);

  const playUrl = activePublish ? `http://${window.location.hostname}:${project.demoPort}/${activePublish.id}/` : null;
  const stale = Boolean(
    activePublish && integrationHead && activePublish.commit && activePublish.commit !== integrationHead,
  );

  const requestFullscreen = () => {
    const el = frameRef.current;
    if (el?.requestFullscreen) {
      void el.requestFullscreen();
    }
  };

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="panel stack">
        <div className="row-between">
          <div className="row">
            <span className={`badge ${portRuntime?.running ? 'done' : 'blocked'}`}>
              Demo 專用埠 {project.demoPort} ·{' '}
              {portRuntime?.running ? '運行中' : portRuntime?.stopped ? '已關閉' : '未啟動'}
            </span>
            {portRuntime?.running ? (
              <button type="button" className="btn btn-sm" disabled={toggling} onClick={() => void toggleServer(false)}>
                <PowerOff size={13} /> 關閉 Demo
              </button>
            ) : (
              <button type="button" className="btn btn-sm" disabled={toggling} onClick={() => void toggleServer(true)}>
                <Power size={13} /> 啟動 Demo
              </button>
            )}
            {activePublish ? (
              <select
                className="select"
                style={{ width: 'auto', minWidth: 220 }}
                value={activePublish.id}
                onChange={e => setSelectedId(e.target.value)}
              >
                {publishes.map(pub => (
                  <option key={pub.id} value={pub.id}>
                    {pub.id} · {pub.label || pub.branch || '快照'} ({pub.commit ? pub.commit.slice(0, 7) : '無 commit'}
                    {pub.dirty ? ' dirty' : ''})
                  </option>
                ))}
              </select>
            ) : null}
          </div>

          <div className="row">
            <button
              type="button"
              className={`btn btn-sm ${viewport === 'desktop' ? 'btn-primary' : ''}`}
              onClick={() => setViewport('desktop')}
            >
              <Monitor size={13} /> 桌面
            </button>
            <button
              type="button"
              className={`btn btn-sm ${viewport === 'phone-portrait' ? 'btn-primary' : ''}`}
              onClick={() => setViewport('phone-portrait')}
            >
              <Smartphone size={13} /> 直屏
            </button>
            <button
              type="button"
              className={`btn btn-sm ${viewport === 'phone-landscape' ? 'btn-primary' : ''}`}
              onClick={() => setViewport('phone-landscape')}
            >
              <Smartphone size={13} style={{ transform: 'rotate(90deg)' }} /> 橫屏
            </button>
            <button
              type="button"
              className={`btn btn-sm ${viewport === 'tablet' ? 'btn-primary' : ''}`}
              onClick={() => setViewport('tablet')}
            >
              <Tablet size={13} /> 平板
            </button>
            {playUrl ? (
              <>
                <button type="button" className="btn btn-sm" onClick={() => setReloadNonce(n => n + 1)}>
                  <RefreshCw size={13} /> 重載
                </button>
                <button type="button" className="btn btn-sm" onClick={requestFullscreen}>
                  <Maximize2 size={13} /> 全螢幕
                </button>
                <a className="btn btn-sm" href={playUrl} target="_blank" rel="noreferrer">
                  <ExternalLink size={13} /> 新分頁
                </a>
              </>
            ) : null}
          </div>
        </div>

        {portRuntime?.error && !portRuntime.running ? (
          <div style={{ color: 'var(--danger)', fontSize: 13 }}>
            Demo 埠綁定失敗：{portRuntime.error}（可至專案設定更換 Demo 埠）
          </div>
        ) : null}

        {activePublish ? (
          <div className="row-between muted" style={{ fontSize: 12.5 }}>
            <div className="row">
              <span>發佈 Commit：</span>
              <code className="mono">{activePublish.commit ? activePublish.commit.slice(0, 10) : '未記錄'}</code>
              {activePublish.dirty ? <span className="badge review">發佈時工作區有未提交變更</span> : null}
              {integrationHead ? (
                <>
                  <span>· 整合分支最新：</span>
                  <code className="mono">{integrationHead.slice(0, 10)}</code>
                </>
              ) : null}
              {stale ? <span className="badge review">發佈版本落後整合分支</span> : null}
            </div>
            <CopyButton text={`kn demo publish dist`} label="複製發佈指令" />
          </div>
        ) : null}
      </div>

      {playUrl && portRuntime?.running ? (
        <div className="demo-stage">
          <iframe
            key={`${playUrl}-${reloadNonce}`}
            ref={frameRef}
            className="demo-frame"
            title={`H5 Demo ${activePublish?.id ?? ''}`}
            src={playUrl}
            style={{
              width: VIEWPORT_STYLES[viewport].width,
              height: VIEWPORT_STYLES[viewport].height,
            }}
            allow="fullscreen; autoplay; gamepad"
          />
        </div>
      ) : (
        <div className="panel" style={{ textAlign: 'center', padding: 40 }}>
          {playUrl ? (
            <p style={{ margin: 0 }}>Demo 專用埠目前未運行，點擊上方「啟動 Demo」即可試玩。</p>
          ) : (
            <>
              <p style={{ marginTop: 0 }}>此專案尚無可試玩的 H5 Demo 快照。</p>
              <p className="muted">
                在專案建置出相對路徑產物（例如 Vite 設定 <code className="mono">base: &apos;./&apos;</code>）後，執行：
              </p>
              <div className="row" style={{ justifyContent: 'center' }}>
                <code className="mono" style={{ background: 'var(--well)', padding: '6px 12px', borderRadius: 6 }}>
                  kn demo publish dist
                </code>
                <CopyButton text="kn demo publish dist" label="複製指令" />
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
