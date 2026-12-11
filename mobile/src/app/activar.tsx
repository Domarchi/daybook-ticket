import { useLocalSearchParams } from 'expo-router';

import { AccessLinkForm } from '@/features/access-link-form';
import { useSession } from '@/session';
import { readLinkToken } from '@/session/links';

/**
 * «Activar mi cuenta» from the phone: the invitation link (pasted, or in `daybookticket://activar?invite=…`), the
 * email it was sent to and a password. The session opens at the end, as on the web.
 */
export default function Activate() {
  const { activate } = useSession();
  const { invite } = useLocalSearchParams<{ invite?: string }>();
  return (
    <AccessLinkForm
      title="Activar mi cuenta"
      intro="Abre el correo o mensaje de tu invitación, copia el enlace y pégalo aquí. Después crea tu contraseña."
      linkLabel="Enlace de invitación"
      initialLink={typeof invite === 'string' ? invite : undefined}
      askEmail
      action="Activar cuenta"
      readToken={text => readLinkToken(text, 'invite')}
      onSubmit={(token, email, password) => activate(token, email, password)}
    />
  );
}
