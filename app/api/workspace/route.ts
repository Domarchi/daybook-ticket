import { operatorGranted } from '@/lib/workspace-model';
import { getEvolutionFeatures } from '@/lib/evolution-features';
import { getUserPreferences } from '@/lib/user-preferences';
import { knowledgeWorkspaceArticles } from '@/lib/knowledge';
import { db, handle, json, getSettings } from '@/lib/server';
import { requireAccess, getCustomerCompanies } from '@/lib/access';
import { listWorkspaceMembers } from '@/lib/members';
import { listMemberAreas } from '@/lib/member-areas';
import { getSavedReplies } from '@/lib/saved-replies';
import { getMailStatus, drainOutboxBestEffort } from '@/lib/mail';
import { after } from 'next/server';
import { getTicketFeed } from '@/lib/ticket-feed';
import { readCommercialWorkspace } from '@/lib/workspaces';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  return handle(async () => {
    const access = await requireAccess(request);
    const database = db();
    const client = access.role === 'client';
    const [
      feed,
      articles,
      settings,
      demo,
      members,
      companies,
      savedReplies,
      evolution,
      preferences,
      areas,
      organization,
    ] = await Promise.all([
      getTicketFeed(access),
      knowledgeWorkspaceArticles(access, database),
      getSettings(access.ownerId),
      client
        ? null
        : database.prepare('SELECT "ownerId" FROM "demoImports" WHERE "ownerId" = $1').bind(access.ownerId).first(),
      // F1: the team's list of people (lib/members.ts); a client receives no people at all.
      listWorkspaceMembers(access, database),
      getCustomerCompanies(access),
      getSavedReplies(access),
      getEvolutionFeatures(access.ownerId),
      getUserPreferences(access.userId),
      // F1: the catalog for the team; for a client only their own area ({ id, name }).
      listMemberAreas(access, database),
      database
        .prepare('SELECT name FROM organizations WHERE id = $1 AND "ownerId" = $2')
        .bind(access.organizationId, access.ownerId)
        .first<{ name: string }>(),
    ]);
    if (!client)
      after(async () => {
        await drainOutboxBestEffort(access.ownerId);
      });
    const mailStatus = ['owner', 'admin'].includes(access.role) ? await getMailStatus(access.ownerId) : null;
    const profile = access.organizationId === 'daybook' ? null : await readCommercialWorkspace(access.organizationId);
    if (profile) settings.brandName = profile.brandName;
    return json({
      workspaceId: access.organizationId,
      workspaceName: organization?.name || settings.brandName,
      platformBackupAllowed:
        access.organizationId === 'daybook' && access.role === 'owner' && operatorGranted({ userId: access.userId }),
      // F1: the viewer is publicMember (lib/access.ts): their job title and area, never the category.
      viewer: access.member,
      evolution,
      preferences,
      members,
      areas,
      companies,
      savedReplies,
      mailStatus,
      ...feed,
      articles: client && !evolution.features.knowledge ? [] : articles,
      settings: client ? { ...settings, agents: [], notificationMemberIds: [] } : settings,
      demoLoaded: !client && Boolean(demo),
    });
  });
}
