/**
 * @file Typed fetch client for the KumaNode web SPA (`credentials: 'same-origin'`, zero external dependencies).
 */

async function parseError(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    if (typeof data.error === 'string' && data.error) return data.error;
  } catch {
    // ignore parse failure
  }
  return `請求失敗 (HTTP ${res.status})`;
}

/** Sends a JSON API request to the KumaNode server on the same origin. */
export async function apiJson<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as T;
}

/** Uploads a `FormData` payload (such as a node attachment) to the KumaNode server. */
export async function apiUpload<T>(path: string, form: FormData): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    body: form,
  });
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as T;
}
