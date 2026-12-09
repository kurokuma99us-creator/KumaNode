/**
 * @file Zero-dependency argv parser and UTF-8 text/file/stdin option readers for `kn` CLI.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CliError, EXIT_ERROR } from './config.ts';

export type ParsedArgs = {
  positionals: string[];
  flags: Map<string, string[]>;
  booleans: Set<string>;
};

const BOOLEAN_FLAGS = new Set([
  'json',
  'wait',
  'dry-run',
  'all',
  'all-projects',
  'dirty',
  'force',
  'history',
  'multi',
  'help',
  'h',
]);

/** Parses CLI arguments into positional tokens, repeated string flags and boolean switches. */
export function parseArgv(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string[]>();
  const booleans = new Set<string>();

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === undefined) continue;
    if (token === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (token.startsWith('--')) {
      const body = token.slice(2);
      const eq = body.indexOf('=');
      if (eq > 0) {
        const key = body.slice(0, eq);
        const val = body.slice(eq + 1);
        const arr = flags.get(key) ?? [];
        arr.push(val);
        flags.set(key, arr);
        continue;
      }
      if (BOOLEAN_FLAGS.has(body)) {
        booleans.add(body);
        continue;
      }
      const next = argv[i + 1];
      if (next === undefined) {
        throw new CliError(EXIT_ERROR, `參數 --${body} 缺少值`);
      }
      i++;
      const arr = flags.get(body) ?? [];
      arr.push(next);
      flags.set(body, arr);
      continue;
    }
    if (token === '-h') {
      booleans.add('help');
      continue;
    }
    positionals.push(token);
  }
  return { positionals, flags, booleans };
}

export function getFlag(parsed: ParsedArgs, name: string): string | undefined {
  const arr = parsed.flags.get(name);
  return arr && arr.length > 0 ? arr[arr.length - 1] : undefined;
}

export function getFlags(parsed: ParsedArgs, name: string): string[] {
  return parsed.flags.get(name) ?? [];
}

export function hasFlag(parsed: ParsedArgs, name: string): boolean {
  return parsed.booleans.has(name) || parsed.flags.has(name);
}

/** Reads UTF-8 text from an inline flag or a file path (`-` reads standard input). */
export function readTextInput(inlineVal: string | undefined, fileVal: string | undefined): string | undefined {
  if (fileVal !== undefined) {
    if (fileVal === '-') {
      return readFileSync(0, 'utf8');
    }
    try {
      return readFileSync(resolve(fileVal), 'utf8');
    } catch {
      throw new CliError(EXIT_ERROR, `無法讀取文字檔案：${fileVal}`);
    }
  }
  return inlineVal;
}
