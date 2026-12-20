import { cache } from 'react';
import { getDatabase } from '../../db';
import { readInvitation } from '../../lib/invitations';
import LoginForm from './login-form';
import { safeTicketReturnPath } from '../../lib/return-path';
import { recoveryMailConfigured } from '../../lib/mail';
import { workspaceBrandById, workspaceBrandByOwner } from '../../lib/brand-identity';
import { loginBrand } from '../../lib/login-brand';
import { workspaceIdFromPath } from '../../lib/workspace-model';
export const dynamic = 'force-dynamic';

type Query = { invite?: string; token?: string; reset?: string; return_to?: string };

/**
 * Who the page is for: the invitation, when the link carries a valid one, and the company whose sign-in this is
 * (lib/login-brand.ts decides what a visitor without a session may see of it). Read once per request: the title
 * and the page share it.
 */
const resolve = cache(async (invite: string | undefined, returnPath: string | undefined) => {
  const database = getDatabase();
  const invitation = invite ? await readInvitation(database, invite) : null;
  const returnTo = safeTicketReturnPath(returnPath);
  const company = invitation
    ? loginBrand(await workspaceBrandByOwner(database, invitation.ownerId), 'invitation')
    : returnTo.startsWith('/w/')
      ? loginBrand(await workspaceBrandById(database, workspaceIdFromPath(returnTo)), 'address')
      : null;
  return { invitation, returnTo, company };
});

export async function generateMetadata({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const { company } = await resolve(query.invite, query.return_to);
  return {
    title: company?.style === 'corporate' ? `Accede a ${company.name}` : 'Accede a Daybook Ticket',
    referrer: 'no-referrer',
    robots: { index: false, follow: false },
  };
}
export default async function Login({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const { invitation, returnTo, company } = await resolve(query.invite, query.return_to);
  return (
    <LoginForm
      invite={
        invitation
          ? {
              token: query.invite!,
              name: invitation.name,
              email: invitation.email,
              existingAccount: invitation.existingAccount,
            }
          : undefined
      }
      invalidInvite={Boolean(query.invite && !invitation)}
      resetToken={query.reset === '1' ? query.token : undefined}
      returnTo={returnTo}
      recoveryByMail={recoveryMailConfigured()}
      company={company}
    />
  );
}
