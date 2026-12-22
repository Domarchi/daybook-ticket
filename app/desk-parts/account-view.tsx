'use client';
import { currentWorkspaceId } from '@/lib/workspace-client';
import { workspaceHome } from '@/lib/workspace-model';
import { LifeBuoy, LogOut } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { type Workspace } from '../../lib/types';
import { memberRoleLabel } from '../../lib/role-labels';
import { ThemeChoice, type ThemePreference } from '../evolution-controls';
import { MyAvailabilityPanel } from '../operations-settings';
import { SecurityCenter, SecurityHealthPanel } from '../security-center';
import { PageTitle, View } from './shared';

const AVAILABILITY_HEADING = 'configuracion-disponibilidad';

/**
 * Configuración de la persona, como la de Parte Diario: Apariencia, Cuenta, Sesión y Ayuda. Es para todos los
 * roles del equipo y no decide nada por su cuenta: el tema lo guarda el escritorio (el mismo que cambia el botón
 * del riel), la seguridad son los mismos paneles que antes estaban en «Seguridad» y «Cerrar sesión» abre la
 * confirmación de siempre. Los ajustes del espacio (solo administradores) son otra vista: ?view=settings.
 */
export function AccountView({
  data,
  viewerName,
  isAdmin,
  theme,
  themeError,
  onChooseTheme,
  onSignOut,
  go,
  focusAvailability = 0,
  onAvailabilityFocused,
}: {
  data: Workspace;
  viewerName: string;
  isAdmin: boolean;
  theme: ThemePreference;
  themeError: string;
  onChooseTheme: (theme: ThemePreference) => void;
  onSignOut: () => void;
  go: (view: View) => void;
  /** Not 0 when «Mi disponibilidad» was just chosen in the rail: scroll to the card and focus its heading, once. */
  focusAvailability?: number;
  /** Clears the signal: called as soon as the view takes it, so the next visit opens at the top. */
  onAvailabilityFocused?: () => void;
}) {
  const viewer = data.viewer!;
  const frame = useRef(0);
  useEffect(() => {
    if (!focusAvailability) return;
    onAvailabilityFocused?.();
    // One frame later: the phone drawer that was just closed returns focus to ☰ first. Clearing the signal re-runs
    // this effect with 0, so the frame is not cancelled here; only leaving the view cancels it (below).
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const heading = document.getElementById(AVAILABILITY_HEADING);
      heading?.scrollIntoView({ block: 'start' });
      heading?.focus({ preventScroll: true });
    });
  }, [focusAvailability, onAvailabilityFocused]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  return (
    <div className="account-view">
      <PageTitle title="Configuración" />
      <section className="panel settings-card" aria-labelledby="configuracion-apariencia">
        <div className="settings-card-head">
          <span className="settings-kicker">Apariencia</span>
          <h2 id="configuracion-apariencia">Cómo se ve la aplicación</h2>
        </div>
        <ThemeChoice theme={theme} onChoose={onChooseTheme} />
        <p className="settings-note">
          «Según el sistema» sigue el modo claro u oscuro del dispositivo, también cuando cambia. La elección queda
          guardada en tu cuenta.
        </p>
        {themeError && (
          <p className="settings-note settings-note--error" role="status">
            {themeError}
          </p>
        )}
      </section>
      <section className="panel settings-card" aria-labelledby="configuracion-cuenta">
        <div className="settings-card-head">
          <span className="settings-kicker">Cuenta</span>
          <h2 id="configuracion-cuenta">{viewerName}</h2>
        </div>
        <dl className="settings-facts">
          <div>
            <dt>Correo</dt>
            <dd>{viewer.email}</dd>
          </div>
          <div>
            <dt>Rol</dt>
            <dd>{memberRoleLabel(viewer)}</dd>
          </div>
        </dl>
      </section>
      {/* La disponibilidad para el reparto automático: salió del Resumen y vive aquí. «Mi disponibilidad» del riel
          trae hasta esta tarjeta y deja el foco en su título. */}
      <MyAvailabilityPanel key={viewer.id} memberId={viewer.id} headingId={AVAILABILITY_HEADING} />
      {/* La seguridad de la cuenta, tal como estaba en la vista «Seguridad». */}
      <SecurityCenter
        key={`security:${viewer.id}`}
        memberId={viewer.id}
        returnTo={workspaceHome(currentWorkspaceId())}
        embedded
      />
      {isAdmin &&
        (data.evolution?.features.security ? (
          <SecurityHealthPanel key={`health:${viewer.id}`} memberId={viewer.id} />
        ) : (
          <p className="info-note">
            El panel de salud y auditoría está preparado. Activa Seguridad en las funciones del espacio para revisarlo.
            El acceso y la política de doble factor se siguen aplicando.
          </p>
        ))}
      <section className="panel settings-card" aria-labelledby="configuracion-sesion">
        <div className="settings-card-head">
          <span className="settings-kicker">Sesión</span>
          <h2 id="configuracion-sesion">Salir de este dispositivo</h2>
        </div>
        <p className="settings-note">Tendrás que ingresar de nuevo para seguir.</p>
        <div className="settings-actions">
          <button type="button" className="danger-button" onClick={onSignOut}>
            <LogOut size={17} aria-hidden="true" />
            Cerrar sesión
          </button>
        </div>
      </section>
      <section className="panel settings-card" aria-labelledby="configuracion-ayuda">
        <div className="settings-card-head">
          <span className="settings-kicker">Ayuda</span>
          <h2 id="configuracion-ayuda">Centro de ayuda</h2>
        </div>
        <p className="settings-note">
          Los artículos que consultan los clientes, con las versiones aprobadas para cada empresa.
        </p>
        <div className="settings-actions">
          <button type="button" className="secondary" onClick={() => go('portal')}>
            <LifeBuoy size={17} aria-hidden="true" />
            Abrir el centro de ayuda
          </button>
        </div>
      </section>
    </div>
  );
}
