'use client';
import { formatDateTime } from '@/lib/date-format';
import { useKeyboardHints } from '@/hooks/use-keyboard-hints';
import { readDaybookJson } from '@/lib/browser-json';
import { UNCERTAIN_SEND_MESSAGE, daybookFetch } from '@/lib/browser-request';
import { domainResponseValidator } from '@/lib/domain-response';
import { Inbox, X } from 'lucide-react';
import { deskQuery, type DeskTarget, type View } from '@/lib/desk-url';
import { usePathname } from 'next/navigation';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { type Message, type Ticket, type TicketPriority } from '../../lib/types';
import { statusLabel, statusView, STATUS_VIEW_CLASS } from '../../lib/ticket-status';
import { plazoChip } from '../../lib/ticket-plazo';
import { EmptyState } from '../estados';
import { useCambios } from '@/hooks/use-movimiento';

export const PRIORITY: Record<TicketPriority, string> = {
  urgent: 'Urgente',
  high: 'Alta',
  normal: 'Normal',
  low: 'Baja',
};
export type { View };
export const views: Record<View, string> = {
  inbox: 'Bandeja de entrada',
  overview: 'Resumen',
  contacts: 'Contactos',
  equipment: 'Equipos',
  requirements: 'Requerimientos',
  knowledge: 'Conocimiento',
  team: 'Equipo y clientes',
  settings: 'Ajustes del espacio',
  portal: 'Centro de ayuda',
  operations: 'Atención y reparto',
  metrics: 'Métricas del equipo',
  performance: 'Mi desempeño',
  service: 'Empresas y servicios',
  reports: 'Informes por empresa',
  // La dirección vieja de la seguridad de la cuenta; abre Configuración (parseDeskLocation).
  security: 'Configuración',
  account: 'Configuración',
};
export function initials(name: string) {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map(x => x[0])
    .join('')
    .toUpperCase();
}
export function fmtDate(s: string) {
  return formatDateTime(s, 'compact');
}
/** «Actualizado ahora», «Actualizado hace 4 h»: the second line of the inbox's «Plazo» column. */
export function updatedLabel(s: string, now: number) {
  const ago = since(s, now);
  return ago === 'Ahora' ? 'Actualizado ahora' : `Actualizado hace ${ago}`;
}
export function since(s: string, now: number) {
  const n = Math.max(0, (now - Date.parse(s)) / 60000);
  return n < 1
    ? 'Ahora'
    : n < 60
      ? `${Math.floor(n)} min`
      : n < 1440
        ? `${Math.floor(n / 60)} h`
        : `${Math.floor(n / 1440)} d`;
}
/**
 * El plazo en la bandeja y en las tarjetas: un chip con lo que queda («2 d 21 h») o desde cuándo venció, en ámbar
 * desde el 75 % del plazo y en rojo al vencer (lib/ticket-plazo.ts). El lector de pantalla oye «Plazo: …».
 */
export function SlaChip({ ticket, now }: { ticket: Ticket; now: number }) {
  const chip = plazoChip(ticket, now);
  if (!chip.texto) return null;
  return (
    <span className="sla-chip" data-tramo={chip.tramo}>
      <span className="sr-only">Plazo: </span>
      {chip.texto}
    </span>
  );
}
/** El tono del avatar sale del nombre, siempre el mismo para la misma persona; los colores los pone el tema. */
export function avatarTone(name: string) {
  return name.length % 4;
}
export function Avatar({
  name,
  small = false,
  entering = false,
}: {
  name: string;
  small?: boolean;
  entering?: boolean;
}) {
  return (
    <span className={`avatar ${small ? 'small' : ''}${entering ? ' is-entering' : ''}`} data-tone={avatarTone(name)}>
      {initials(name) || '?'}
    </span>
  );
}
/**
 * La píldora del estado. Cuando el estado cambia de verdad (no en la primera pintura), se sella: entra un poco más
 * chica y el punto cae como un sello (app/adentro.css). La `key` cambia con cada cambio para repetir la entrada.
 */
