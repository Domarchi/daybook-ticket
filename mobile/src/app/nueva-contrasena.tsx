import { useLocalSearchParams } from 'expo-router';

import { AccessLinkForm } from '@/features/access-link-form';
import { useSession } from '@/session';
import { readLinkToken } from '@/session/links';

/** «Crear nueva contraseña» with the link an administrator sent; then the person signs in with it. */
export default function NewPassword() {
  const { resetPassword } = useSession();
  const { token } = useLocalSearchParams<{ token?: string }>();
  return (
    <AccessLinkForm
      title="Nueva contraseña"
      intro="Pega el enlace que te envió tu administrador para crear una contraseña nueva. Sirve una sola vez."
      linkLabel="Enlace para nueva contraseña"
      initialLink={typeof token === 'string' ? token : undefined}
      askEmail={false}
      action="Guardar contraseña"
      readToken={text => readLinkToken(text, 'reset')}
      onSubmit={(value, _email, password) => resetPassword(value, password)}
      done="Listo: tu contraseña nueva quedó guardada. Entra con tu correo y esa contraseña."
    />
  );
}
