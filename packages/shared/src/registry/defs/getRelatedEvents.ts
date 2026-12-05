import { z } from 'zod';
import { PaymentEventSchema } from '../../schemas/domain.js';
import type { ActionDefinition } from '../types.js';

export const GetRelatedEventsArgsSchema = z
  .object({
    transactionId: z.string().min(1).describe('Transaction ID to inspect payment events for'),
  })
  .strict();

export const GetRelatedEventsOutputSchema = z.object({
  events: z.array(PaymentEventSchema),
});

export const getRelatedEventsDef: ActionDefinition<
  z.infer<typeof GetRelatedEventsArgsSchema>,
  z.infer<typeof GetRelatedEventsOutputSchema>
> = {
  name: 'get_related_events',
  description: 'Load gateway and authorization timeline events for a transaction into the drawer.',
  args: GetRelatedEventsArgsSchema,
  output: GetRelatedEventsOutputSchema,
  permission: 'read',
  risk: 'low',
  idempotent: true,
  manualClicks: 2,
  setsView: 'transactions',
  preconditions: [{ kind: 'dynamic', description: 'Transaction must exist' }],
  uiEffect: 'Loads payment events timeline in drawer',
};