export function Status({ ticket }: { ticket: Pick<Ticket, 'status' | 'assigneeMemberId'> }) {
  const view = statusView(ticket);
  const sellos = useCambios(view);
  return (
    <span key={sellos} className={`status ${STATUS_VIEW_CLASS[view]}${sellos ? ' is-sealed' : ''}`}>
      <span />
      {statusLabel(ticket)}
    </span>
  );
}
/** El responsable en la tabla y en las tarjetas. Si cambia mientras se ve, el avatar nuevo entra (180 ms). */
export function AssigneeBadge({ name }: { name: string }) {
  const cambios = useCambios(name);
  return name ? (
    <>
      <Avatar key={cambios} name={name} small entering={cambios > 0} />
      <span>{name.split(' ')[0]}</span>
    </>
  ) : (
    <span className="unassigned">Sin asignar</span>
  );
}
/**
 * Un número que cambia (`.db-cifra` de @daybook/design 0.11): la cifra nueva entra desde abajo si subió y desde
 * arriba si bajó. Al montar va sin clase: no se cuenta desde cero.
 */
export function Cifra({ value }: { value: number }) {
  const [seguida, setSeguida] = useState<{ value: number; sentido: '' | 'sube' | 'baja' }>({ value, sentido: '' });
  let actual = seguida;
  if (seguida.value !== value) {
    actual = { value, sentido: value > seguida.value ? 'sube' : 'baja' };
    setSeguida(actual);
  }
  return (
    <span className="db-cifra">
      <span key={value} className={actual.sentido ? `db-cifra-${actual.sentido}` : undefined}>
        {value}
      </span>
    </span>
  );
}
export function Priority({ priority }: { priority: TicketPriority }) {
  return (
    <span className={`priority ${priority}`}>
      <span className="bars">
        <i />
        <i />
        <i />
      </span>
      {PRIORITY[priority]}
    </span>
  );
}
export async function request<T = unknown>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await daybookFetch(
    path,
    {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    },
    method === 'GET' ? undefined : UNCERTAIN_SEND_MESSAGE,
  );
  return readDaybookJson(response, { mutation: method !== 'GET', validate: domainResponseValidator<T>(path, method) });
}
export function Modal({
  title,
  children,
  onClose,
  wide = false,
  error,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  error?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    // The native dialog traps focus. Lock the page behind it and give focus back on close.
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    ref.current?.showModal();
    return () => {
      document.body.style.overflow = previousOverflow;
      if (opener?.isConnected) opener.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={`modal ${wide ? 'wide' : ''}`}
      onCancel={onClose}
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-head">
        <h2 id={titleId}>{title}</h2>
        <button aria-label="Cerrar" className="icon-button" onClick={onClose}>
          <X size={20} />
        </button>
      </div>
      {error && (
        <div className="modal-error" role="alert">
          {error}
        </div>
      )}
      {children}
    </dialog>
  );
}
// Fase 5 del estándar Daybook: lo que no se puede deshacer se confirma en un
// diálogo propio, con el botón rojo lleno (`--db-danger-action`) que nombra la
// acción —«Eliminar regla», nunca «Aceptar»— y el foco en «Cancelar», la salida
// segura para quien tocó sin querer. Lo que sí se puede deshacer no pasa por
// acá: se hace y el aviso ofrece «Deshacer» durante 10 s.
export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancelar',
  busyLabel = 'Eliminando…',
  busy = false,
  onConfirm,
  onClose,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  busyLabel?: string;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  // Corre después del `showModal()` de Modal (los efectos del hijo van primero
  // y este componente es el padre), que dejaría el foco en la ✕ del encabezado.
  useEffect(() => cancel.current?.focus(), []);
  return (
    <Modal title={title} onClose={() => !busy && onClose()}>
      <div className="confirm-dialog-body">
        <p>{description}</p>
        <div className="confirm-dialog-actions">
          <button ref={cancel} type="button" className="secondary" disabled={busy} onClick={onClose}>
            {cancelLabel}
          </button>
          <button type="button" className="danger-button" disabled={busy} onClick={onConfirm}>
            {busy ? busyLabel : confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}
// Cerrar sesión no tiene vuelta atrás: pregunta antes, con los mismos textos
// que Parte Diario. Lo usan Configuración (Sesión) del equipo y la cabecera
// del portal del cliente.
export function SignOutDialog({ onConfirm, onClose }: { onConfirm: () => void; onClose: () => void }) {
  return (
    <ConfirmDialog
      title="Cerrar sesión"
      description="Vas a salir de Daybook Ticket en este dispositivo y tendrás que ingresar de nuevo para seguir."
      confirmLabel="Cerrar sesión"
      cancelLabel="Seguir trabajando"
      onConfirm={onConfirm}
      onClose={onClose}
    />
  );
}
// The search shortcut is Cmd+K on Apple devices and Ctrl+K elsewhere (the handler accepts both); no hint on a phone.
export function SearchShortcut() {
  const hints = useKeyboardHints();
  return hints.show ? <kbd>{hints.mod} K</kbd> : null;
}
// Bita's shortcut, written like the search one: «Ctrl J» or «⌘ J»; no hint on a phone.
export function BitaShortcut() {
  const hints = useKeyboardHints();
  return hints.show ? <kbd aria-hidden="true">{hints.mod} J</kbd> : null;
}
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <EmptyState icon={<Inbox size={22} />} title={title} text={children} action={action} />;
}
export function Stat({
  label,
  value,
  icon,
  detail,
  color,
  onClick,
}: {
  label: string;
  value: number;
  icon: ReactNode;
  detail: string;
  color: string;
  /** Makes the whole card a shortcut (its label is the button; the card is the area you can press). */
  onClick?: () => void;
}) {
  // The button's name is the label; the number and the detail are its description («Sin asignar», «3. Esperan…»).
  const id = useId(),
    described = onClick ? `${id}-value ${id}-detail` : undefined;
  return (
    <article className={onClick ? `stat-card is-link tone-${color}` : 'stat-card'}>
      <div>
        {onClick ? (
          <button type="button" className="stat-card-link" onClick={onClick} aria-describedby={described}>
            {label}
          </button>
        ) : (
          <span>{label}</span>
        )}
        <span className={`stat-icon ${color}`} aria-hidden="true">
          {icon}
        </span>
      </div>
      <strong id={`${id}-value`}>
        <Cifra value={value} />
      </strong>
      <small id={`${id}-detail`}>{detail}</small>
    </article>
  );
}
export function PageTitle({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div className="page-heading">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}
export type DeskRun = (fn: () => Promise<unknown>, message: string) => Promise<boolean>;
export type ReplyTarget = { memberId: string; ticketId: number; message: Message } | null;
/** What the composer sends: the text, its audience, the quote/mentions, the attachments and its idempotency key. */
export type ComposedMessage = {
  body: string;
  bodyFormat?: 'plain' | 'markdown';
  kind: 'reply' | 'note';
  replyToMessageId?: number | null;
  mentionMemberIds?: string[];
  draftId: string;
  attachmentIds: string[];
  operationId: string;
};
/** Saves a reply or note and answers with the message the server stored, or null when it failed (already notified). */
export type SendMessage = (ticketId: number, message: ComposedMessage) => Promise<Message | null>;

/**
 * A real link to a desk location. A plain click is handled in place (no page load); modified clicks
 * (new tab, new window, download) keep the browser's own behavior, which the old buttons did not allow.
 */
export function DeskLink({
  to,
  onNavigate,
  className,
  children,
  ...rest
}: {
  to: DeskTarget;
  onNavigate: () => void;
  className?: string;
  children: ReactNode;
} & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'onClick' | 'className' | 'children'>) {
  const pathname = usePathname() ?? '';
  return (
    <a
      {...rest}
      className={className}
      href={`${pathname}${deskQuery(to)}`}
      onClick={event => {
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        event.preventDefault();
        onNavigate();
      }}
    >
      {children}
    </a>
  );
}
