/**
 * @file Global H5 Demo Gallery displaying every active project's latest published snapshot and staleness status.
 */
import { ExternalLink, Gamepad2, Power, PowerOff, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { DemoPortRuntime, ProjectDemoSummary } from '../../../shared/domain/demo.ts';
import { errorMessage } from '../../../shared/error-message.ts';
import { apiJson } from '../../platform/api-client.ts';
import { navigate } from '../../router.ts';
import { useWorkspace } from '../../state/workspace-context.tsx';

export function DemoGalleryView() {
  const { workspace, notify } = useWorkspace();
  const [gallery, setGallery] = useState<ProjectDemoSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [toggling, setToggling] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiJson<{ gallery: ProjectDemoSummary[] }>('GET', '/api/demos');
      setGallery(res.gallery);
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  const demoCount = workspace?.demoPublishes.length ?? 0;

  useEffect(() => {
    if (demoCount >= 0) void load();
  }, [load, demoCount]);

  const toggleServer = async (projectId: string, start: boolean) => {
    setToggling(projectId);
    try {
      const res = await apiJson<{ runtime: DemoPortRuntime }>(
        'POST',
        `/api/projects/${projectId}/demos/server/${start ? 'start' : 'stop'}`,
      );
      if (start && !res.runtime.running) {
        notify(`Demo 埠 ${res.runtime.port} 啟動失敗：${res.runtime.error ?? '未知原因'}`, 'error');
      } else {
        notify(start ? `已啟動 Demo 埠 ${res.runtime.port}` : `已關閉 Demo 埠 ${res.runtime.port}`, 'success');
      }
      await load();
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setToggling(null);
    }
  };

  const openProjectDemo = (projectId: string) => {
    const root = workspace?.nodes.find(n => n.projectId === projectId && n.parentId === null);
    if (root) {
      navigate({ kind: 'node', projectId, nodeId: root.id, tab: 'demo' });
    }
  };

  return (
    <div className="page-inner">
      <div className="row-between">
        <div>
          <h2 style={{ margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Gamepad2 size={20} />
            <span>H5 Demo 遊樂場</span>
          </h2>
          <p className="muted" style={{ margin: 0 }}>
            每個專案由專屬獨立埠（4900+）提供已發佈的 H5 遊戲快照，存檔與主介面來源完全隔離。
          </p>
        </div>
        <button type="button" className="btn" onClick={load} disabled={loading}>
          <RefreshCw size={14} /> 重新整理
        </button>
      </div>

      {gallery.length === 0 ? (
        <div className="panel" style={{ textAlign: 'center', padding: 36 }}>
          尚未建立專案，請先新增專案並執行 <code className="mono">kn demo publish &lt;dist&gt;</code> 發佈第一個 H5
          Demo。
        </div>
      ) : (
        <div className="grid-3">
          {gallery.map(item => {
            const live = workspace?.demoPorts.find(p => p.projectId === item.projectId);
            const running = live ? live.running : item.portRunning;
            const stopped = live ? Boolean(live.stopped) : Boolean(item.portStopped);
            const portError = live ? live.error : item.portError;
            const busy = toggling === item.projectId;
            const playUrl = item.latestPublish
              ? `http://${window.location.hostname}:${item.demoPort}/${item.latestPublish.id}/`
              : null;
            return (
              <div key={item.projectId} className="panel stack" style={{ justifyContent: 'space-between' }}>
                <div className="stack" style={{ gap: 6 }}>
                  <div className="row-between">
                    <strong>{item.projectTitle}</strong>
                    <span className={`badge ${running ? 'done' : 'blocked'}`}>
                      埠 {item.demoPort} {running ? '運行中' : stopped ? '已關閉' : '未就緒'}
                    </span>
                  </div>
                  {portError && !running ? (
                    <div style={{ color: 'var(--danger)', fontSize: 12 }}>{portError}</div>
                  ) : null}
                  {item.latestPublish ? (
                    <>
                      <div className="row" style={{ fontSize: 12.5 }}>
                        <span className="badge mono">{item.latestPublish.id}</span>
                        {item.latestPublish.commit ? (
                          <span className="badge mono">
                            {item.latestPublish.commit.slice(0, 7)}
                            {item.latestPublish.dirty ? ' dirty' : ''}
                          </span>
                        ) : null}
                        {item.stale ? <span className="badge review">落後整合分支</span> : null}
                      </div>
                      <div className="muted" style={{ fontSize: 12 }}>
                        {item.latestPublish.label || item.latestPublish.branch || '最新版本'} ·{' '}
                        {new Date(item.latestPublish.createdAt).toLocaleString()} · 共 {item.publishCount} 版
                      </div>
                    </>
                  ) : (
                    <div className="muted" style={{ fontSize: 12.5 }}>
                      尚未發佈 Demo（使用 <code className="mono">kn demo publish &lt;dir&gt;</code> 發佈）
                    </div>
                  )}
                </div>

                <div className="row" style={{ marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    style={{ flex: 1 }}
                    onClick={() => openProjectDemo(item.projectId)}
                  >
                    <Gamepad2 size={14} /> 進入試玩頁
                  </button>
                  {running ? (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busy}
                      onClick={() => void toggleServer(item.projectId, false)}
                    >
                      <PowerOff size={14} /> 關閉
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busy}
                      onClick={() => void toggleServer(item.projectId, true)}
                    >
                      <Power size={14} /> 啟動
                    </button>
                  )}
                  {playUrl && running ? (
                    <a className="btn btn-sm" href={playUrl} target="_blank" rel="noreferrer">
                      <ExternalLink size={14} />
                    </a>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
