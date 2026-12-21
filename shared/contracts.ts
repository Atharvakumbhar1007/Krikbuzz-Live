import { z } from 'zod';

export const healthResponseSchema = z
  .object({
    status: z.literal('ok'),
  })
  .strict();

export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const readyResponseSchema = z
  .object({
    status: z.literal('ready'),
  })
  .strict();

export type ReadyResponse = z.infer<typeof readyResponseSchema>;

export const errorResponseSchema = z
  .object({
    code: z.string().min(1),
    message: z.string().min(1),
  })
  .strict();

export type ErrorResponse = z.infer<typeof errorResponseSchema>;

export const userRoleSchema = z.enum(['fan', 'admin']);
export type UserRole = z.infer<typeof userRoleSchema>;

export const publicUserSchema = z
  .object({
    id: z.string().uuid(),
    email: z.string().min(3).max(320),
    name: z.string().min(1).max(100),
    role: userRoleSchema,
  })
  .strict();

export type PublicUser = z.infer<typeof publicUserSchema>;

const normalizedEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(320)
  .pipe(z.email());

export const signupRequestSchema = z
  .object({
    email: normalizedEmailSchema,
    password: z.string().min(8).max(128),
    name: z.string().trim().min(1).max(100),
  })
  .strict();

export type SignupRequest = z.infer<typeof signupRequestSchema>;

export const loginRequestSchema = z
  .object({
    email: normalizedEmailSchema,
    password: z.string().min(1).max(128),
  })
  .strict();

export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const authSuccessResponseSchema = z
  .object({
    token: z.string().min(1),
    user: publicUserSchema,
  })
  .strict();

export type AuthSuccessResponse = z.infer<typeof authSuccessResponseSchema>;

export const meResponseSchema = z
  .object({
    user: publicUserSchema,
  })
  .strict();

export type MeResponse = z.infer<typeof meResponseSchema>;
