/**
 * @file Reserved lightweight Host Bridge contract for optional future desktop/mobile native shells.
 */

export type KumaNodeHostBridge = {
  notify?: (title: string, body: string) => void;
};

/** Optional bridge injected by a native wrapper; undefined in standard browsers. */
export function getHostBridge(): KumaNodeHostBridge | undefined {
  const win = window as Window & { KumaNodeHost?: KumaNodeHostBridge };
  return win.KumaNodeHost;
}
