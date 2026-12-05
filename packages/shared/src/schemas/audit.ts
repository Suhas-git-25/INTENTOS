import { z } from 'zod';
import { RoleSchema } from './domain.js';

export const AuditEventTypeSchema = z.enum([
  'intent',
  'plan',
  'validation',
  'step_start',
  'step_result',
  'verification',
  'failure',
  'recovery',
  'clarification_requested',
  'clarification_answered',
  'intent_cancelled',
  'intent_expired',
  'completion',
  'role_changed',
  'auth_login',
  'auth_logout',
]);
export type AuditEventType = z.infer<typeof AuditEventTypeSchema>;

export const AuditEventCreateSchema = z.object({
  intentId: z.string().min(1),
  planVersion: z.number().int().positive().default(1),
  type: AuditEventTypeSchema,
  payload: z.record(z.unknown()),
});
export type AuditEventCreate = z.infer<typeof AuditEventCreateSchema>;

export const AuditEventSchema = z.object({
  seq: z.number().int().positive(),
  id: z.string(),
  ts: z.string(),
  intentId: z.string(),
  planVersion: z.number().int().positive(),
  actor: z.string(),
  role: RoleSchema,
  type: AuditEventTypeSchema,
  payload: z.record(z.unknown()),
  prevHash: z.string(),
  hash: z.string(),
});
export type AuditEvent = z.infer<typeof AuditEventSchema>;
