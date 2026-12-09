/**
 * @file Safe relative path validation, filename sanitization and H5-complete MIME type resolution.
 */
import { extname, posix } from 'node:path';
import { AppError } from '../core/errors.ts';

/**
 * Validates and normalizes a relative path (no leading slash, no Windows drive prefix, no `..`, no null bytes).
 */
export function validateSafeRelPath(raw: string): string {
  if (!raw || raw.includes('\0')) throw new AppError(422, `不合法的路徑：${raw}`);
  const unified = raw.replace(/\\/g, '/').trim();
  if (unified.startsWith('/') || /^[a-zA-Z]:/.test(unified)) {
    throw new AppError(422, `不可使用絕對路徑：${raw}`);
  }
  const segments = unified.split('/');
  if (segments.some(seg => seg === '..' || seg === '')) {
    const cleaned = unified.replace(/^(\.\/)+/, '').replace(/\/+$/, '');
    const reSplit = cleaned.split('/');
    if (!cleaned || reSplit.some(seg => seg === '..' || seg === '.' || seg === '')) {
      throw new AppError(422, `路徑不可包含上層目錄穿越：${raw}`);
    }
    return posix.normalize(cleaned);
  }
  const normalized = posix.normalize(unified);
  if (normalized === '.' || normalized === '..' || normalized.startsWith('../') || normalized.startsWith('/')) {
    throw new AppError(422, `不合法的相對路徑：${raw}`);
  }
  return normalized;
}

/** Sanitizes an uploaded filename while preserving its extension. */
export function sanitizeFilename(raw: string): string {
  const base = raw.replace(/\\/g, '/').split('/').pop() ?? 'file';
  const cleaned = base
    .replace(/[^\p{L}\p{N}._-]+/gu, '_')
    .replace(/^_+/, '')
    .slice(0, 120);
  return cleaned || 'file';
}

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.atlas': 'text/plain; charset=utf-8',
  '.skel': 'application/octet-stream',
  '.ktx2': 'image/ktx2',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.pdf': 'application/pdf',
  '.xml': 'application/xml; charset=utf-8',
  '.zip': 'application/zip',
};

/** Returns the Content-Type for a static asset or Demo file. */
export function mimeForPath(filePath: string): string {
  const ext = extname(filePath).toLowerCase();
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

/** True only for safe raster image types allowed to render inline; HTML and SVG force download. */
export function isSafeInlineImageMime(mime: string): boolean {
  const base = mime.split(';')[0]?.trim().toLowerCase() ?? '';
  return base === 'image/png' || base === 'image/jpeg' || base === 'image/webp' || base === 'image/gif';
}

/** True for audio/video types that `<audio>`/`<video>` play inline; media elements cannot execute script. */
export function isInlineMediaMime(mime: string): boolean {
  const base = mime.split(';')[0]?.trim().toLowerCase() ?? '';
  return base.startsWith('audio/') || base.startsWith('video/');
}
