/**
 * @file Structured JSONL server logger writing `<data>/logs/kn-YYYY-MM-DD.jsonl` with 7-day retention.
 */
import { appendFileSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { errorProperty } from '../../shared/error-message.ts';
import { formatLocalIsoOffset } from '../../shared/time.ts';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogFields = Record<string, unknown>;

const levelRank: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const DEFAULT_RETENTION_DAYS = 7;

function parseLevel(value: string | undefined): LogLevel | undefined {
  if (value === 'debug' || value === 'info' || value === 'warn' || value === 'error') return value;
  return undefined;
}

const state: { directory?: string; level: LogLevel } = {
  level: parseLevel(process.env.KN_LOG_LEVEL) ?? 'info',
};

function serializeError(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    const code = errorProperty(error, 'code');
    return {
      name: error.name,
      message: error.message,
      ...(code === undefined ? {} : { code }),
      stack: error.stack,
    };
  }
  return { message: String(error) };
}

function normalize(fields: LogFields | undefined): LogFields {
  if (!fields) return {};
  const { error, ...rest } = fields;
  return error === undefined ? rest : { ...rest, err: serializeError(error) };
}

function write(level: LogLevel, scope: string, message: string, fields?: LogFields): void {
  if (levelRank[level] < levelRank[state.level]) return;
  const timestamp = formatLocalIsoOffset(new Date(), { includeMs: true });
  const line = `${JSON.stringify({ ts: timestamp, level, scope, msg: message, ...normalize(fields) })}\n`;
  if (state.directory) {
    try {
      appendFileSync(join(state.directory, `kn-${timestamp.slice(0, 10)}.jsonl`), line);
    } catch (error) {
      process.stderr.write(`log write failed: ${serializeError(error).message}\n`);
    }
  }
  if (levelRank[level] >= levelRank.warn) process.stderr.write(line);
}

function pruneOldLogs(directory: string, retentionDays: number): void {
  const cutoff = Date.now() - retentionDays * 86_400_000;
  for (const name of readdirSync(directory)) {
    if (!/^kn-\d{4}-\d{2}-\d{2}\.jsonl$/.test(name)) continue;
    const file = join(directory, name);
    try {
      if (statSync(file).mtimeMs < cutoff) rmSync(file, { force: true });
    } catch (error) {
      write('debug', 'log.prune', 'old log file could not be removed', { file, error });
    }
  }
}

/** Configures file logging directory and prunes logs older than retention window. */
export function configureLog(options: { directory: string; level?: LogLevel; retentionDays?: number }): void {
  mkdirSync(options.directory, { recursive: true });
  state.directory = options.directory;
  if (options.level) state.level = options.level;
  pruneOldLogs(options.directory, options.retentionDays ?? DEFAULT_RETENTION_DAYS);
}

/** Structured server logger facade. */
export const log = {
  debug: (scope: string, message: string, fields?: LogFields) => write('debug', scope, message, fields),
  info: (scope: string, message: string, fields?: LogFields) => write('info', scope, message, fields),
  warn: (scope: string, message: string, fields?: LogFields) => write('warn', scope, message, fields),
  error: (scope: string, message: string, fields?: LogFields) => write('error', scope, message, fields),
  announce: (scope: string, message: string, fields?: LogFields) => {
    write('info', scope, message, fields);
    process.stdout.write(`${message}\n`);
  },
  degraded:
    (scope: string, fields?: LogFields) =>
    (error: unknown): undefined => {
      write('debug', scope, 'degraded', { ...fields, error });
      return undefined;
    },
  fallback:
    <T>(scope: string, value: T, fields?: LogFields) =>
    (error: unknown): T => {
      write('debug', scope, 'degraded', { ...fields, error });
      return value;
    },
};
