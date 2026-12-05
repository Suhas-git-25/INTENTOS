import { z } from 'zod';

export const RoleSchema = z.enum(['analyst', 'admin']);
export type Role = z.infer<typeof RoleSchema>;

export const PermissionSchema = z.enum(['read', 'analyze', 'export', 'write_payment']);
export type Permission = z.infer<typeof PermissionSchema>;

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  analyst: ['read', 'analyze', 'export'],
  admin: ['read', 'analyze', 'export', 'write_payment'],
};

export const ViewSchema = z.enum(['transactions', 'reports', 'audit']);
export type View = z.infer<typeof ViewSchema>;

export const TransactionStatusSchema = z.enum([
  'success',
  'failed',
  'pending',
  'refunded',
  'partially_refunded',
]);
export type TransactionStatus = z.infer<typeof TransactionStatusSchema>;

export const FailureCodeSchema = z.enum([
  'GATEWAY_TIMEOUT',
  'INSUFFICIENT_FUNDS',
  'CARD_DECLINED',
  '3DS_FAILED',
  'RISK_BLOCKED',
  'BANK_DOWNTIME',
]);
export type FailureCode = z.infer<typeof FailureCodeSchema>;

export const GatewaySchema = z.enum(['PAYGATE-A', 'PAYGATE-B', 'UPI-RAIL']);
export type Gateway = z.infer<typeof GatewaySchema>;

export const PaymentMethodSchema = z.enum(['card', 'upi', 'netbanking']);
export type PaymentMethod = z.infer<typeof PaymentMethodSchema>;

export const DateRangeEnumSchema = z.enum(['today', 'yesterday', 'last_7d', 'last_month']);
export type DateRangeEnum = z.infer<typeof DateRangeEnumSchema>;

export const DateRangeObjectSchema = z
  .object({
    from: z.string().min(1).describe('Start date (YYYY-MM-DD in business TZ) or ISO-8601 datetime with offset/Z'),
    to: z.string().min(1).describe('Exclusive end date (YYYY-MM-DD in business TZ) or ISO-8601 datetime with offset/Z'),
  })
  .strict();

export const DateRangeSpecSchema = z
  .union([DateRangeEnumSchema, DateRangeObjectSchema])
  .describe("Relative calendar period ('today'|'yesterday'|'last_7d'|'last_month') or explicit {from,to} range");
export type DateRangeSpec = z.infer<typeof DateRangeSpecSchema>;

export const ResolvedRangeSchema = z.object({
  from: z.string(),
  to: z.string(),
  label: z.string(),
  tz: z.string(),
});
export type ResolvedRange = z.infer<typeof ResolvedRangeSchema>;

export const TransactionFiltersSchema = z
  .object({
    status: TransactionStatusSchema.optional().describe('Transaction status filter'),
    merchantId: z.string().min(1).optional().describe('Merchant ID such as M-ACME'),
    minAmountPaise: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe('Minimum amount in integer paise (1 INR = 100 paise)'),
    maxAmountPaise: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe('Maximum amount in integer paise (1 INR = 100 paise)'),
    failureCode: FailureCodeSchema.optional().describe('Specific payment failure code'),
    gateway: GatewaySchema.optional().describe('Payment gateway identifier'),
  })
  .strict()
  .refine(
    (f) =>
      f.minAmountPaise === undefined ||
      f.maxAmountPaise === undefined ||
      f.minAmountPaise <= f.maxAmountPaise,
    {
      message: 'minAmountPaise must be less than or equal to maxAmountPaise',
      path: ['minAmountPaise'],
    },
  );
export type TransactionFilters = z.infer<typeof TransactionFiltersSchema>;

export const UserSchema = z.object({
  id: z.string(),
  email: z.string().email().optional(),
  name: z.string(),
  role: RoleSchema,
});
export type User = z.infer<typeof UserSchema>;

export const MerchantSchema = z.object({
  id: z.string(),
  name: z.string(),
  category: z.string(),
});
export type Merchant = z.infer<typeof MerchantSchema>;

export const TransactionSchema = z.object({
  id: z.string(),
  merchantId: z.string(),
  merchantName: z.string().optional(),
  customerRef: z.string(),
  amountPaise: z.number().int().nonnegative(),
  currency: z.string(),
  status: TransactionStatusSchema,
  failureCode: FailureCodeSchema.nullable(),
  gateway: GatewaySchema,
  method: PaymentMethodSchema,
  attempts: z.number().int().positive(),
  createdAt: z.string(),
  refundedPaise: z.number().int().nonnegative().optional(),
});
export type Transaction = z.infer<typeof TransactionSchema>;

export const PaymentEventSchema = z.object({
  id: z.string(),
  transactionId: z.string(),
  ts: z.string(),
  kind: z.string(),
  detail: z.string(),
  gateway: z.string(),
});
export type PaymentEvent = z.infer<typeof PaymentEventSchema>;
