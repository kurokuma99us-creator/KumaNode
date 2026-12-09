/**
 * @file Safe extraction of messages and properties from unknown thrown values without `as Error` casts.
 */

/** Extracts a human-readable message from any thrown value. */
export function errorMessage(error: unknown, fallback = '未知錯誤'): string {
  if (error instanceof Error) return error.message || fallback;
  if (typeof error === 'string' && error.trim()) return error;
  if (typeof error === 'object' && error !== null) {
    const message = Reflect.get(error, 'message');
    if (typeof message === 'string' && message.trim()) return message;
  }
  return fallback;
}

/** Reads an arbitrary property off an unknown object-like error value. */
export function errorProperty(error: unknown, key: string): unknown {
  if (typeof error === 'object' && error !== null) {
    return Reflect.get(error, key);
  }
  return undefined;
}
