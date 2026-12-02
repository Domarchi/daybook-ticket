'use client';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer } from 'lucide-react';
import { cardExpiry, cardSite, qrPath, type PrintableInvitation } from '@/lib/invitation-cards-model';
import './invitation-cards.css';

/**
 * «Imprimir tarjetas con QR»: one card per person, two per A4 sheet, to hand out at the office. Each QR code is that
 * person's invitation link, so the cards are as private as the links CSV. The cards exist only while printing: they
 * are drawn here, in the browser, and nothing is sent anywhere.
 */
export function PrintCardsButton({
  invitations,
  expiresAt,
  brandName,
  label = 'Imprimir tarjetas con QR',
}: {
  invitations: PrintableInvitation[];
  expiresAt?: string;
  brandName: string;
  label?: string;
}) {
  const [printing, setPrinting] = useState(0);

  useEffect(() => {
    if (!printing) return;
    document.body.classList.add('printing-invitation-cards');
    const done = () => setPrinting(0);
    window.addEventListener('afterprint', done);
    // One frame so the cards are in the page before the print dialog takes its picture of it.
    const frame = requestAnimationFrame(() => window.print());
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('afterprint', done);
      document.body.classList.remove('printing-invitation-cards');
    };
  }, [printing]);

  return (
    <>
      <button
        type="button"
        className="secondary"
        disabled={!invitations.length}
        onClick={() => setPrinting(n => n + 1)}
      >
        <Printer size={15} aria-hidden="true" />
        {label}
      </button>
      {printing > 0 &&
        createPortal(
          <div className="invitation-cards-print" aria-hidden="true">
            {invitations.map(invitation => (
              <InvitationCard
                key={invitation.url}
                invitation={invitation}
                expires={cardExpiry(expiresAt)}
                brandName={brandName}
              />
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

function InvitationCard({
  invitation,
  expires,
  brandName,
}: {
  invitation: PrintableInvitation;
  expires: string;
  brandName: string;
}) {
  const qr = qrPath(invitation.url),
    site = cardSite(invitation.url);
  return (
    <article className="invitation-card">
      <header>
        <strong>{brandName}</strong>
        <span>Soporte TI · Daybook</span>
      </header>
      <h1>Hola, {invitation.name}</h1>
      <p className="invitation-card-lead">
        Esta tarjeta activa tu cuenta para pedir ayuda a soporte TI. Escanea el código con la cámara de tu celular.
      </p>
      <div className="invitation-card-body">
        <svg viewBox={`0 0 ${qr.size} ${qr.size}`} shapeRendering="crispEdges" role="img" aria-label="Código QR">
          <rect width={qr.size} height={qr.size} fill="#fff" />
          <path d={qr.path} fill="#000" />
        </svg>
        <ol>
          <li>Escanea el código y elige tu contraseña.</li>
          <li>
            Confirma tus datos y tu equipo
            {invitation.assetTag ? ` (ID ${invitation.assetTag})` : ''}. La serie está en la etiqueta del fabricante.
          </li>
          <li>
            Para pedir ayuda, toca <b>Nuevo ticket</b>.
          </li>
        </ol>
      </div>
      <dl>
        <div>
          <dt>Después entra en</dt>
          <dd>{site}</dd>
        </div>
        <div>
          <dt>Con tu correo</dt>
          <dd>{invitation.email}</dd>
        </div>
        {invitation.company && (
          <div>
            <dt>Empresa</dt>
            <dd>{invitation.company}</dd>
          </div>
        )}
      </dl>
      <p className="invitation-card-warning">
        {expires ? `El código vence el ${expires}. ` : 'El código vence 72 horas después de creado. '}
        Es solo tuyo: quien lo escanee puede crear tu cuenta. No lo compartas ni lo fotografíes; una vez activada, el
        código deja de servir. ¿Venció o no funciona? Pide una tarjeta nueva a soporte.
      </p>
    </article>
  );
}
