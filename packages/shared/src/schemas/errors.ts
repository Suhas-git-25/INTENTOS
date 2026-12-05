import { z } from 'zod';

export const ErrorCodeSchema = z.enum([
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'PRECONDITION_FAILED',
  'NO_FAILED_TRANSACTIONS',
  'INTENT_NOT_AWAITING_CLARIFICATION',
  'STALE_QUESTION',
  'INTENT_EXPIRED',
  'PLANNER_TIMEOUT',
  'PLANNER_UNAVAILABLE',
  'GATEWAY_TIMEOUT',
  'INTERNAL_ERROR',
]);

export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const AppErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  retryable: z.boolean(),
  details: z.record(z.unknown()).optional(),
});

export type AppError = z.infer<typeof AppErrorSchema>;

export class AppException extends Error {
  public readonly statusCode: number;
  public readonly appError: AppError;

  constructor(
    statusCode: number,
    code: ErrorCode | string,
    message: string,
    retryable = false,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppException';
    this.statusCode = statusCode;
    this.appError = details ? { code, message, retryable, details } : { code, message, retryable };
  }
}

export function createAppError(
  code: ErrorCode | string,
  message: string,
  retryable = false,
  details?: Record<string, unknown>,
): AppError {
  return details ? { code, message, retryable, details } : { code, message, retryable };
}
