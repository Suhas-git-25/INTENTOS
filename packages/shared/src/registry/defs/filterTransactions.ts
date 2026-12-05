import { z } from 'zod';
import {
  DateRangeSpecSchema,
  FailureCodeSchema,
  GatewaySchema,
  ResolvedRangeSchema,
  TransactionStatusSchema,
} from '../../schemas/domain.js';
import type { ActionDefinition } from '../types.js';

export const FilterTransactionsArgsSchema = z
  .object({
    status: TransactionStatusSchema.optional().describe('Transaction status filter'),
    dateRange: DateRangeSpecSchema.optional().describe('Calendar date range'),
    merchantId: z.string().min(1).optional().describe('Merchant ID (e.g., M-ACME)'),
    minAmountPaise: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe('Minimum amount in integer paise (INR * 100)'),
    maxAmountPaise: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe('Maximum amount in integer paise (INR * 100)'),
    failureCode: FailureCodeSchema.optional().describe('Failure code filter'),
    gateway: GatewaySchema.optional().describe('Payment gateway filter'),
  })
  .strict()
  .refine(
    (f) =>
      f.minAmountPaise === undefined ||
      f.maxAmountPaise === undefined ||
      f.minAmountPaise <= f.maxAmountPaise,
    {
      message: 'minAmountPaise must be <= maxAmountPaise',
      path: ['minAmountPaise'],
    },
  );

export const FilterTransactionsOutputSchema = z.object({
  transactionIds: z.array(z.string()),
  count: z.number().int().nonnegative(),
  totalAmount: z.number().int().nonnegative(),
  resolvedRange: ResolvedRangeSchema.nullable(),
});

export const filterTransactionsDef: ActionDefinition<
  z.infer<typeof FilterTransactionsArgsSchema>,
  z.infer<typeof FilterTransactionsOutputSchema>
> = {
  name: 'filter_transactions',
  description: 'Filter the transactions table by status, dateRange, merchantId, amount in paise, failureCode, or gateway.',
  args: FilterTransactionsArgsSchema,
  output: FilterTransactionsOutputSchema,
  permission: 'read',
  risk: 'low',
  idempotent: true,
  manualClicks: 4,
  setsView: 'transactions',
  preconditions: [],
  uiEffect: 'Applies filters and updates the transactions table',
};
