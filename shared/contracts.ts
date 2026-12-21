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
