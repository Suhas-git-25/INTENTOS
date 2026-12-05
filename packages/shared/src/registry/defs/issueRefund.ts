import { z } from 'zod';
import { TransactionStatusSchema } from '../../schemas/domain.js';
import type { ActionDefinition } from '../types.js';

export const IssueRefundArgsSchema = z
  .object({
    transactionId: z.string().min(1).describe('Successful or partially refunded transaction ID'),
    amountPaise: z
      .number()
      .int()
      .positive()
      .optional()
      .describe('Optional partial refund amount in paise; defaults to full remaining refundable'),
  })
  .strict();

export const IssueRefundOutputSchema = z.object({
  refundId: z.string(),
  amountPaise: z.number().int().positive(),
  status: TransactionStatusSchema,
});

export const issueRefundDef: ActionDefinition<
  z.infer<typeof IssueRefundArgsSchema>,
  z.infer<typeof IssueRefundOutputSchema>
> = {
  name: 'issue_refund',
  description: 'Issue a full or partial refund for a successful payment (always requires user confirmation).',
  args: IssueRefundArgsSchema,
  output: IssueRefundOutputSchema,
  permission: 'write_payment',
  risk: 'high',
  idempotent: true,
  manualClicks: 6,
  setsView: 'transactions',
  preconditions: [
    {
      kind: 'dynamic',
      description: 'Transaction status in {success, partially_refunded} and amountPaise <= remaining refundable',
    },
  ],
  uiEffect: 'Prompts high-risk confirmation and issues refund',
};
