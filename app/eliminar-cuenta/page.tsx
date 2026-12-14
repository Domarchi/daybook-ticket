import type { Metadata } from 'next';
import Brand from '../brand';
import { LEGAL } from '../../lib/legal';
import '../legal.css';

export const metadata: Metadata = {
  title: `Eliminar tu cuenta — ${LEGAL.product}`,
  description: `Cómo pedir que se elimine tu cuenta de ${LEGAL.product} y qué datos se borran.`,
};

/** Public page the app stores require: how to ask for the account and its data to be deleted, even without the app. */
export default function DeleteAccount() {
  return (
    <div className="legal-shell">
      <header className="legal-top">
        <a href="/login" aria-label={`Ir a ${LEGAL.product}`}>
          <Brand />
        </a>
      </header>
      <main className="legal-main">
        <h1>Eliminar tu cuenta de {LEGAL.product}</h1>
        <p>
          Puedes pedir que eliminemos tu cuenta y tus datos personales en cualquier momento. Es gratis y no necesitas
          dar un motivo.
        </p>

        <h2>Cómo pedirlo</h2>
        <ol>
          <li>
            <strong>Desde la app:</strong> abre <em>Cuenta</em> → <em>Eliminar mi cuenta</em> y confirma. La solicitud
            llega al equipo de soporte como un ticket, y ahí mismo te avisamos cuando esté hecha.
          </li>
          <li>
            <strong>Desde la web:</strong> entra a {LEGAL.product}, crea un ticket con el asunto «Eliminar mi cuenta» y
            el correo de tu cuenta.
          </li>
          <li>
            <strong>Si ya no puedes entrar:</strong> pídeselo a la persona que administra el espacio de tu empresa
            {LEGAL.contactEmail ? (
              <>
                {' '}
                o escríbenos a <a href={`mailto:${LEGAL.contactEmail}`}>{LEGAL.contactEmail}</a> desde el correo de tu
                cuenta
              </>
            ) : null}
            .
          </li>
        </ol>

        <h2>Qué se borra y qué se conserva</h2>
        <div className="legal-box">
          <ul>
            <li>
              <strong>Se borra:</strong> tu acceso (no podrás volver a entrar), tu contraseña, tu verificación en dos
              pasos y tus sesiones abiertas.
            </li>
            <li>
              <strong>Se reemplaza por «Persona eliminada»:</strong> tu nombre, correo y celular, en tu cuenta y en los
              tickets, mensajes e historial donde aparecían.
            </li>
            <li>
              <strong>Se conserva sin tu nombre:</strong> los tickets y lo que escribiste o adjuntaste en ellos, como
              registro de la atención de tu empresa (por ejemplo, que se entregó un equipo). El registro de seguridad de
              los cambios de acceso se conserva para proteger el servicio.
            </li>
            <li>
              Si tu cuenta también da acceso al espacio de otra empresa, solo se elimina de este espacio y sigue
              funcionando allá.
            </li>
          </ul>
        </div>

        <h2>Cuánto tarda</h2>
        <p>
          Lo hacemos dentro de 30 días desde tu solicitud, normalmente mucho antes, y te confirmamos cuando esté listo.
        </p>

        <p>
          Más detalles en la <a href="/privacidad">política de privacidad</a>.
        </p>
      </main>
    </div>
  );
}
