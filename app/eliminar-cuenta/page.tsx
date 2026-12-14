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
              <strong>Se borra:</strong> tu acceso (no podrás volver a entrar), tu nombre, correo, celular, tu
              verificación en dos pasos y tus sesiones.
            </li>
            <li>
              <strong>Se conserva sin datos que te identifiquen:</strong> el historial de atención que tu empresa
              necesita como registro (por ejemplo, que se entregó un equipo), salvo que la ley obligue a guardarlo
              completo.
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
