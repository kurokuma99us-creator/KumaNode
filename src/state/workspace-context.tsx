/**
 * @file Workspace React context: auth bootstrap (local cookie + QR `#pair=` redemption), SSE incremental patches and toasts.
 */
import type { ReactNode } from 'react';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { AuthSessionSnapshot } from '../../shared/domain/auth.ts';
import type { WorkspacePatch, WorkspaceSnapshot } from '../../shared/domain/platform.ts';
import { errorMessage } from '../../shared/error-message.ts';
import { apiJson } from '../platform/api-client.ts';
import { extractPairingCodeFromHash } from '../router.ts';

type ToastItem = { id: number; message: string; tone: 'info' | 'success' | 'error' };

type WorkspaceContextValue = {
  auth: AuthSessionSnapshot | null;
  workspace: WorkspaceSnapshot | null;
  rulesVersions: Record<string, number>;
  loading: boolean;
  connected: boolean;
  reloadWorkspace: () => Promise<void>;
  notify: (message: string, tone?: 'info' | 'success' | 'error') => void;
  redeemPairing: (code: string) => Promise<void>;
};

/** Server heartbeats every 25 s; a stream silent for longer than this is treated as dead and reopened. */
const STREAM_STALE_MS = 60_000;

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

function applyPatch(prev: WorkspaceSnapshot, patch: WorkspacePatch): WorkspaceSnapshot {
  if (patch.version <= prev.version && patch.kind !== 'sync') return prev;
  switch (patch.kind) {
    case 'sync':
      return prev;
    case 'project': {
      const idx = prev.projects.findIndex(p => p.id === patch.project.id);
      const projects =
        idx >= 0
          ? prev.projects.map(p => (p.id === patch.project.id ? patch.project : p))
          : [...prev.projects, patch.project];
      return { ...prev, version: patch.version, projects };
    }
    case 'project-delete':
      return {
        ...prev,
        version: patch.version,
        projects: prev.projects.filter(p => p.id !== patch.projectId),
        nodes: prev.nodes.filter(n => n.projectId !== patch.projectId),
        proposals: prev.proposals.filter(p => p.projectId !== patch.projectId),
        progressLogs: prev.progressLogs.filter(p => p.projectId !== patch.projectId),
        sessions: prev.sessions.filter(s => s.projectId !== patch.projectId),
        demoPublishes: prev.demoPublishes.filter(d => d.projectId !== patch.projectId),
      };
    case 'node': {
      const idx = prev.nodes.findIndex(n => n.id === patch.node.id);
      const nodes =
        idx >= 0 ? prev.nodes.map(n => (n.id === patch.node.id ? patch.node : n)) : [...prev.nodes, patch.node];
      return { ...prev, version: patch.version, nodes };
    }
    case 'node-delete':
      return {
        ...prev,
        version: patch.version,
        nodes: prev.nodes.filter(n => n.id !== patch.nodeId),
        proposals: prev.proposals.filter(p => p.nodeId !== patch.nodeId),
        progressLogs: prev.progressLogs.filter(p => p.nodeId !== patch.nodeId),
        sessions: prev.sessions.filter(s => s.nodeId !== patch.nodeId),
      };
    case 'proposal': {
      const idx = prev.proposals.findIndex(p => p.id === patch.proposal.id);
      const proposals =
        idx >= 0
          ? prev.proposals.map(p => (p.id === patch.proposal.id ? patch.proposal : p))
          : [patch.proposal, ...prev.proposals];
      return { ...prev, version: patch.version, proposals };
    }
    case 'progress': {
      const idx = prev.progressLogs.findIndex(p => p.id === patch.progress.id);
      const progressLogs =
        idx >= 0
          ? prev.progressLogs.map(p => (p.id === patch.progress.id ? patch.progress : p))
          : [...prev.progressLogs, patch.progress];
      return { ...prev, version: patch.version, progressLogs };
    }
    case 'session': {
      const idx = prev.sessions.findIndex(s => s.id === patch.session.id);
      const sessions =
        idx >= 0
          ? prev.sessions.map(s => (s.id === patch.session.id ? patch.session : s))
          : [patch.session, ...prev.sessions];
      return { ...prev, version: patch.version, sessions };
    }
    case 'demo': {
      const idx = prev.demoPublishes.findIndex(d => d.id === patch.publish.id);
      const demoPublishes =
        idx >= 0
          ? prev.demoPublishes.map(d => (d.id === patch.publish.id ? patch.publish : d))
          : [patch.publish, ...prev.demoPublishes];
      return { ...prev, version: patch.version, demoPublishes };
    }
    case 'demo-delete':
      return {
        ...prev,
        version: patch.version,
        demoPublishes: prev.demoPublishes.filter(d => d.id !== patch.publishId),
      };
    case 'demo-port': {
      const idx = prev.demoPorts.findIndex(p => p.projectId === patch.runtime.projectId);
      const demoPorts =
        idx >= 0
          ? prev.demoPorts.map(p => (p.projectId === patch.runtime.projectId ? patch.runtime : p))
          : [...prev.demoPorts, patch.runtime];
      return { ...prev, version: patch.version, demoPorts };
    }
    case 'backup':
      return { ...prev, version: patch.version, backup: patch.backup };
    case 'audit':
      return { ...prev, version: patch.version };
    case 'rules':
      return { ...prev, version: patch.version };
  }
}

