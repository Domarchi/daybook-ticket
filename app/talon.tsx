// El talón perforado, el detalle propio de Ticket (propuesta de diseño del 30 de noviembre de 2026): un ticket es un
// número que alguien guarda hasta que lo atienden. Al solucionarlo, la perforadora deja el rombo dorado del logo.
//
// Cada dibujo es un componente pequeño y solo se usa en sus lugares fijos: el aviso «Ticket solucionado», el ticket
// solucionado del portal, las tarjetas del celular y «Mis tickets», la bandeja vacía, la primera carga y el fondo del
// acceso. Las formas son aria-hidden; el número y el texto quedan a la vista. Los estilos están en talon.css (sin
// colores sueltos: todo sale de @daybook/design) y se importan en app/layout.tsx.
import { ticketDigits, ticketNumber } from '@/lib/ticket-number';

/** El talón de las listas: el número y, si el ticket ya se solucionó, el hueco en forma de rombo. */
export function TicketStub({ id, punched }: { id: number; punched: boolean }) {
  return (
    <span className={punched ? 'talon-stub is-punched' : 'talon-stub'}>
      <span className="talon-num">{ticketNumber(id)}</span>
      {punched && <span className="talon-hueco" aria-hidden="true" />}
    </span>
  );
}

/**
 * El ticket entero: talón con su número y el hueco, la línea perforada y el cuerpo con el estado, el asunto y un
 * dato real. Quieto, muestra la pose final (perforado y un poco suelto de la línea). Con `play` la perforadora baja,
 * deja el rombo, el estado pasa de `before` a `after` y el talón se suelta, en 1,4 s; con «reducir movimiento» se
 * ve directamente la pose final.
 */
export function PunchedTicket({
  id,
  subject,
  meta,
  before,
  after,
  play = false,
}: {
  id: number;
  subject: string;
  meta?: string;
  before?: string;
  after: string;
  play?: boolean;
}) {
  return (
    <div className={play ? 'talon talon--play' : 'talon'}>
      <div className="talon-talon">
        {play && <span className="talon-golpe" aria-hidden="true" />}
        <small>Ticket</small>
        <span className="talon-num">{ticketNumber(id)}</span>
        <span className="talon-hueco" aria-hidden="true" />
      </div>
      <div className="talon-cuerpo">
        <span className="talon-chip">
          {before && (
            <span className="talon-antes" aria-hidden="true">
              {before}
            </span>
          )}
          <span className="talon-despues">{after}</span>
        </span>
        <span className="talon-asunto">{subject}</span>
        {meta && <span className="talon-meta">{meta}</span>}
      </div>
    </div>
  );
}

/**
 * El dispensador de números. Su pantalla muestra `number` (el último atendido) o queda vacía si no hay uno real.
 * Con `printing` sale un talón en blanco por la ranura, una y otra vez: es la primera carga.
 */
export function TicketDispenser({ number, printing = false }: { number?: number | null; printing?: boolean }) {
  return (
    <svg
      className="talon-dispensador"
      viewBox={printing ? '0 0 200 128' : '0 0 200 104'}
      width={printing ? 120 : 104}
      height={printing ? 77 : 54}
      aria-hidden="true"
      focusable="false"
    >
      <rect className="talon-d-cuerpo" x="50" y="8" width="100" height="74" rx="12" />
      <rect className="talon-d-pantalla" x="64" y="20" width="72" height="28" rx="4" />
      {number != null && (
        <text className="talon-d-numero" x="100" y="40" textAnchor="middle">
          {ticketDigits(number)}
        </text>
      )}
      <rect className="talon-d-pantalla" x="70" y="64" width="60" height="5" rx="2.5" />
      {!printing && (
        // Quieto, con un talón asomado: sin él, sin número en la pantalla, el
        // dispensador se lee como una caja cualquiera.
        <svg x="0" y="67" width="200" height="37" overflow="hidden">
          <g>
            <rect className="talon-d-boleto" x="78" y="-1" width="44" height="40" rx="2" />
            <line className="talon-d-perforado" x1="80" y1="11" x2="120" y2="11" />
            <polygon className="talon-d-rombo" points="100,2 102.16,5 100,8 97.84,5" />
            <rect className="talon-d-linea" x="88" y="20" width="24" height="3" rx="1.5" />
            <rect className="talon-d-linea" x="92" y="27" width="16" height="3" rx="1.5" />
          </g>
        </svg>
      )}
      {printing && (
        // El svg anidado recorta lo que queda sobre la ranura: el talón nace en ella.
        <svg x="0" y="67" width="200" height="70" overflow="hidden">
          <g className="talon-imprime">
            <rect className="talon-d-boleto" x="78" y="-1" width="44" height="40" rx="2" />
            <line className="talon-d-perforado" x1="80" y1="11" x2="120" y2="11" />
            <polygon className="talon-d-rombo" points="100,2 102.16,5 100,8 97.84,5" />
            <rect className="talon-d-linea" x="88" y="20" width="24" height="3" rx="1.5" />
            <rect className="talon-d-linea" x="92" y="27" width="16" height="3" rx="1.5" />
          </g>
        </svg>
      )}
    </svg>
  );
}

/** Talones en línea fina detrás de la tarjeta de acceso. Solo adorno. */
export function TicketStubPattern() {
  return (
    <svg className="talon-fondo" aria-hidden="true" focusable="false">
      <defs>
        <pattern
          id="talon-fondo-patron"
          width="64"
          height="38"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(-10)"
        >
          <rect className="talon-fondo-boleto" x="4" y="6" width="54" height="24" rx="3" />
          <line className="talon-fondo-perforado" x1="20" y1="7" x2="20" y2="29" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#talon-fondo-patron)" />
    </svg>
  );
}
