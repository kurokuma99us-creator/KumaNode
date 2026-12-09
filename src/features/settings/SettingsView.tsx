/**
 * @file System Settings view: scheduled `VACUUM INTO` backups, remote-device listener toggle & allowed hosts,
 * `kn` CLI install instructions for other machines, member management, 5-minute QR Code device pairing and one-time
 * CLI token issuance/revocation.
 */
import { Download, HardDriveDownload, KeyRound, QrCode, Shield, Terminal, Trash2, UserPlus } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  LOOPBACK_TOKEN_IDLE_DAYS,
  LOOPBACK_TOKEN_LABEL,
  type PairingCodeResponse,
  type PublicAccessToken,
} from '../../../shared/domain/auth.ts';
import type { SystemSettingsSnapshot } from '../../../shared/domain/platform.ts';
import { errorMessage } from '../../../shared/error-message.ts';
import { apiJson } from '../../platform/api-client.ts';
import { CopyButton } from '../../shared-ui/CopyButton.tsx';
import { QrCodeSvg } from '../../shared-ui/QrCodeSvg.tsx';
import { useWorkspace } from '../../state/workspace-context.tsx';

export function SettingsView() {
  const { auth, notify } = useWorkspace();
  const [snap, setSnap] = useState<SystemSettingsSnapshot | null>(null);
  const [backupDir, setBackupDir] = useState('');
  const [intervalHours, setIntervalHours] = useState(24);
  const [retentionCount, setRetentionCount] = useState(14);
  const [includeDemos, setIncludeDemos] = useState(false);

  const [remoteEnabled, setRemoteEnabled] = useState(false);
  const [allowedHostsText, setAllowedHostsText] = useState('');

  const [newMemberName, setNewMemberName] = useState('');
  const [newMemberRole, setNewMemberRole] = useState<'member' | 'owner'>('member');
  const [selectedMemberId, setSelectedMemberId] = useState('');
  const [deviceLabel, setDeviceLabel] = useState('');
  const [pairing, setPairing] = useState<PairingCodeResponse | null>(null);
  const [issuedCliToken, setIssuedCliToken] = useState<{ token: PublicAccessToken; plaintext: string } | null>(null);

  const isOwner = auth?.member?.role === 'owner';

  const load = useCallback(async () => {
    try {
      const data = await apiJson<SystemSettingsSnapshot>('GET', '/api/settings');
      setSnap(data);
      setBackupDir(data.backup.config.directory);
      setIntervalHours(data.backup.config.intervalHours);
      setRetentionCount(data.backup.config.retentionCount);
      setIncludeDemos(data.backup.config.includeDemos);
      setRemoteEnabled(data.network.remoteEnabled);
      setAllowedHostsText(data.network.allowedHosts.join('\n'));
      if (!selectedMemberId && data.members[0]) {
        setSelectedMemberId(data.members[0].id);
      }
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  }, [notify, selectedMemberId]);

  useEffect(() => {
    void load();
  }, [load]);

  const saveBackup = async () => {
    try {
      await apiJson('PUT', '/api/settings/backup', {
        directory: backupDir.trim(),
        intervalHours: Number(intervalHours),
        retentionCount: Number(retentionCount),
        includeDemos,
      });
      notify('已更新備份設定', 'success');
      await load();
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  const runBackupNow = async () => {
    try {
      await apiJson('POST', '/api/backup/now', { directory: backupDir.trim() || undefined });
      notify('立即備份完成', 'success');
      await load();
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  const saveNetwork = async () => {
    try {
      const allowedHosts = allowedHostsText
        .split(/[\r\n,;]+/)
        .map(s => s.trim())
        .filter(Boolean);
      await apiJson('PUT', '/api/settings/network', { remoteEnabled, allowedHosts });
      notify('已套用網路設定並更新監聽位址', 'success');
      await load();
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  const createMember = async () => {
    if (!newMemberName.trim()) return;
    try {
      await apiJson('POST', '/api/members', { name: newMemberName.trim(), role: newMemberRole });
      setNewMemberName('');
      notify('已新增成員', 'success');
      await load();
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  const disableMember = async (id: string) => {
    try {
      await apiJson('DELETE', `/api/members/${id}`);
      notify('已停用成員並撤銷其憑證', 'success');
      await load();
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  const generatePairing = async () => {
    if (!selectedMemberId || !deviceLabel.trim()) return;
    try {
      const res = await apiJson<PairingCodeResponse>('POST', '/api/pairings', {
        memberId: selectedMemberId,
        label: deviceLabel.trim(),
      });
      setPairing(res);
      setDeviceLabel('');
      notify('已產生 5 分鐘一次性裝置配對碼', 'success');
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  const generateCliToken = async () => {
    if (!selectedMemberId || !deviceLabel.trim()) return;
    try {
      const res = await apiJson<{ token: PublicAccessToken; plaintext: string }>('POST', '/api/tokens', {
        memberId: selectedMemberId,
        kind: 'cli',
        label: deviceLabel.trim(),
      });
      setIssuedCliToken(res);
      setDeviceLabel('');
      notify('已發放 CLI Token（僅此一次顯示）', 'success');
      await load();
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  const revokeToken = async (id: string) => {
    try {
      await apiJson('DELETE', `/api/tokens/${id}`);
      setIssuedCliToken(prev => (prev?.token.id === id ? null : prev));
      notify('憑證已撤銷並刪除', 'success');
      await load();
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  const revokeAllLoopbackTokens = async () => {
    try {
      const res = await apiJson<{ revoked: number }>('DELETE', '/api/tokens/loopback');
      // This browser's own cookie may have been one of them: re-issue it so approvals keep working without a reload.
      if (auth?.isTrueLoopback) await apiJson('POST', '/api/auth/local-session', {});
      notify(`已撤銷 ${res.revoked} 個本機瀏覽器憑證`, 'success');
      await load();
    } catch (err) {
      notify(errorMessage(err), 'error');
    }
  };

  if (!snap) {
    return (
      <div className="page-inner">
        <div className="panel">載入設定中...</div>
      </div>
    );
  }

  const memberNameById = new Map(snap.members.map(m => [m.id, m.name]));
  // Address other machines should use: on this machine prefer the last reachable LAN/VPN/custom endpoint, elsewhere the
  // origin this browser actually reached (which also covers an HTTPS reverse proxy).
  const shareBaseUrl = auth?.isTrueLoopback
    ? (snap.endpoints[snap.endpoints.length - 1]?.url ?? `http://127.0.0.1:${snap.port}`)
    : window.location.origin;
  const shareBaseIsLocal = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/.test(shareBaseUrl);
  const windowsInstall = `irm '${shareBaseUrl}/api/cli/install.ps1' | iex`;
  const posixInstall = `curl -fsSL '${shareBaseUrl}/api/cli/install.sh' | sh`;
  const loginCommand = `kn login ${shareBaseUrl} --token <CLI Token>`;
  const loopbackTokens = snap.tokens.filter(t => t.origin === 'loopback');
  const issuedTokens = snap.tokens.filter(t => t.origin !== 'loopback');
  const loopbackLastUsedAt = loopbackTokens.reduce<string | undefined>(
    (latest, t) => (t.lastUsedAt && (!latest || t.lastUsedAt > latest) ? t.lastUsedAt : latest),
    undefined,
  );

  return (
    <div className="page-inner">
      <h2 style={{ margin: 0 }}>系統設定</h2>

      {/* Backup */}
      <div className="panel stack">
        <div className="row-between">
          <h3 className="panel-title">
            <HardDriveDownload size={16} />
            <span>資料庫與附件備份（VACUUM INTO）</span>
          </h3>
          {isOwner ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={runBackupNow}>
              立即備份
            </button>
          ) : null}
        </div>
        {snap.backup.warning ? <div style={{ color: 'var(--warn)', fontSize: 13 }}>⚠ {snap.backup.warning}</div> : null}
        <div className="muted" style={{ fontSize: 12.5 }}>
          上次成功備份：{snap.backup.lastSuccessAt ? new Date(snap.backup.lastSuccessAt).toLocaleString() : '尚未備份'}
          {snap.backup.lastBackupPath ? ` · ${snap.backup.lastBackupPath}` : ''}
        </div>
        <div className="grid-2">
          <label className="stack" style={{ gap: 4 }}>
            <span className="muted">備份目標目錄（例如同步雲端資料夾或外接硬碟路徑）</span>
            <input
              className="input mono"
              value={backupDir}
              onChange={e => setBackupDir(e.target.value)}
              disabled={!isOwner}
              placeholder="例如：D:\Backups\KumaNode"
            />
          </label>
          <div className="row">
            <label className="stack" style={{ gap: 4, flex: 1 }}>
              <span className="muted">間隔（小時）</span>
              <input
                className="input"
                type="number"
                min={1}
                value={intervalHours}
                onChange={e => setIntervalHours(Number(e.target.value))}
                disabled={!isOwner}
              />
            </label>
            <label className="stack" style={{ gap: 4, flex: 1 }}>
              <span className="muted">保留份數</span>
              <input
                className="input"
                type="number"
                min={1}
                value={retentionCount}
                onChange={e => setRetentionCount(Number(e.target.value))}
                disabled={!isOwner}
              />
            </label>
          </div>
        </div>
        <div className="row-between">
          <label className="row" style={{ cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={includeDemos}
              onChange={e => setIncludeDemos(e.target.checked)}
              disabled={!isOwner}
            />
            <span>連同備份 Demo 快照檔案（預設關閉，可由建置重現）</span>
          </label>
          {isOwner ? (
            <button type="button" className="btn btn-sm" onClick={saveBackup}>
              儲存備份設定
            </button>
          ) : null}
        </div>
      </div>

      {/* Network */}
      <div className="panel stack">
        <h3 className="panel-title">
          <Shield size={16} />
          <span>其他裝置連線與 Host 政策（主埠 {snap.port}）</span>
        </h3>
        <label className="row" style={{ cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={remoteEnabled}
            onChange={e => setRemoteEnabled(e.target.checked)}
            disabled={!isOwner}
          />
          <span>
            <strong>開放其他裝置連線</strong>（關閉時僅監聽 127.0.0.1；開啟後監聽所有網卡，且所有非本機請求強制驗證
            Token／Cookie）
          </span>
        </label>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted">額外允許的主機名（例如 Tailscale 名稱 my-pc.tailnet.ts.net，每行一筆）</span>
          <textarea
            className="textarea"
            style={{ minHeight: 72 }}
            value={allowedHostsText}
            onChange={e => setAllowedHostsText(e.target.value)}
            disabled={!isOwner}
          />
        </label>
        <div className="row-between">
          <div className="row">
            {snap.endpoints.map(ep => (
              <span key={ep.url} className="badge mono">
                {ep.kind}: {ep.url}
              </span>
            ))}
          </div>
          {isOwner ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={saveNetwork}>
              套用網路設定
            </button>
          ) : null}
        </div>
      </div>

      {/* kn CLI install for other machines */}
      <div className="panel stack">
        <h3 className="panel-title">
          <Terminal size={16} />
          <span>在其他電腦安裝 kn 指令</span>
        </h3>
        <div className="muted" style={{ fontSize: 13 }}>
          其他電腦不用安裝 KumaNode 伺服器，只要裝 kn 指令，代理就能透過它連到這台伺服器。需要先裝 Node.js 24 以上和
          Git。
        </div>
        {!snap.cliAvailable ? (
          <div style={{ color: 'var(--warn)', fontSize: 13 }}>
            ⚠ 伺服器上還沒有 dist-cli/kn.mjs，請在伺服器上執行 <code className="mono">npm run build:cli</code>
            後再使用下面的安裝指令。
          </div>
        ) : null}
        {shareBaseIsLocal ? (
          <div style={{ color: 'var(--warn)', fontSize: 13 }}>
            ⚠ 目前只有本機位址。其他電腦要連進來，請先在上方勾選「開放其他裝置連線」並套用。
          </div>
        ) : null}
        <div className="card stack" style={{ gap: 6 }}>
          <strong>Windows：KumaNode 遠端工作檯</strong>
          <span className="muted" style={{ fontSize: 13 }}>
            一個程式包含工作檯介面，並會幫你安裝、更新和登入 kn。開啟後貼上伺服器位址或配對連結即可。
          </span>
          {snap.remoteClientAvailable ? (
            <div className="row">
              <a className="btn btn-primary btn-sm" href="/api/cli/KumaNodeRemote.exe" download="KumaNodeRemote.exe">
                <Download size={13} /> 下載 KumaNodeRemote.exe
              </a>
              <span className="muted" style={{ fontSize: 12 }}>
                未簽章的程式，Windows 可能會先跳出 SmartScreen 提示，選「其他資訊 → 仍要執行」。
              </span>
            </div>
          ) : (
            <span style={{ color: 'var(--warn)', fontSize: 13 }}>
              ⚠ 伺服器上還沒有建置遠端工作檯，請在伺服器上執行 <code className="mono">npm run build:remote</code>。
            </span>
          )}
        </div>
        <span className="muted" style={{ fontSize: 13 }}>
          或只安裝 kn 指令：
        </span>
        <div className="stack" style={{ gap: 4 }}>
          <span className="muted">1. Windows：在 PowerShell 執行</span>
          <div className="row-between">
            <code className="mono" style={{ wordBreak: 'break-all', color: 'var(--teal)' }}>
              {windowsInstall}
            </code>
            <CopyButton text={windowsInstall} />
          </div>
          <span className="muted">macOS / Linux：在終端機執行</span>
          <div className="row-between">
            <code className="mono" style={{ wordBreak: 'break-all', color: 'var(--teal)' }}>
              {posixInstall}
            </code>
            <CopyButton text={posixInstall} />
          </div>
          <span className="muted" style={{ fontSize: 12 }}>
            也可以手動
            <a href="/api/cli/kn.mjs" download="kn.mjs">
              下載 kn.mjs
            </a>
            ，再用 <code className="mono">node kn.mjs</code> 執行。
          </span>
        </div>
        <div className="stack" style={{ gap: 4 }}>
          <span className="muted">2. 重新開啟終端機，用擁有者發給你的 CLI Token 登入</span>
          <div className="row-between">
            <code className="mono" style={{ wordBreak: 'break-all', color: 'var(--teal)' }}>
              {loginCommand}
            </code>
            <CopyButton text={loginCommand} />
          </div>
        </div>
      </div>

      {/* Members, QR Pairing & CLI Tokens (Owner Only) */}
      {isOwner ? (
        <div className="panel stack">
          <h3 className="panel-title">
            <KeyRound size={16} />
            <span>成員、裝置配對（QR Code）與 CLI 憑證</span>
          </h3>

          <div className="grid-2">
            {/* Members */}
            <div className="card stack">
              <strong>成員清單</strong>
              <div className="row">
                <input
                  className="input"
                  style={{ flex: 1 }}
                  placeholder="新成員名稱"
                  value={newMemberName}
                  onChange={e => setNewMemberName(e.target.value)}
                />
                <select
                  className="select"
                  style={{ width: 96 }}
                  value={newMemberRole}
                  onChange={e => setNewMemberRole(e.target.value as 'member' | 'owner')}
                >
                  <option value="member">成員</option>
                  <option value="owner">擁有者</option>
                </select>
                <button type="button" className="btn btn-sm" onClick={createMember}>
                  <UserPlus size={13} /> 新增
                </button>
              </div>
              {snap.members.map(m => (
                <div
                  key={m.id}
                  className="row-between"
                  style={{ padding: '4px 0', borderBottom: '1px solid var(--border)' }}
                >
                  <span className="row">
                    <span>{m.name}</span>
                    <span className="badge">{m.role}</span>
                    {m.disabledAt ? <span className="badge blocked">已停用</span> : null}
                  </span>
                  {!m.disabledAt ? (
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => disableMember(m.id)}>
                      停用
                    </button>
                  ) : null}
                </div>
              ))}
            </div>

            {/* Pair & Issue Token */}
            <div className="card stack">
              <strong>新增裝置瀏覽器配對 / 發放 CLI Token</strong>
              <select className="select" value={selectedMemberId} onChange={e => setSelectedMemberId(e.target.value)}>
                {snap.members
                  .filter(m => !m.disabledAt)
                  .map(m => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.role})
                    </option>
                  ))}
              </select>
              <input
                className="input"
                placeholder="裝置標籤（例如：我的手機、筆電的 kn）"
                value={deviceLabel}
                onChange={e => setDeviceLabel(e.target.value)}
              />
              <div className="row">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={!deviceLabel.trim()}
                  onClick={generatePairing}
                >
                  <QrCode size={14} /> 產生瀏覽器 QR 配對碼 (5 分鐘)
                </button>
                <button type="button" className="btn btn-sm" disabled={!deviceLabel.trim()} onClick={generateCliToken}>
                  <KeyRound size={14} /> 發放 CLI Token
                </button>
              </div>

              {pairing ? (
                <div className="stack" style={{ background: 'var(--well)', padding: 12, borderRadius: 8 }}>
                  <div className="row-between">
                    <strong>
                      一次性配對碼（{pairing.memberName} · {pairing.label}）
                    </strong>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => setPairing(null)}>
                      關閉
                    </button>
                  </div>
                  <div className="row" style={{ alignItems: 'flex-start', gap: 14 }}>
                    <QrCodeSvg value={pairing.urls[pairing.urls.length - 1] ?? pairing.code} />
                    <div className="stack" style={{ flex: 1, minWidth: 160 }}>
                      <span className="muted" style={{ fontSize: 12 }}>
                        有效至：{new Date(pairing.expiresAt).toLocaleTimeString()}（用完立即失效）
                      </span>
                      {pairing.urls.map(u => (
                        <div key={u} className="row-between">
                          <span className="mono" style={{ fontSize: 11.5, wordBreak: 'break-all' }}>
                            {u}
                          </span>
                          <CopyButton text={u} />
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              ) : null}

              {issuedCliToken ? (
                <div className="stack" style={{ background: 'var(--well)', padding: 12, borderRadius: 8 }}>
                  <div className="row-between">
                    <strong>新發放 CLI Token（僅此一次顯示，請妥善保存）</strong>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => setIssuedCliToken(null)}>
                      關閉
                    </button>
                  </div>
                  <code className="mono" style={{ wordBreak: 'break-all', color: 'var(--teal)' }}>
                    kn login {shareBaseUrl} --token {issuedCliToken.plaintext}
                  </code>
                  <CopyButton
                    text={`kn login ${shareBaseUrl} --token ${issuedCliToken.plaintext}`}
                    label="複製 kn login 指令"
                    variant="primary"
                  />
                </div>
              ) : null}
            </div>
          </div>

          <div className="stack" style={{ gap: 6 }}>
            <strong>已發放憑證 ({issuedTokens.length + (loopbackTokens.length > 0 ? 1 : 0)})</strong>
            {loopbackTokens.length > 0 ? (
              <div className="row-between card" style={{ padding: '8px 12px' }}>
                <div className="row">
                  <span className="badge">browser</span>
                  <strong>
                    {LOOPBACK_TOKEN_LABEL} ×{loopbackTokens.length}
                  </strong>
                  <span className="muted" style={{ fontSize: 12 }}>
                    本機每個瀏覽器／視窗各一個，閒置 {LOOPBACK_TOKEN_IDLE_DAYS} 天自動清除
                  </span>
                  {loopbackLastUsedAt ? (
                    <span className="muted" style={{ fontSize: 12 }}>
                      最近使用：{new Date(loopbackLastUsedAt).toLocaleString()}
                    </span>
                  ) : null}
                </div>
                <button type="button" className="btn btn-sm btn-danger" onClick={revokeAllLoopbackTokens}>
                  <Trash2 size={12} /> 全部撤銷
                </button>
              </div>
            ) : null}
            {issuedTokens.map(t => (
              <div key={t.id} className="row-between card" style={{ padding: '8px 12px' }}>
                <div className="row">
                  <span className="badge">{t.kind}</span>
                  <strong>{t.label}</strong>
                  <span className="muted">{memberNameById.get(t.memberId) ?? t.memberId}</span>
                  {t.lastUsedAt ? (
                    <span className="muted" style={{ fontSize: 12 }}>
                      最近使用：{new Date(t.lastUsedAt).toLocaleString()}
                    </span>
                  ) : null}
                </div>
                <button type="button" className="btn btn-sm btn-danger" onClick={() => revokeToken(t.id)}>
                  <Trash2 size={12} /> 撤銷
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
