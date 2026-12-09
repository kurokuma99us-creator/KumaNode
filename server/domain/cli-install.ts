/**
 * @file `kn` CLI distribution for machines without a KumaNode checkout: the server hands out its own bundled
 * `dist-cli/kn.mjs` plus one-line install scripts (PowerShell for Windows, POSIX sh for macOS/Linux) that download it
 * from this server, wire a `kn` command onto the user's PATH and print the matching `kn login` line. It also serves
 * the Windows remote workbench (`dist-remote/KumaNodeRemote.exe`) and a manifest that lets it keep `kn` up to date.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { CliManifest } from '../../shared/domain/platform.ts';

/** Minimum Node.js major version the bundled CLI targets (`esbuild --target=node24`). */
export const CLI_MIN_NODE_MAJOR = 24;

/** Default bundle location, mirroring how `dist/` is resolved for the SPA. */
export function defaultCliBundlePath(): string {
  return resolve(join(process.cwd(), 'dist-cli', 'kn.mjs'));
}

/** Default location of the Windows remote workbench built by `npm run build:remote`. */
export function defaultRemoteClientPath(): string {
  return resolve(join(process.cwd(), 'dist-remote', 'KumaNodeRemote.exe'));
}

/** True when `filePath` exists as a regular file. */
export function isRegularFile(filePath: string): boolean {
  try {
    return existsSync(filePath) && statSync(filePath).isFile();
  } catch {
    return false;
  }
}

/** True when the bundled CLI exists as a regular file. */
export function isCliBundleAvailable(bundlePath: string): boolean {
  return isRegularFile(bundlePath);
}

const digestCache = new Map<string, { mtimeMs: number; size: number; sha256: string }>();

/** SHA-256 of a file, recomputed only when its size or mtime changes (a rebuilt bundle). */
function fileDigest(filePath: string): { sha256: string; bytes: number } | null {
  try {
    const stat = statSync(filePath);
    if (!stat.isFile()) return null;
    const cached = digestCache.get(filePath);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return { sha256: cached.sha256, bytes: stat.size };
    }
    const sha256 = createHash('sha256').update(readFileSync(filePath)).digest('hex');
    digestCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, sha256 });
    return { sha256, bytes: stat.size };
  } catch {
    return null;
  }
}

/** What this server can hand out, with hashes so clients can tell whether their copy is current. */
export function buildCliManifest(bundlePath: string, remoteClientPath: string): CliManifest {
  const kn = fileDigest(bundlePath);
  const remote = fileDigest(remoteClientPath);
  return {
    minNodeMajor: CLI_MIN_NODE_MAJOR,
    kn: kn ? { available: true, ...kn } : { available: false },
    remoteClient: remote ? { available: true, ...remote } : { available: false },
  };
}

/**
 * Origin the caller reached this server on, used inside install scripts. The Host header has already passed the
 * allowlist; `X-Forwarded-Proto` only picks http vs https for a reverse proxy that terminates TLS.
 */
export function requestOrigin(input: { host?: string; forwardedProto?: string | string[]; protocol: string }): string {
  const rawProto = Array.isArray(input.forwardedProto) ? input.forwardedProto[0] : input.forwardedProto;
  const forwarded = rawProto?.split(',')[0]?.trim().toLowerCase();
  const proto =
    forwarded === 'https' || forwarded === 'http' ? forwarded : input.protocol === 'https' ? 'https' : 'http';
  return `${proto}://${input.host ?? '127.0.0.1'}`;
}

function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function shQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * PowerShell installer meant for `irm <origin>/api/cli/install.ps1 | iex` (Windows PowerShell 5.1 and PowerShell 7).
 * Installs to `%LOCALAPPDATA%\KumaNode\bin` (or `KN_INSTALL_DIR`), writes a `kn.cmd` shim and appends the folder to
 * the user PATH unless `KN_INSTALL_SKIP_PATH=1`. The body runs inside a script block so `$ErrorActionPreference` and
 * helper variables stay out of the caller's session.
 */
