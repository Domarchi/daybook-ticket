/**
 * «Confirma tu celular» (launch, Phase 7): the signed-in client confirms the contact mobile the team registered, or
 * corrects it. It only ever changes the person's own membership in this workspace, and stamps when they confirmed it.
 */
import { z } from 'zod';
import type { AccessContext } from './access';
import { contactPhoneProblem, normalizeContactPhone } from './contact-phone';
import { requireActiveClient } from './own-equipment';
import { ApiError, db } from './server';

export const confirmOwnContactPhoneSchema = z.object({ phone: z.string().max(40) }).strict();

export async function confirmOwnContactPhone(
  access: AccessContext,
  input: z.infer<typeof confirmOwnContactPhoneSchema>,
): Promise<{ phone: string; phoneConfirmedAt: string }> {
  requireActiveClient(access);
  const problem = contactPhoneProblem(input.phone);
  if (problem) throw new ApiError(400, problem);
  const phone = normalizeContactPhone(input.phone)!,
    now = new Date().toISOString();
  const updated = await db()
    .prepare(
      `UPDATE members SET phone=$1, "phoneConfirmedAt"=$2, "updatedAt"=$2
        WHERE id=$3 AND "ownerId"=$4 AND "organizationId"=$5 AND role='client' AND status='active'
        RETURNING phone, "phoneConfirmedAt"`,
    )
    .bind(phone, now, access.member.id, access.ownerId, access.organizationId)
    .first<{ phone: string; phoneConfirmedAt: string }>();
  if (!updated) throw new ApiError(403, 'Esta acción está disponible solo para clientes con acceso.');
  return updated;
}
