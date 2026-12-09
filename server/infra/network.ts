/**
 * @file True loopback detection, Host/Origin validation (anti-DNS-rebinding & CSRF) and LAN/VPN endpoint discovery.
 */
import type { IncomingMessage } from 'node:http';
import { BlockList, isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';
import type { NetworkConfig, ReachableEndpoint } from '../../shared/domain/platform.ts';

const lanNetwork = new BlockList();
lanNetwork.addSubnet('192.168.0.0', 16);
lanNetwork.addSubnet('10.0.0.0', 8);

const vpnNetwork = new BlockList();
vpnNetwork.addSubnet('100.64.0.0', 10);
vpnNetwork.addSubnet('172.16.0.0', 12);

/** Default locked-down network configuration: local-only loopback until explicitly enabled. */
export function defaultNetworkConfig(demoPortStart = 4900): NetworkConfig {
  return {
    remoteEnabled: false,
    allowedHosts: [],
    demoPortStart,
  };
}

/** Strips `::ffff:` IPv4-mapped prefix and trims whitespace. */
export function normalizeIp(address?: string): string {
  if (!address) return '';
  const trimmed = address.trim();
  if (trimmed.toLowerCase().startsWith('::ffff:')) {
    const inner = trimmed.slice(7);
    if (isIPv4(inner)) return inner;
  }
  return trimmed;
}

/** True when an IP address is a loopback address (`127.0.0.1` or `::1`). */
export function isLoopbackIp(address?: string): boolean {
  const norm = normalizeIp(address);
  return norm === '127.0.0.1' || norm === '::1';
}

function parseHostHeader(raw?: string): { host: string; port: string } | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || /\s|\//.test(trimmed)) return null;
  if (trimmed.startsWith('[')) {
    const endBracket = trimmed.indexOf(']');
    if (endBracket < 0) return null;
    const host = trimmed.slice(0, endBracket + 1);
    const rest = trimmed.slice(endBracket + 1);
    if (!rest) return { host, port: '' };
    if (!rest.startsWith(':')) return null;
    const port = rest.slice(1);
    return /^\d{1,5}$/.test(port) ? { host, port } : null;
  }
  const colon = trimmed.lastIndexOf(':');
  if (colon < 0) return { host: trimmed, port: '' };
  if (trimmed.indexOf(':') !== colon) return null;
  const host = trimmed.slice(0, colon);
  const port = trimmed.slice(colon + 1);
  return /^\d{1,5}$/.test(port) ? { host, port } : null;
}

/**
 * True ONLY when all three criteria hold:
 * 1. Remote socket address is loopback (`127.0.0.1` / `::1`)
 * 2. `Host` header is `localhost`, `127.0.0.1`, or `[::1]` with the server's exact port
 * 3. No `X-Forwarded-For` or `Forwarded` proxy headers are present
 */
export function isTrueLoopbackRequest(request: IncomingMessage, serverPort: number): boolean {
  if (!isLoopbackIp(request.socket.remoteAddress)) return false;
  if (request.headers['x-forwarded-for'] !== undefined || request.headers.forwarded !== undefined) return false;
  const parsed = parseHostHeader(request.headers.host);
  if (!parsed) return false;
  const isLocalHostName = parsed.host === 'localhost' || parsed.host === '127.0.0.1' || parsed.host === '[::1]';
  if (!isLocalHostName) return false;
  const expectedPort = String(serverPort);
  if (parsed.port) return parsed.port === expectedPort;
  return serverPort === 80;
}

/** Lists all non-internal IPv4 addresses on this machine. */
export function localMachineIpv4s(): string[] {
  const result = new Set<string>();
  const ifaces = networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    for (const info of entries ?? []) {
      if (info.family === 'IPv4' && !info.internal) {
        result.add(info.address);
      }
    }
  }
  return [...result];
}

/** Normalizes a user-configured allowed host entry (strips scheme and path, lowercases). */
export function normalizeAllowedHost(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');
}

/** Validates whether a `Host` header is permitted for the given server port and network config. */
export function isHostAllowed(requestHost: string | undefined, serverPort: number, config: NetworkConfig): boolean {
  const parsed = parseHostHeader(requestHost);
  if (!parsed) return false;
  const expectedPort = String(serverPort);
  const portMatches = parsed.port ? parsed.port === expectedPort : serverPort === 80 || serverPort === 443;

  if ((parsed.host === 'localhost' || parsed.host === '127.0.0.1' || parsed.host === '[::1]') && portMatches) {
    return true;
  }
  if (!config.remoteEnabled) return false;

  if (portMatches && localMachineIpv4s().includes(parsed.host)) return true;

  for (const rawAllowed of config.allowedHosts) {
    const allowed = parseHostHeader(normalizeAllowedHost(rawAllowed));
    if (!allowed) continue;
    if (allowed.host !== parsed.host) continue;
    if (allowed.port) {
      if (parsed.port === allowed.port) return true;
    } else if (portMatches) {
      return true;
    }
  }
  return false;
}

/** Validates that a browser `Origin` header matches the exact host and port of the main UI server. */
export function isOriginAllowed(origin: string | undefined, requestHost: string | undefined): boolean {
  if (!origin) return true;
  if (!requestHost) return false;
  try {
    const parsedOrigin = new URL(origin);
    if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') return false;
    return parsedOrigin.host.toLowerCase() === requestHost.trim().toLowerCase();
  } catch {
    return false;
  }
}

/** Builds the list of reachable endpoints for Settings UI and pairing QR codes. */
export function discoverReachableEndpoints(port: number, config: NetworkConfig): ReachableEndpoint[] {
  const endpoints: ReachableEndpoint[] = [
    { url: `http://127.0.0.1:${port}`, host: `127.0.0.1:${port}`, kind: 'local' },
  ];
  if (!config.remoteEnabled) return endpoints;
  const seen = new Set<string>([`127.0.0.1:${port}`]);
  for (const ip of localMachineIpv4s()) {
    const hostPort = `${ip}:${port}`;
    if (seen.has(hostPort)) continue;
    seen.add(hostPort);
    const kind = vpnNetwork.check(ip, 'ipv4') ? 'vpn' : lanNetwork.check(ip, 'ipv4') ? 'lan' : 'custom';
    endpoints.push({ url: `http://${hostPort}`, host: hostPort, kind });
  }
  for (const raw of config.allowedHosts) {
    const normalized = normalizeAllowedHost(raw);
    if (!normalized) continue;
    const hostPort = normalized.includes(':') ? normalized : `${normalized}:${port}`;
    if (seen.has(hostPort)) continue;
    seen.add(hostPort);
    endpoints.push({ url: `http://${hostPort}`, host: hostPort, kind: 'custom' });
  }
  return endpoints;
}
