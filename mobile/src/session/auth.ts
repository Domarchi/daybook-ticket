import { z } from 'zod';

import { ApiError, type Api } from '@/api/client';

/** A space the person belongs to, with their role in it. The server decides what each role can see. */
export const workspaceSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  brandName: z.string().nullish(),
  role: z.enum(['owner', 'admin', 'agent', 'client']),
  memberId: z.string().min(1),
  state: z.string().nullish(),
});
export type Workspace = z.infer<typeof workspaceSchema>;

const workspacesSchema = z.object({ workspaces: z.array(workspaceSchema) });
const sessionSchema = z
  .object({ user: z.object({ id: z.string(), name: z.string().nullish(), email: z.string() }) })
  .nullable();
const signInSchema = z.object({ twoFactorRedirect: z.boolean().optional() }).passthrough();

export type Identity = { name: string; email: string };
export type SignInResult = { step: 'done' } | { step: 'second-factor' };

/** Staff answer tickets; clients ask for help. The app shows a different home to each. */
export function isStaff(role: Workspace['role']): boolean {
  return role !== 'client';
}

/**
 * Path of a workspace endpoint. The first space answers at `/api/...`; every other one under
 * `/api/workspaces/<id>/...`. Account-wide endpoints are never prefixed. Mirrors `workspaceApiPath` on the server.
 */
export function workspacePath(path: string, workspaceId: string): string {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(workspaceId)) throw new Error('Identificador de espacio no válido.');
  if (!path.startsWith('/api/') || /^\/api\/(?:auth|account|operator|workspaces|preferences)(?:\/|\?|$)/.test(path))
    return path;
  return workspaceId === 'daybook' ? path : `/api/workspaces/${workspaceId}/${path.slice(5)}`;
}

/** Messages in the person's words; the server's own text is used only where it is written for them. */
function signInError(error: unknown, secondFactor: boolean): Error {
  if (!(error instanceof ApiError)) return error instanceof Error ? error : new Error('No pudimos iniciar sesión.');
  if (error.status === 429) return new Error('Has realizado varios intentos. Espera unos minutos y vuelve a probar.');
  if (error.status >= 500) return new Error('Daybook no está disponible en este momento. Inténtalo en unos minutos.');
  return new Error(
    secondFactor
      ? 'El código no es válido o la verificación venció. Revisa el código o vuelve a iniciar sesión.'
      : 'Revisa tu correo y contraseña e inténtalo de nuevo.',
  );
}

export function createAuth(api: Api) {
  return {
    async signIn(email: string, password: string): Promise<SignInResult> {
      try {
        const { data } = await api.request('/api/auth/sign-in/email', {
          method: 'POST',
          body: { email: email.trim().toLowerCase(), password },
          schema: signInSchema,
        });
        return data?.twoFactorRedirect ? { step: 'second-factor' } : { step: 'done' };
      } catch (error) {
        throw signInError(error, false);
      }
    },

    /**
     * Creating the account of an invitation, as the web's «Activa tu cuenta»: the server checks the email against the
     * invitation and takes the name from it. Leaves the session open, like signing in.
     */
    async activate(token: string, email: string, password: string): Promise<void> {
      const address = email.trim().toLowerCase();
      try {
        await api.request('/api/auth/sign-up/email', {
          method: 'POST',
          body: { email: address, name: address.split('@')[0] || address, password },
          headers: { 'x-daybook-invite': token },
        });
      } catch (error) {
        if (error instanceof ApiError && error.status === 403)
          throw new Error('El enlace no es válido para ese correo, ya se usó o venció. Pide una invitación nueva.');
        if (!(error instanceof ApiError && error.status === 422)) throw signInError(error, false);
        // The person already has a Daybook account (another workspace): their own password opens it and the
        // invitation is added to it, as when the web asks them to sign in to accept.
        const result = await this.signIn(address, password).catch(() => {
          throw new Error(
            'Ya tienes una cuenta con ese correo. Escribe tu contraseña actual para aceptar la invitación.',
          );
        });
        if (result.step === 'second-factor')
          throw new Error('Tu cuenta usa verificación en dos pasos: acepta esta invitación desde la web.');
      }
      await api.request('/api/workspaces/invitations/accept', { method: 'POST', body: { token } });
    },

    /** A new password with the link an administrator created («Enlace para nueva contraseña»). */
    async resetPassword(token: string, password: string): Promise<void> {
      try {
        await api.request('/api/auth/reset-password', { method: 'POST', body: { token, newPassword: password } });
      } catch (error) {
        if (error instanceof ApiError && error.status < 500 && error.status !== 429)
          throw new Error('El enlace venció, ya se usó o fue reemplazado por otro. Pide uno nuevo a tu administrador.');
        throw signInError(error, false);
      }
    },

    /** Second step: a code from the authenticator app, or one of the single-use recovery codes. */
    async verifySecondFactor(code: string, kind: 'totp' | 'recovery'): Promise<void> {
      try {
        await api.request(`/api/auth/two-factor/${kind === 'totp' ? 'verify-totp' : 'verify-backup-code'}`, {
          method: 'POST',
          body: { code: code.replace(/\s+/g, '') },
        });
      } catch (error) {
        throw signInError(error, true);
      }
    },

    /** Who is signed in, or null. A refused session is treated as signed out, never as an error screen. */
    async identity(): Promise<Identity | null> {
      try {
        const { data } = await api.request('/api/auth/get-session', { schema: sessionSchema });
        return data ? { name: data.user.name || data.user.email, email: data.user.email } : null;
      } catch (error) {
        if (error instanceof ApiError && error.status < 500) return null;
        throw error;
      }
    },

    async workspaces(): Promise<Workspace[]> {
      const { data } = await api.request('/api/workspaces', { schema: workspacesSchema });
      return data?.workspaces ?? [];
    },

    /** Closes the session on the server. The phone forgets it even when the server cannot be reached. */
    async signOut(): Promise<void> {
      try {
        await api.request('/api/auth/sign-out', { method: 'POST', body: {} });
      } catch {
        // The local session is cleared by the caller either way.
      }
    },
  };
}

export type Auth = ReturnType<typeof createAuth>;
