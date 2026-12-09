/**
 * @file Count of items waiting for the user (pending proposal versions and open blockers on active nodes, the same
 * set the inbox lists), shown as a number on the tab title, the favicon, an installed web app's icon and the
 * Windows desktop app's taskbar button.
 */
import { useEffect } from 'react';
import type { WorkspaceSnapshot } from '../../shared/domain/platform.ts';

/** Number of inbox items: latest proposal versions still pending plus unresolved blockers, on active nodes only. */
export function countWaitingItems(workspace: WorkspaceSnapshot | null): number {
  if (!workspace) return 0;
  const activeProjects = new Set(workspace.projects.filter(p => p.lifecycle === 'active').map(p => p.id));
  const activeNodes = new Set(
    workspace.nodes.filter(n => n.lifecycle === 'active' && activeProjects.has(n.projectId)).map(n => n.id),
  );
  let count = 0;
  for (const proposal of workspace.proposals) {
    if (!activeNodes.has(proposal.nodeId)) continue;
    if (proposal.versions[proposal.versions.length - 1]?.state === 'pending') count++;
  }
  for (const log of workspace.progressLogs) {
    if (log.kind === 'blocker' && !log.resolvedAt && activeNodes.has(log.nodeId)) count++;
  }
  return count;
}

/** Title shown in the browser tab and the desktop window, e.g. `(3) KumaNode`. */
export function badgeTitle(count: number, base = 'KumaNode'): string {
  return count > 0 ? `(${count > 99 ? '99+' : count}) ${base}` : base;
}

type WebViewHost = { chrome?: { webview?: { postMessage(message: string): void } } };
type BadgeNavigator = Navigator & { setAppBadge?(count?: number): Promise<void>; clearAppBadge?(): Promise<void> };

const ICON_URL = '/kumanode-icon.svg';
let iconImage: HTMLImageElement | null = null;

function drawFavicon(count: number): void {
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) return;
  if (count === 0) {
    link.type = 'image/svg+xml';
    link.href = ICON_URL;
    return;
  }
  const paint = (img: HTMLImageElement) => {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(img, 0, 0, size, size);
    const r = 19;
    ctx.fillStyle = '#e5484d';
    ctx.beginPath();
    ctx.arc(size - r, r, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${count > 9 ? 22 : 28}px "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(count > 99 ? '99' : String(count), size - r, r + 1);
    link.type = 'image/png';
    link.href = canvas.toDataURL('image/png');
  };
  if (iconImage?.complete) {
    paint(iconImage);
    return;
  }
  iconImage = new Image();
  iconImage.onload = () => paint(iconImage as HTMLImageElement);
  iconImage.src = ICON_URL;
}

/** Publishes the waiting-item count everywhere the user might glance at. */
export function useAttentionBadge(workspace: WorkspaceSnapshot | null): void {
  const count = countWaitingItems(workspace);
  useEffect(() => {
    document.title = badgeTitle(count);
    drawFavicon(count);
    // Installed web apps (needs a secure context: https or this machine's own localhost).
    const nav = navigator as BadgeNavigator;
    if (count > 0) void nav.setAppBadge?.(count).catch(() => undefined);
    else void nav.clearAppBadge?.().catch(() => undefined);
    // The Windows desktop app hosts this page in WebView2 and draws the number on its taskbar button.
    (window as WebViewHost).chrome?.webview?.postMessage(JSON.stringify({ type: 'kn-badge', count }));
  }, [count]);
}
