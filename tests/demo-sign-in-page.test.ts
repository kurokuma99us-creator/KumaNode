import assert from 'node:assert/strict';
import test from 'node:test';
import { demoSignInPage } from '../server/domain/demo-service.ts';

test('Demo sign-in page links KN on the same host with only the KN port', () => {
  const page = demoSignInPage('192.168.1.20:4900', 4886);
  assert.ok(page.includes('href="http://192.168.1.20:4886/"'));
  assert.ok(!page.includes(':4900'));
});

test('Demo sign-in page handles a host header without a port', () => {
  assert.ok(demoSignInPage('kn.local', 4886).includes('href="http://kn.local:4886/"'));
});

test('Demo sign-in page omits the link when the KN port is unknown', () => {
  assert.ok(!demoSignInPage('192.168.1.20:4900', undefined).includes('<a '));
});