/** Root React state provider managing authentication, workspace SSE stream and toasts. */
export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [auth, setAuth] = useState<AuthSessionSnapshot | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot | null>(null);
  const [rulesVersions, setRulesVersions] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [connected, setConnected] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback((message: string, tone: 'info' | 'success' | 'error' = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts(prev => [...prev, { id, message, tone }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 3200);
  }, []);

  const reloadWorkspace = useCallback(async () => {
    const snap = await apiJson<WorkspaceSnapshot>('GET', '/api/workspace');
    setWorkspace(snap);
  }, []);

  const bootstrapAuth = useCallback(async () => {
    setLoading(true);
    try {
      const pairCode = extractPairingCodeFromHash(window.location.hash);
      if (pairCode) {
        await apiJson('POST', '/api/auth/pair', { code: pairCode });
        window.location.hash = 'inbox';
        notify('裝置配對成功！', 'success');
      }
      let session = await apiJson<AuthSessionSnapshot>('GET', '/api/auth/session');
      if (session.isTrueLoopback && !session.hasBrowserCookie) {
        await apiJson('POST', '/api/auth/local-session', {});
        session = await apiJson<AuthSessionSnapshot>('GET', '/api/auth/session');
      }
      setAuth(session);
      if (session.authenticated) {
        await reloadWorkspace();
      }
    } catch (err) {
      notify(errorMessage(err, '無法連線到 KumaNode 伺服器'), 'error');
    } finally {
      setLoading(false);
    }
  }, [notify, reloadWorkspace]);

  const redeemPairing = useCallback(
    async (code: string) => {
      await apiJson('POST', '/api/auth/pair', { code: code.trim() });
      notify('配對成功，歡迎使用 KumaNode！', 'success');
      await bootstrapAuth();
    },
    [bootstrapAuth, notify],
  );

  useEffect(() => {
    void bootstrapAuth();
  }, [bootstrapAuth]);

  useEffect(() => {
    if (!auth?.authenticated) return;
    // Remote and mobile browsers drop idle or backgrounded streams, sometimes without an error event. Every
    // (re)connect resyncs the whole workspace, and a stream silent past two heartbeats is reopened.
    let source: EventSource | null = null;
    let lastFrameAt = Date.now();
    let opened = 0;
    const open = () => {
      source?.close();
      lastFrameAt = Date.now();
      const current = new EventSource('/events');
      source = current;
      current.onerror = () => setConnected(false);
      current.onmessage = event => {
        lastFrameAt = Date.now();
        try {
          const parsed = JSON.parse(event.data) as
            | WorkspacePatch
            | { kind: 'hello'; version: number }
            | { kind: 'ping'; version: number };
          if (parsed.kind === 'ping') return;
          if (parsed.kind === 'hello') {
            setConnected(true);
            // The first hello follows the initial load; later ones mean we may have missed patches.
            if (opened++ > 0) void reloadWorkspace();
            return;
          }
          if (parsed.kind === 'sync') {
            void reloadWorkspace();
            return;
          }
          if (parsed.kind === 'rules') {
            setRulesVersions(prev => ({ ...prev, [parsed.projectId]: (prev[parsed.projectId] ?? 0) + 1 }));
          }
          setWorkspace(prev => (prev ? applyPatch(prev, parsed) : prev));
        } catch {
          // Ignore malformed SSE frames
        }
      };
    };
    const reopenIfStale = () => {
      if (Date.now() - lastFrameAt > STREAM_STALE_MS || source?.readyState === EventSource.CLOSED) open();
    };
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      void reloadWorkspace();
      reopenIfStale();
    };
    open();
    const watchdog = window.setInterval(reopenIfStale, 10_000);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    return () => {
      window.clearInterval(watchdog);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
      source?.close();
      setConnected(false);
    };
  }, [auth?.authenticated, reloadWorkspace]);

  return (
    <WorkspaceContext.Provider
      value={{ auth, workspace, rulesVersions, loading, connected, reloadWorkspace, notify, redeemPairing }}
    >
      {children}
      <div className="toast-stack">
        {toasts.map(item => (
          <div key={item.id} className={`toast ${item.tone}`}>
            {item.message}
          </div>
        ))}
      </div>
    </WorkspaceContext.Provider>
  );
}

/** Hook returning KumaNode workspace state and actions. */
export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used inside WorkspaceProvider');
  return ctx;
}
