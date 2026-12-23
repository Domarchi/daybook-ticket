import type { PoolClient } from 'pg';
import { getDatabase } from '../db';
import { publicMember, requireAdmin, type AccessContext, type MemberRecord } from './access';
import { controlEnvironment, controlGate, controlReply } from './control-handler';
import { CONTROL_MAX_SKEW_MS } from './control-signature';
import { ApiError, handle } from './server';
import { lockAccess } from './ticket-mutations';

/**
 * Database side of /api/control/*. Nonces are kept in "authRateLimit" (the table Better Auth and lib/rate-limit.ts
 * already use, so no migration); a nonce seen once is refused for the next ten minutes.
 */
const NONCE_PREFIX = 'daybook-control-nonce:';

export async function consumeControlNonce(nonce: string, now: number): Promise<boolean> {
  const database = getDatabase();
  const row = await database
    .prepare(
      `INSERT INTO "authRateLimit" (id,key,count,"lastRequest") VALUES ($1,$1,1,$2) ON CONFLICT(key) DO NOTHING RETURNING id`,
    )
    .bind(NONCE_PREFIX + nonce, now)
    .first<{ id: string }>();
  // Old nonces are cleared now and then; a call older than the clock window is refused anyway.
  if (Math.random() < 0.05)
    await database
      .prepare(`DELETE FROM "authRateLimit" WHERE key LIKE $1 AND "lastRequest"<$2`)
      .bind(`${NONCE_PREFIX}%`, now - 2 * CONTROL_MAX_SKEW_MS)
      .run()
      .catch(() => undefined);
  return Boolean(row);
}

/**
 * The administrator whose authority the Centro uses (DAYBOOK_CONTROL_MEMBER_ID): an active owner or admin with an
 * account. If that person no longer qualifies, every control call answers 503 until the variable is fixed.
 */
export async function controlMemberAccess(memberId: string): Promise<AccessContext> {
  const source = await getDatabase()
    .prepare(
      `SELECT m.*, true AS "hasAccount" FROM members m WHERE m.id=$1 AND m.status='active' AND m.role IN ('owner','admin') AND m."userId" IS NOT NULL`,
    )
    .bind(memberId)
    .first<MemberRecord>();
  if (!source) throw new ApiError(503, 'La persona a cargo del Centro de control ya no administra este espacio.');
  return {
    ownerId: source.ownerId,
    organizationId: source.organizationId,
    userId: source.userId!,
    role: source.role,
    member: publicMember(source),
  };
}

/** Re-reads and locks the administrator inside a transaction, like every admin route does. */
export async function lockControlAccess(tx: PoolClient, access: AccessContext): Promise<AccessContext> {
  return requireAdmin(await lockAccess(tx, access));
}

export type ControlContext = { access: AccessContext; json: () => unknown };

export function controlRoute(request: Request, run: (context: ControlContext) => Promise<Response>): Promise<Response> {
  return handle(async () => {
    const gate = await controlGate(request, { environment: controlEnvironment(), consumeNonce: consumeControlNonce });
    if (!gate.ok) return gate.response;
    const access = await controlMemberAccess(gate.environment.memberId);
    return run({ access, json: gate.json });
  });
}

/**
 * The audit trail keeps a fixed list of actions (a CHECK constraint, migration 0018). Until migration 0022 adds the
 * Centro's own actions, its changes are written as `configuration_changed` with a `control:<what>:<detail>` target
 * and «(Centro de control)» after the administrator's name, so they stay visible in the security log.
 */
export async function recordControlAudit(
  tx: PoolClient,
  access: AccessContext,
  what: 'invitations_resent' | 'invitation_email_corrected' | 'invitation_created' | 'setting_changed',
  detail: string,
) {
  await tx.query(
    `INSERT INTO "securityAudit" (id,"ownerId","actorMemberId","actorUserId","actorName",action,"targetId","createdAt") VALUES ($1,$2,$3,$4,$5,'configuration_changed',$6,$7)`,
    [
      crypto.randomUUID(),
      access.ownerId,
      access.member.id,
      access.userId,
      `${access.member.name} (Centro de control)`.slice(0, 200),
      `control:${what}:${detail}`.slice(0, 200),
      new Date().toISOString(),
    ],
  );
}

export { controlReply };
