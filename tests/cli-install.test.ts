/**
 * @file `kn` CLI distribution: public `/api/cli/*` download and install-script routes, origin/quoting in generated
 * scripts, the settings `cliAvailable` flag, and (on Windows) a real `irm | iex` install into a temp folder.
 */
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { buildPowerShellInstaller, buildShellInstaller, requestOrigin } from '../server/domain/cli-install.ts';
import { startServer } from '../server/index.ts';

const FAKE_BUNDLE = "#!/usr/bin/env node\nconsole.log('fake-kn', process.argv.slice(2).join(' '));\n";

test('requestOrigin honours X-Forwarded-Proto only for http/https', () => {
  assert.equal(requestOrigin({ host: 'kn.example:4886', protocol: 'http' }), 'http://kn.example:4886');
  assert.equal(
    requestOrigin({ host: 'kn.example', forwardedProto: 'https, http', protocol: 'http' }),
    'https://kn.example',
  );
  assert.equal(requestOrigin({ host: 'kn.example', forwardedProto: 'gopher', protocol: 'http' }), 'http://kn.example');
});

test('install scripts embed the origin as a safely quoted literal', () => {
  const ps = buildPowerShellInstaller("http://o'neil:4886");
  assert.match(ps, /\$base = 'http:\/\/o''neil:4886'/);
  const sh = buildShellInstaller("http://o'neil:4886");
  assert.ok(sh.includes(`base='http://o'\\''neil:4886'`));
});

test('server hands out kn.mjs and install scripts without a token', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'kn-cli-dist-data-'));
  const bundleDir = mkdtempSync(join(tmpdir(), 'kn-cli-dist-bundle-'));
  const installDir = mkdtempSync(join(tmpdir(), 'kn-cli-dist-install-'));
  const bundlePath = join(bundleDir, 'kn.mjs');
  const running = await startServer({
    port: 0,
    dataDirectory: dataDir,
    writeDiscovery: false,
    enableDemoListeners: false,
    enableBackupScheduler: false,
    cliBundlePath: bundlePath,
  });
  try {
    const base = running.url;

    // Not built yet: routes say how to fix it and settings report it.
    const missing = await fetch(`${base}/api/cli/install.ps1`);
    assert.equal(missing.status, 404);
    assert.match(((await missing.json()) as { error: string }).error, /npm run build:cli/);
    const before = (await (await fetch(`${base}/api/settings`)).json()) as { cliAvailable: boolean };
    assert.equal(before.cliAvailable, false);

    writeFileSync(bundlePath, FAKE_BUNDLE, 'utf8');

    const after = (await (await fetch(`${base}/api/settings`)).json()) as { cliAvailable: boolean };
    assert.equal(after.cliAvailable, true);

    const bundle = await fetch(`${base}/api/cli/kn.mjs`);
    assert.equal(bundle.status, 200);
    assert.match(bundle.headers.get('content-disposition') ?? '', /kn\.mjs/);
    assert.equal(await bundle.text(), FAKE_BUNDLE);

    const ps = await fetch(`${base}/api/cli/install.ps1`);
    assert.equal(ps.status, 200);
    assert.match(ps.headers.get('content-type') ?? '', /charset=utf-8/);
    const psText = await ps.text();
    assert.ok(psText.includes(`$base = '${base}'`));
    assert.ok(psText.includes(`kn login $base --token`));

    const proxied = await (
      await fetch(`${base}/api/cli/install.sh`, { headers: { 'X-Forwarded-Proto': 'https' } })
    ).text();
    assert.ok(proxied.includes(`base='${base.replace('http://', 'https://')}'`));

    if (process.platform === 'win32') {
      // Async on purpose: the server under test shares this process, so a sync child would deadlock its `irm`.
      await promisify(execFile)(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', `irm '${base}/api/cli/install.ps1' | iex`],
        {
          env: { ...process.env, KN_INSTALL_DIR: installDir, KN_INSTALL_SKIP_PATH: '1' },
          timeout: 60_000,
          windowsHide: true,
        },
      );
      assert.equal(readFileSync(join(installDir, 'kn.mjs'), 'utf8'), FAKE_BUNDLE);
      const shim = join(installDir, 'kn.cmd');
      assert.ok(existsSync(shim));
      const out = execFileSync('cmd.exe', ['/d', '/c', shim, 'hello', 'world'], {
        encoding: 'utf8',
        windowsHide: true,
      });
      assert.match(out, /fake-kn hello world/);
    }
  } finally {
    await running.close();
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(bundleDir, { recursive: true, force: true });
    rmSync(installDir, { recursive: true, force: true });
  }
});
