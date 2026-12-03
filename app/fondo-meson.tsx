// El fondo de Ticket por dentro: el mesón de atención del acceso, quieto (propuesta de diseño del 2 de diciembre de
// 2026). Detrás del área de trabajo, nunca del riel: el patrón de talones del acceso sin deslizarse y mucho más tenue,
// y el foco dorado arriba a la derecha. Se apaga hacia abajo a la izquierda, donde están la bandeja y los
// formularios. Es solo adorno: aria-hidden, sin puntero, sin movimiento y fuera de la impresión. Los estilos están en
// fondo-meson.css; el dispensador y la ponchadora siguen solo en el acceso.
import { TicketStubPattern } from './talon';

export function CounterBackground() {
  return (
    <div className="fondo-meson" aria-hidden="true">
      <div className="fondo-meson-foco" />
      <TicketStubPattern />
    </div>
  );
}
