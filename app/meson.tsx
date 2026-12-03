'use client';
// El mesón de atención: el fondo del acceso a Ticket (propuesta de diseño aprobada el 1 de diciembre de 2026).
//
// Detrás de la tarjeta hay un foco dorado muy suave y el patrón de talones, que se desliza en diagonal. Desde 1100 px
// aparece el oficio a los lados: a la derecha el dispensador entrega un talón cada 7 s y el número de su visor sube;
// a la izquierda la ponchadora perfora el talón de arriba de una pila cada 6 s. Todo es adorno: aria-hidden y sin
// eventos de puntero. Los tiempos están en lib/ticket-meson.ts y el movimiento en meson.css, que se importa en
// app/layout.tsx junto a talon.css.
import { useState, useSyncExternalStore } from 'react';
import { displayNumber } from '@/lib/ticket-meson';
import { TicketDispenser, TicketSlip, TicketStubPattern } from './talon';

type Mode = 'quieto' | 'vivo' | 'pausado';

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

function subscribe(onChange: () => void) {
  const reduced = window.matchMedia(REDUCED_MOTION);
  reduced.addEventListener('change', onChange);
  document.addEventListener('visibilitychange', onChange);
  return () => {
    reduced.removeEventListener('change', onChange);
    document.removeEventListener('visibilitychange', onChange);
  };
}

// Con «reducir movimiento» todo queda en su pose final; con la pestaña oculta las animaciones se pausan donde van.
function currentMode(): Mode {
  if (window.matchMedia(REDUCED_MOTION).matches) return 'quieto';
  return document.hidden ? 'pausado' : 'vivo';
}

// El servidor y la hidratación usan la pose quieta: talón colgando, visor en el primer número y rombo perforado.
const serverMode = (): Mode => 'quieto';

export function ServiceCounterBackdrop() {
  const mode = useSyncExternalStore(subscribe, currentMode, serverMode);
  const [cuts, setCuts] = useState(0);
  return (
    <div className="meson" data-modo={mode} aria-hidden="true">
      <div className="meson-foco" />
      <TicketStubPattern />
      <div className="meson-dispensador">
        <TicketDispenser dispensing number={displayNumber(cuts)} onDispensed={() => setCuts(c => c + 1)} />
      </div>
      <svg className="meson-ponche" viewBox="0 0 220 300" width={220} height={300} aria-hidden="true" focusable="false">
        {/* La pila: dos talones sin perforar, levemente girados, y el de arriba, que es el que se perfora. */}
        <g transform="translate(72 184) rotate(-5) scale(2)">
          <TicketSlip rombo={false} />
        </g>
        <g transform="translate(64 176) rotate(3) scale(2)">
          <TicketSlip rombo={false} />
        </g>
        <g className="meson-arriba">
          <g transform="translate(60 170) scale(2)">
            <TicketSlip />
          </g>
        </g>
        {/* La ponchadora, arriba. Al bajar 114 px la punta llega al centro del rombo (104, 182). */}
        <g transform="translate(104 65)">
          <g className="meson-ponchadora">
            <rect x="-34" y="-58" width="68" height="14" rx="7" />
            <rect x="-16" y="-46" width="32" height="40" rx="5" />
            <path d="M-6 -6h12l-6 9z" />
          </g>
        </g>
      </svg>
    </div>
  );
}
