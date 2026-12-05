import { z } from 'zod';
import { TransactionSchema } from '../../schemas/domain.js';
import type { ActionDefinition } from '../types.js';

export const OpenTransactionArgsSchema = z
  .object({
    id: z.string().min(1).describe('Transaction ID such as T-1042'),
  })
  .strict();

export const OpenTransactionOutputSchema = z.object({
  transaction: TransactionSchema,
});

export const openTransactionDef: ActionDefinition<
  z.infer<typeof OpenTransactionArgsSchema>,
  z.infer<typeof OpenTransactionOutputSchema>
> = {
  name: 'open_transaction',
  description: 'Open the transaction detail drawer for a specific transaction ID.',
  args: OpenTransactionArgsSchema,
  output: OpenTransactionOutputSchema,
  permission: 'read',
  risk: 'low',
  idempotent: true,
  manualClicks: 2,
  setsView: 'transactions',
  preconditions: [{ kind: 'dynamic', description: 'Transaction must exist' }],
  uiEffect: 'Opens transaction detail drawer',
};
