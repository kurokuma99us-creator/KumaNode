/**
 * @file Top-level KumaNode SPA shell: responsive mobile drawer, remote pairing gate and hash route dispatcher.
 */
import { Menu } from 'lucide-react';
import { useEffect, useState } from 'react';
import { errorMessage } from '../shared/error-message.ts';
import { DemoGalleryView } from './features/demos/DemoGalleryView.tsx';
import { InboxView } from './features/inbox/InboxView.tsx';
import { NodeView } from './features/nodes/NodeView.tsx';
import { RulesView } from './features/rules/RulesView.tsx';
import { SettingsView } from './features/settings/SettingsView.tsx';
import { ToolHubView } from './features/tools/ToolHubView.tsx';
import { Sidebar } from './features/workbench/Sidebar.tsx';
import { parseRoute, type Route } from './router.ts';
import { useAttentionBadge } from './state/attention-badge.ts';
import { useWorkspace } from './state/workspace-context.tsx';

function RemotePairGate() {
  const { redeemPairing, notify } = useWorkspace();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!code.trim()) return;
    setBusy(true);
    try {
      await redeemPairing(code);
    } catch (err) {
      notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" style={{ background: 'var(--canvas)' }}>
      <div className="modal-card stack">
        <div className="brand">
          <img src="/kumanode-icon.svg" alt="KumaNode" />
          <span>KumaNode 裝置配對</span>
        </div>
        <p className="muted" style={{ margin: 0 }}>
          此連線為遠端裝置。請請擁有者在本機 KumaNode「系統設定 → 新增裝置」產生 5 分鐘一次性配對 QR Code
          掃描，或直接貼上配對碼：
        </p>
        <input
          className="input mono"
          placeholder="貼上一次性配對碼..."
          value={code}
          onChange={e => setCode(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') void submit();
          }}
        />
        <button type="button" className="btn btn-primary" disabled={busy || !code.trim()} onClick={submit}>
          {busy ? '驗證中...' : '完成配對'}
        </button>
      </div>
    </div>
  );
}

export function App() {
  const { auth, loading, connected, workspace } = useWorkspace();
  useAttentionBadge(workspace);
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash));
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const onHash = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  if (loading) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%' }}>
        <span className="muted">載入 KumaNode 中...</span>
      </div>
    );
  }

  if (!auth?.authenticated) {
    return <RemotePairGate />;
  }

  return (
    <div className="app-shell">
      <Sidebar route={route} mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />
      <div className="main-area">
        <div className="mobile-bar">
          <button type="button" className="btn btn-sm" onClick={() => setMobileOpen(true)}>
            <Menu size={16} /> 選單
          </button>
          <span className="brand" style={{ fontSize: 14 }}>
            KumaNode
          </span>
          <span className={`badge ${connected ? 'done' : 'review'}`}>{connected ? '即時' : '重連'}</span>
        </div>
        <main className="page-scroll">
          {route.kind === 'inbox' ? (
            <InboxView />
          ) : route.kind === 'demos' ? (
            <DemoGalleryView />
          ) : route.kind === 'tools' ? (
            <ToolHubView />
          ) : route.kind === 'rules' ? (
            <RulesView />
          ) : route.kind === 'settings' ? (
            <SettingsView />
          ) : (
            <NodeView projectId={route.projectId} nodeId={route.nodeId} activeTab={route.tab} />
          )}
        </main>
      </div>
    </div>
  );
}
