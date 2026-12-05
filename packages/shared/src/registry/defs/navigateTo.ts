import { z } from 'zod';
import { ViewSchema } from '../../schemas/domain.js';
import type { ActionDefinition } from '../types.js';

export const NavigateToArgsSchema = z
  .object({
    view: ViewSchema.describe("Target tab: 'transactions' | 'reports' | 'audit'"),
  })
  .strict();

export const NavigateToOutputSchema = z.object({
  view: ViewSchema,
});

export const navigateToDef: ActionDefinition<
  z.infer<typeof NavigateToArgsSchema>,
  z.infer<typeof NavigateToOutputSchema>
> = {
  name: 'navigate_to',
  description: 'Switch the main dashboard tab to transactions, reports, or audit.',
  args: NavigateToArgsSchema,
  output: NavigateToOutputSchema,
  permission: 'read',
  risk: 'low',
  idempotent: true,
  manualClicks: 1,
  setsView: 'from_args',
  preconditions: [],
  uiEffect: 'Switches main view tab',
};
