import { z } from 'zod';
import { TransactionSchema } from '../../schemas/domain.js';
import type { ActionDefinition } from '../types.js';

export const CompareTransactionsArgsSchema = z
  .object({
    ids: z
      .array(z.string().min(1))
      .min(2)
      .max(4)
      .describe('2 to 4 transaction IDs to compare side by side'),
  })
  .strict();

export const CompareTransactionsOutputSchema = z.object({
  rows: z.array(TransactionSchema),
  differingFields: z.array(z.string()),
});

export const compareTransactionsDef: ActionDefinition<
  z.infer<typeof CompareTransactionsArgsSchema>,
  z.infer<typeof CompareTransactionsOutputSchema>
> = {
  name: 'compare_transactions',
  description: 'Compare 2 to 4 transactions side-by-side and highlight differing fields.',
  args: CompareTransactionsArgsSchema,
  output: CompareTransactionsOutputSchema,
  permission: 'read',
  risk: 'low',
  idempotent: true,
  manualClicks: 5,
  setsView: 'transactions',
  preconditions: [{ kind: 'static', description: '2 <= ids.length <= 4' }],
  uiEffect: 'Opens side-by-side comparison panel',
};
