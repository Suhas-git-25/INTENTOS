import { z } from 'zod';
import { TransactionStatusSchema } from '../../schemas/domain.js';
import type { ActionDefinition } from '../types.js';

export const RetryPaymentArgsSchema = z
  .object({
    transactionId: z.string().min(1).describe('Failed retryable transaction ID (e.g. T-2001)'),
  })
  .strict();

export const RetryPaymentOutputSchema = z.object({
  transactionId: z.string(),
  newStatus: TransactionStatusSchema,
  attemptNo: z.number().int().positive(),
});

export const retryPaymentDef: ActionDefinition<
  z.infer<typeof RetryPaymentArgsSchema>,
  z.infer<typeof RetryPaymentOutputSchema>
> = {
  name: 'retry_payment',
  description: 'Retry a failed payment that failed due to GATEWAY_TIMEOUT or BANK_DOWNTIME.',
  args: RetryPaymentArgsSchema,
  output: RetryPaymentOutputSchema,
  permission: 'write_payment',
  risk: 'medium',
  idempotent: true,
  manualClicks: 4,
  setsView: 'transactions',
  preconditions: [
    {
      kind: 'dynamic',
      description: 'Transaction status=failed and failureCode in {GATEWAY_TIMEOUT, BANK_DOWNTIME}',
    },
  ],
  uiEffect: 'Retries payment via server and refreshes table row',
};
