import { z } from 'zod';
import { RoleSchema, UserSchema } from './domain.js';

export const LoginBodySchema = z
  .object({
    email: z.string().trim().email(),
    password: z.string().min(1),
  })
  .strict();
export type LoginBody = z.infer<typeof LoginBodySchema>;

export const DemoLoginBodySchema = z
  .object({
    userId: z.enum(['u_analyst', 'u_admin']),
  })
  .strict();
export type DemoLoginBody = z.infer<typeof DemoLoginBodySchema>;

export const DemoAccountInfoSchema = z.object({
  id: z.string(),
  email: z.string().email(),
  name: z.string(),
  role: RoleSchema,
});
export type DemoAccountInfo = z.infer<typeof DemoAccountInfoSchema>;

export const AuthSessionResponseSchema = z.object({
  accessToken: z.string().min(1),
  expiresInSec: z.number().int().positive(),
  user: UserSchema,
  demoMode: z.boolean(),
});
export type AuthSessionResponse = z.infer<typeof AuthSessionResponseSchema>;

export const AuthProvidersResponseSchema = z.object({
  demoMode: z.boolean(),
  demoAccounts: z.array(DemoAccountInfoSchema),
});
export type AuthProvidersResponse = z.infer<typeof AuthProvidersResponseSchema>;
