import type { z } from 'zod';
import type { Permission, View } from '../schemas/domain.js';

export type SetsView = View | 'from_args' | null;

export interface Precondition {
  kind: 'static' | 'dynamic';
  description: string;
}

export interface ActionDefinition<A = unknown, R = unknown> {
  name: string;
  description: string;
  args: z.ZodType<A>;
  output: z.ZodType<R>;
  permission: Permission;
  risk: 'low' | 'medium' | 'high';
  idempotent: boolean;
  manualClicks: number;
  setsView: SetsView;
  preconditions: Precondition[];
  uiEffect: string;
}

export interface ActionMetadata {
  name: string;
  description: string;
  permission: Permission;
  risk: 'low' | 'medium' | 'high';
  idempotent: boolean;
  manualClicks: number;
  setsView: SetsView;
  preconditions: Precondition[];
  uiEffect: string;
  argsSummary: string;
  outputSummary: string;
}