export function buildPowerShellInstaller(origin: string): string {
  return `# KumaNode kn CLI installer (Windows)
& {
  $ErrorActionPreference = 'Stop'
  $base = ${psQuote(origin)}
  $dir = if ($env:KN_INSTALL_DIR) { $env:KN_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'KumaNode\\bin' }

  $nodeMajor = 0
  if (Get-Command node -ErrorAction SilentlyContinue) {
    try { $nodeMajor = [int]((& node -v).Trim().TrimStart('v').Split('.')[0]) } catch { $nodeMajor = 0 }
  }
  if ($nodeMajor -lt ${CLI_MIN_NODE_MAJOR}) {
    Write-Warning 'kn 需要 Node.js ${CLI_MIN_NODE_MAJOR} 以上。請先到 https://nodejs.org/ 安裝，安裝後重新開啟終端機即可使用 kn。'
  }

  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $target = Join-Path $dir 'kn.mjs'
  $tmp = "$target.download"
  Invoke-WebRequest -UseBasicParsing -Uri "$base/api/cli/kn.mjs" -OutFile $tmp
  Move-Item -Force -Path $tmp -Destination $target
  Set-Content -Path (Join-Path $dir 'kn.cmd') -Value '@node "%~dp0kn.mjs" %*' -Encoding ascii

  if ($env:KN_INSTALL_SKIP_PATH -ne '1') {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
    try {
      $raw = [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
      $parts = @($raw -split ';' | Where-Object { $_ })
      if ($parts -notcontains $dir) {
        $key.SetValue('Path', (($parts + $dir) -join ';'), [Microsoft.Win32.RegistryValueKind]::ExpandString)
        # Setting a variable through .NET broadcasts WM_SETTINGCHANGE so newly opened terminals see the new PATH.
        [Environment]::SetEnvironmentVariable('KUMANODE_PATH_REFRESH', '1', 'User')
        [Environment]::SetEnvironmentVariable('KUMANODE_PATH_REFRESH', $null, 'User')
      }
    } finally {
      $key.Close()
    }
    if (@($env:Path -split ';') -notcontains $dir) { $env:Path = "$env:Path;$dir" }
  }

  Write-Host "kn 已安裝到 $dir"
  Write-Host '下一步：向擁有者取得 CLI Token，然後執行：'
  Write-Host "  kn login $base --token <你的 CLI Token>"
}
`;
}

/**
 * POSIX sh installer meant for `curl -fsSL <origin>/api/cli/install.sh | sh`. Installs `kn` (the bundle itself, run
 * through its `#!/usr/bin/env node` banner) into `~/.local/bin` or `KN_INSTALL_DIR`.
 */
export function buildShellInstaller(origin: string): string {
  return `#!/bin/sh
# KumaNode kn CLI installer (macOS / Linux)
set -eu
base=${shQuote(origin)}
dir="\${KN_INSTALL_DIR:-$HOME/.local/bin}"

node_major=0
if command -v node >/dev/null 2>&1; then
  node_major=$(node -v | sed 's/^v//' | cut -d. -f1)
fi
if [ "$node_major" -lt ${CLI_MIN_NODE_MAJOR} ] 2>/dev/null; then
  echo "警告：kn 需要 Node.js ${CLI_MIN_NODE_MAJOR} 以上，請先到 https://nodejs.org/ 安裝。" >&2
fi

mkdir -p "$dir"
curl -fsSL "$base/api/cli/kn.mjs" -o "$dir/kn.download"
mv -f "$dir/kn.download" "$dir/kn"
chmod +x "$dir/kn"

echo "kn 已安裝到 $dir/kn"
case ":$PATH:" in
  *":$dir:"*) ;;
  *) echo "注意：$dir 不在 PATH 裡，請把它加入 shell 設定檔（例如 ~/.zshrc 或 ~/.bashrc）。" ;;
esac
echo "下一步：向擁有者取得 CLI Token，然後執行："
echo "  kn login $base --token <你的 CLI Token>"
`;
}
