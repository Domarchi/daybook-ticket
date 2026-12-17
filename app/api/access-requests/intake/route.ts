import { consumeRateLimit, RATE_RULES } from '@/lib/rate-limit';
import { createFormIntakeHandler } from '@/lib/form-intake-handler';
import { handle } from '@/lib/server';

export const runtime = 'nodejs';
/** A pickup creates up to 25 invitations in one transaction. */
export const maxDuration = 60;

const intake = createFormIntakeHandler({
  // The database is imported after the key format is checked, like the internal ticks.
  findIntake: async keyHash => (await import('@/lib/access-requests')).findIntakeByKeyHash(keyHash),
  rateLimit: intake => consumeRateLimit({ userId: `form:${intake.ownerId}` }, RATE_RULES.formIntake),
  receive: async (intake, submission) => (await import('@/lib/access-requests')).receiveFormAnswer(intake, submission),
  pull: async (intake, max) => (await import('@/lib/access-requests')).pullApprovedInvitations(intake, max),
  accounts: async intake => {
    const [{ listInvitationAccounts }, { getDatabase }] = await Promise.all([
      import('@/lib/invitation-reminders'),
      import('@/db'),
    ]);
    return listInvitationAccounts(getDatabase(), intake.ownerId, intake.organizationId);
  },
  siteUrl: process.env.DAYBOOK_SITE_URL,
});

/** Registration by form: verifies the workspace's form key (hashed lookup) before reading or writing anything. */
export async function POST(request: Request) {
  return handle(() => intake(request));
}
