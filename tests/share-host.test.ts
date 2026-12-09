/** @file Demo links printed by the CLI use a LAN IP instead of loopback so other devices can open them. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pickLanIpv4, shareHost } from '../cli/share-host.ts';

const ifaces = {
  lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
  vEthernet: [{ address: '172.20.0.1', family: 'IPv4', internal: false }],
  apipa: [{ address: '169.254.3.4', family: 'IPv4', internal: false }],
  wifi: [
    { address: 'fe80::1', family: 'IPv6', internal: false },
    { address: '192.168.1.20', family: 'IPv4', internal: false },
  ],
};

describe('shareHost', () => {
  it('replaces loopback with the LAN IPv4, preferring 192.168.x', () => {
    assert.equal(shareHost('http://127.0.0.1:4886', ifaces), '192.168.1.20');
    assert.equal(shareHost('http://localhost:4886', ifaces), '192.168.1.20');
  });
  it('keeps a non-loopback server host as is', () => {
    assert.equal(shareHost('http://10.0.0.5:4886', ifaces), '10.0.0.5');
  });
  it('falls back to loopback when there is no LAN address', () => {
    assert.equal(shareHost('http://127.0.0.1:4886', { lo: ifaces.lo }), '127.0.0.1');
    assert.equal(pickLanIpv4({ apipa: ifaces.apipa }), '169.254.3.4');
  });
});
