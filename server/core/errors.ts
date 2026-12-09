/**
 * @file Structured HTTP application error carrying status code and optional machine-readable details.
 */

/** Domain or HTTP error translated into a `{ error, ...details }` JSON response. */
export class AppError extends Error {
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(status: number, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.details = details;
  }
}
