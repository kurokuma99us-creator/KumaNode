/**
 * @file Picks the host to print in shareable URLs (Demo links): when the CLI talks to the server over loopback,
 * a LAN IPv4 of this machine is used instead so phones and other devices on the network can open the link.
 */
import { networkInterfaces } from 'node:os';

type Iface = { address: string; family: string | number; internal: boolean };

function rank(address: string): number {
  if (address.startsWith('192.168.')) return 0;
  if (address.startsWith('10.')) return 1;
  const [a, b] = address.split('.').map(Number);
  if (a === 172 && b !== undefined && b >= 16 && b <= 31) return 2;
  if (address.startsWith('169.254.')) return 9;
  return 3;
}

/** Returns the best LAN IPv4 among the given interfaces, or undefined when there is none. */
export function pickLanIpv4(ifaces: Record<string, Iface[] | undefined>): string | undefined {
  const candidates: string[] = [];
  for (const entries of Object.values(ifaces)) {
    for (const info of entries ?? []) {
      const isV4 = info.family === 'IPv4' || info.family === 4;
      if (isV4 && !info.internal) candidates.push(info.address);
    }
  }
  candidates.sort((x, y) => rank(x) - rank(y));
  return candidates.find(address => rank(address) < 9) ?? candidates[0];
}

/** Host for URLs meant to be opened elsewhere: the server host, or this machine's LAN IP when that host is loopback. */
export function shareHost(baseUrl: string, ifaces: Record<string, Iface[] | undefined> = networkInterfaces()): string {
  const host = new URL(baseUrl).hostname;
  const loopback = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  if (!loopback) return host;
  return pickLanIpv4(ifaces) ?? host;
}
