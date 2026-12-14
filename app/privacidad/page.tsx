import type { Metadata } from 'next';
import Brand from '../brand';
import { LEGAL } from '../../lib/legal';
import '../legal.css';

export const metadata: Metadata = {
  title: `Política de privacidad — ${LEGAL.product}`,
  description: `Qué datos usa ${LEGAL.product}, para qué, dónde se guardan y cómo pedir su eliminación.`,
};

/** Public privacy policy, linked from the app stores and the app. Plain words; no account needed to read it. */
export default function Privacy() {
  const date = new Date(`${LEGAL.updatedOn}T12:00:00Z`).toLocaleDateString('es-CL', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  return (
    <div className="legal-shell">
      <header className="legal-top">
        <a href="/login" aria-label={`Ir a ${LEGAL.product}`}>
          <Brand />
        </a>
      </header>
      <main className="legal-main">
        <h1>Política de privacidad</h1>
        <p className="legal-updated">Actualizada el {date}.</p>
        <p>
          {LEGAL.product} es el portal de soporte TI de {LEGAL.responsible}: las personas de las empresas atendidas
          piden ayuda, siguen sus tickets y requerimientos, y el equipo de soporte los atiende. Esta política explica
          qué datos usa el servicio (en la web y en la app para Android y iPhone), para qué y cómo pedir que se
          eliminen.
        </p>

        <h2>Quién es responsable</h2>
        <p>
          {LEGAL.responsible} administra el servicio. Las cuentas se crean solo por invitación de la persona
          administradora del espacio de tu empresa: no hay registro abierto al público.
        </p>

        <h2>Qué datos usamos</h2>
        <ul>
          <li>
            <strong>Datos de tu cuenta:</strong> nombre, correo, celular de contacto, empresa y rol; y, si tu empresa lo
            usa, los datos que respondiste en su formulario de registro (por ejemplo cargo).
          </li>
          <li>
            <strong>Lo que escribes y adjuntas:</strong> tickets, mensajes, fotos y archivos que agregas, tus
            evaluaciones de satisfacción y los requerimientos que pides.
          </li>
          <li>
            <strong>Tus equipos:</strong> los equipos de trabajo asignados a ti (ID de inventario, tipo, número de
            serie, marca y modelo).
          </li>
          <li>
            <strong>Seguridad de tu cuenta:</strong> tu contraseña (guardada cifrada, nunca en texto), la verificación
            en dos pasos si la activas, tus sesiones abiertas (con el tipo de navegador o teléfono) y un registro de las
            acciones sensibles, para proteger la cuenta y detectar abusos. La dirección IP se usa para limitar los
            intentos de entrada.
          </li>
        </ul>
        <p>
          No usamos publicidad ni rastreadores de terceros, no vendemos datos y no los usamos para perfilarte. La app
          solo pide permiso para usar la cámara cuando tú decides tomar una foto para un ticket.
        </p>

        <h2>Para qué los usamos</h2>
        <ul>
          <li>Darte acceso, atender tus solicitudes y avisarte de sus novedades (en la app y por correo).</li>
          <li>Que el equipo de soporte sepa quién pide, cómo contactarte y sobre qué equipo trabaja.</li>
          <li>
            Proteger las cuentas, cumplir los plazos de atención e informar a tu empresa sobre la atención entregada.
          </li>
        </ul>

        <h2>Quién puede verlos</h2>
        <p>
          Tú y el equipo de soporte de tu espacio. Las notas internas del equipo no se muestran a clientes. Si tu
          empresa tiene una persona que administra su cuenta, puede ver los tickets de tu empresa. Cada espacio está
          separado de los demás.
        </p>

        <h2>Dónde se guardan</h2>
        <p>
          El servicio funciona con proveedores que tratan los datos por encargo nuestro y bajo sus propias medidas de
          seguridad: Vercel (alojamiento y archivos adjuntos privados), Neon (base de datos) y Resend (envío de
          correos). Sus servidores están en Estados Unidos. Los datos viajan cifrados (HTTPS) y los archivos adjuntos
          son privados: solo se descargan con una sesión que tenga permiso para verlos.
        </p>

        <h2>Cuánto tiempo</h2>
        <p>
          Mientras tu cuenta exista. Si pides eliminarla, borramos tu acceso, tu contraseña y tus sesiones, y
          reemplazamos tu nombre, correo y celular por «Persona eliminada». Los tickets y lo que escribiste en ellos se
          conservan sin tu nombre como registro de la atención de tu empresa; el registro de seguridad de los cambios de
          acceso se conserva para proteger el servicio.
        </p>

        <h2>Tus derechos</h2>
        <p>
          Puedes pedir acceso, corrección o eliminación de tus datos, y oponerte a su uso. La forma más rápida es desde
          la app o la web: ver <a href="/eliminar-cuenta">cómo eliminar tu cuenta</a>
          {LEGAL.contactEmail ? (
            <>
              {' '}
              o escribir a <a href={`mailto:${LEGAL.contactEmail}`}>{LEGAL.contactEmail}</a>
            </>
          ) : null}
          .
        </p>

        <h2>Cambios</h2>
        <p>
          Si esta política cambia, actualizaremos la fecha de arriba y avisaremos en el servicio cuando el cambio sea
          importante.
        </p>
      </main>
    </div>
  );
}
