/** @file Rewrites loopback links so they open from other devices too. */
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * Links to this machine's loopback (`127.0.0.1`, `localhost`) only open on the host itself; when the page was
 * loaded from another device, point them at the host name the page came from instead.
 */
export function reachableUrl(
  href: string,
  pageHost = typeof window === 'undefined' ? '' : window.location.hostname,
): string {
  try {
    const url = new URL(href);
    if (!LOOPBACK_HOSTS.has(url.hostname) || !pageHost || LOOPBACK_HOSTS.has(pageHost)) return href;
    url.hostname = pageHost;
    return url.toString();
  } catch {
    return href;
  }
}
