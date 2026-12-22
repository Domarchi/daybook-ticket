import { z } from 'zod';
import { RESEND_MAX_PER_CALL } from './control-accounts-model';

const memberId = z.string().trim().min(1).max(80);

export const resendBodySchema = z.union([
  z.object({ preview: z.literal(true), ids: z.array(memberId).max(2000).optional() }).strict(),
  z.object({ preview: z.literal(false), ids: z.array(memberId).min(1).max(RESEND_MAX_PER_CALL) }).strict(),
]);

export const correctEmailBodySchema = z
  .object({
    memberId,
    email: z
      .string()
      .trim()
      .email('Escribe un correo válido.')
      .max(254)
      .transform(value => value.toLowerCase()),
  })
  .strict();
