/**
 * @file Project activity audit trail listing all web and CLI mutations in reverse chronological order.
 */
import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { AuditLogEntry } from '../../../shared/domain/writeback.ts';
import { errorMessage } from '../../../shared/error-message.ts';
import { apiJson } from '../../platform/api-client.ts';
import { useWorkspace } from '../../state/workspace-context.tsx';

export function AuditView({ projectId }: { projectId: string }) {
  const { workspace, notify } = useWorkspace();
  const [entries, setEntries] = useState<AuditLogEntry[]>([]);

  const load = useCallback(async () => {
    try {
      const res = await apiJson<{ entries: AuditLogEntry[] }>('GET', `/api/audit?projectId=${projectId}&limit=150`);
      setEntries(res.entries);
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  }, [projectId, notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const memberNameById = new Map((workspace?.members ?? []).map(m => [m.id, m.name]));

  return (
    <div className="panel stack">
      <div className="panel-header" style={{ marginBottom: 4 }}>
        <h3 className="panel-title">專案活動紀錄（審計日誌）</h3>
        <button type="button" className="btn btn-sm" onClick={load}>
          <RefreshCw size={13} /> 重新整理
        </button>
      </div>
      {entries.length === 0 ? (
        <p className="muted">尚無活動紀錄。</p>
      ) : (
        <div className="stack" style={{ gap: 6 }}>
          {entries.map(entry => (
            <div key={entry.id} className="row-between card" style={{ padding: '7px 11px', fontSize: 13 }}>
              <div className="row">
                <span className={`badge ${entry.via === 'cli' ? 'doing' : entry.via === 'auto' ? 'done' : ''}`}>
                  {entry.via === 'auto' ? '自動' : entry.via.toUpperCase()}
                </span>
                <span className="mono muted" style={{ fontSize: 12 }}>
                  {entry.action}
                </span>
                <span>{entry.summary}</span>
              </div>
              <div className="row muted" style={{ fontSize: 12 }}>
                <span>{entry.author || memberNameById.get(entry.memberId) || entry.memberId}</span>
                <span>{new Date(entry.at).toLocaleString()}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
