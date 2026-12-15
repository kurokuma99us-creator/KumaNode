/**
 * @file Portable storage of project `localPath`: paths on the same drive as the KN root are stored relative to it
 * (e.g. `..\MyGame`) and resolved back to absolute on read, so moving KN together with its sibling
 * projects (another drive, a renamed parent folder) keeps every `localPath` valid.
 */
import { realpathSync } from 'node:fs';
import { dirname, isAbsolute, normalize, parse, relative, resolve } from 'node:path';

/** Real path (junctions/symlinks resolved) when the path exists, otherwise the plain absolute path. */
export function realPathOrResolved(path: string): string {
  const absolute = resolve(path);
  try {
    return realpathSync(absolute);
  } catch {
    return absolute;
  }
}

/** Base directory relative `localPath` values are anchored to: the KN root, i.e. the data directory's parent. */
export function localPathBase(dataDirectory: string): string {
  return dirname(realPathOrResolved(dataDirectory));
}

/** Converts a user-supplied `localPath` into its stored form (relative when on the same drive as `base`). */
export function toStoredLocalPath(raw: string, base: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (!isAbsolute(trimmed)) return normalize(trimmed);
  const real = realPathOrResolved(trimmed);
  if (parse(real).root.toLowerCase() !== parse(base).root.toLowerCase()) return real;
  return relative(base, real) || '.';
}

/** Resolves a stored `localPath` to the absolute path used by Git inspection, rules sync and briefs. */
export function resolveStoredLocalPath(stored: string, base: string): string {
  const trimmed = stored.trim();
  if (!trimmed) return '';
  return isAbsolute(trimmed) ? trimmed : resolve(base, trimmed);
}
