'use client';
import { formatDateTime } from '@/lib/date-format';
import { daybookFetch } from '@/lib/browser-request';
import { readDaybookJson } from '@/lib/browser-json';
import { securityResponseValid } from '@/lib/security-response';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { KeyRound, LoaderCircle, ShieldCheck, Monitor, Download } from 'lucide-react';
import type { SecurityAction } from '@/lib/security-model';
import { safeTicketReturnPath } from '@/lib/return-path';
import './security-center.css';
import { SkeletonList } from './estados';
type Status = {
  enabled: boolean;
  recoveryAcknowledged: boolean;
  challengeRequired: boolean;
  fresh: boolean;
  memberId: string;
  role: string;
  canManagePolicy: boolean;
  policy: { requireStaffMfa: boolean; activatedAt: string | null; version: number };
};
type Session = { id: string; label: string; createdAt: string; expiresAt: string; current: boolean };
const actions: Record<SecurityAction, string> = {
  password_verified: 'Contraseña verificada',
  mfa_verified: 'Segundo factor verificado',
  mfa_enabled: 'Doble factor activado',
  mfa_disabled: 'Doble factor desactivado',
  recovery_acknowledged: 'Custodia de recuperación confirmada',
  recovery_regenerated: 'Códigos de recuperación renovados',
  policy_enabled: 'Doble factor del equipo obligatorio',
  policy_disabled: 'Obligación del equipo desactivada',
  session_revoked: 'Sesión cerrada',
  other_sessions_revoked: 'Otras sesiones cerradas',
  platform_backup_created: 'Respaldo de plataforma creado',
  business_export_created: 'Exportación del negocio creada',
  member_permissions_changed: 'Acceso de una cuenta modificado',
  configuration_changed: 'Configuración modificada',
  password_reset_link_created: 'Enlace para nueva contraseña creado',
  password_reset_completed: 'Contraseña restablecida',
};
async function api<T>(path: string, memberId: string | undefined, method = 'GET', body?: unknown): Promise<T> {
  const response = await daybookFetch(path, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {
      ...(memberId ? { 'X-Daybook-Member-Id': memberId } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return readDaybookJson<T>(response, {
    validate: (value): value is T => securityResponseValid(path, method, value),
    mutation: method !== 'GET',
  });
}
export function SecurityCenter({
  memberId,
  returnTo = '/',
  resumeTo = null,
  identityOnly = false,
  embedded = false,
}: {
  memberId?: string;
  returnTo?: string;
  /**
   * Set only when an action sent the person here to verify (`return_to` in the address). After a successful
   * check the page goes back there, where the person repeats the action; nothing is resent automatically.
   */
  resumeTo?: string | null;
  identityOnly?: boolean;
  /**
   * Dentro de Configuración del escritorio: no muestra «Volver a Daybook Ticket»
   * ni su «Cerrar sesión», porque la vista ya tiene su propia sección Sesión
   * (que pregunta antes de salir). Solo cambia lo que se ve; los flujos de
   * contraseña, doble factor y verificación quedan igual.
   */
  embedded?: boolean;
}) {
  const router = useRouter();
  const call = useCallback(
    <T,>(path: string, id: string | undefined, method = 'GET', body?: unknown) =>
      api<T>(identityOnly ? path.replace(/^\/api\/security/, '/api/account/security') : path, id, method, body),
    [identityOnly],
  );
  const [status, setStatus] = useState<Status | null>(null),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false);
  const [sessions, setSessions] = useState<Session[]>([]),
    [totpURI, setTotpURI] = useState(''),
    [codes, setCodes] = useState<string[]>([]),
    [recoverySaved, setRecoverySaved] = useState(false),
    [showKey, setShowKey] = useState(false),
    [backupMode, setBackupMode] = useState(false);
  const load = useCallback(async () => {
    const value = await call<Status>('/api/security', memberId);
    setStatus(value);
    if (!value.challengeRequired)
      setSessions((await call<{ sessions: Session[] }>('/api/security/sessions', memberId)).sessions);
    else setSessions([]);
    return value;
  }, [memberId, call]);
  useEffect(() => {
    let live = true;
    void call<Status>('/api/security', memberId)
      .then(async value => {
        if (!live) return;
        setStatus(value);
        if (!value.challengeRequired) {
          const devices = await call<{ sessions: Session[] }>('/api/security/sessions', memberId);
          if (live) setSessions(devices.sessions);
        }
      })
      .catch(reason => {
        if (live) setError(reason instanceof Error ? reason.message : 'No se pudo consultar seguridad.');
      });
    return () => {
      live = false;
    };
  }, [memberId, call]);
  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await work();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo completar la operación.');
    } finally {
      setBusy(false);
    }
  };
  const resume = embedded ? null : resumeTo;
  // After a successful check: say so, and go back to the screen that asked for it.
  const verified = (message: string) => {
    if (!resume) {
      setNotice(message);
      return;
    }
    setNotice(`${message} Volviendo a donde estabas…`);
    window.location.assign(resume);
  };
  const secret = totpURI ? new URL(totpURI).searchParams.get('secret') || '' : '';
  return (
    <div className="security-center">
      <section className="panel">
        <div className="section-head">
          <h2>
            <ShieldCheck size={19} />
            Seguridad de tu cuenta
          </h2>
          <button
            className="text-button"
            type="button"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await load();
              })
            }
          >
            Actualizar
          </button>
        </div>
        <div className="security-body">
          {error && (
            <p className="security-error" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="security-notice" role="status">
              {notice}
            </p>
          )}
          {resume && status && !status.fresh && !notice && (
            <p className="security-notice" role="status">
              Para terminar lo que estabas haciendo, confirma tu identidad. Después volverás solo a esa pantalla y
              tendrás cinco minutos para repetir la acción.
            </p>
          )}
          {!status && !error && <SkeletonList label="Consultando tu cuenta…" rows={1} lines={2} />}
          {status && (
            <>
              <p>
                {status.challengeRequired
                  ? 'El equipo requiere verificar el segundo factor antes de acceder a los tickets.'
                  : status.enabled
                    ? 'Tu cuenta utiliza una aplicación autenticadora.'
                    : 'Protege tu acceso con una aplicación autenticadora y códigos de recuperación.'}
              </p>
              <div className="security-badges">
                <span>{status.enabled ? 'Doble factor activado' : 'Doble factor sin activar'}</span>
                <span>{status.policy.requireStaffMfa ? 'Obligatorio para el equipo' : 'Opcional para el equipo'}</span>
                <span>{status.fresh ? 'Identidad verificada hace poco' : 'Identidad sin verificar'}</span>
              </div>
              {!status.enabled && !totpURI && (
                <div className="security-policy">
                  <h3>Verificar mi identidad</h3>
                  <p>
                    Confirma tu contraseña para cerrar sesiones, exportar datos o cambiar políticas. Vale por cinco
                    minutos.
                  </p>
                  <form
                    onSubmit={event => {
                      event.preventDefault();
                      const form = event.currentTarget,
                        password = String(new FormData(form).get('password') || '');
                      void run(async () => {
                        await call('/api/security', memberId, 'POST', { action: 'reauthenticate', password });
                        form.reset();
                        await load();
                        verified('Contraseña verificada para esta sesión.');
                      });
                    }}
                  >
                    <label>
                      Contraseña actual
                      <input
                        name="password"
                        type="password"
                        autoComplete="current-password"
                        required
                        maxLength={128}
                        disabled={busy}
                      />
                    </label>
                    <button className="primary" disabled={busy}>
                      Verificar contraseña
                    </button>
                  </form>
                </div>
              )}
              {!status.enabled && !totpURI && (
                // A second, separate step: activating the second factor asks for the password again on its own
                // (the server checks it), so it gets its own title instead of a bare second password box.
                <div className="security-policy">
                  <h3>Activar doble factor</h3>
                  <p>Prepara una aplicación autenticadora en tu teléfono. Para empezar, escribe tu contraseña.</p>
                  <form
                    onSubmit={event => {
                      event.preventDefault();
                      const form = event.currentTarget,
                        password = String(new FormData(form).get('password') || '');
                      void run(async () => {
                        const result = await call<{ totpURI: string; backupCodes: string[] }>(
                          '/api/auth/two-factor/enable',
                          memberId,
                          'POST',
                          { password, method: 'totp' },
                        );
                        setTotpURI(result.totpURI);
                        setCodes(result.backupCodes);
                        setRecoverySaved(false);
                        setShowKey(false);
                        form.reset();
                      });
                    }}
                  >
                    <label>
                      Contraseña para activar
                      <input
                        name="password"
                        type="password"
                        autoComplete="current-password"
                        required
                        maxLength={128}
                        disabled={busy}
                      />
                    </label>
                    <button className="primary" disabled={busy}>
                      <KeyRound size={16} />
                      Preparar aplicación autenticadora
                    </button>
                  </form>
                </div>
              )}
              {totpURI && (
                <div className="security-enrollment">
                  <h3>Configura tu aplicación</h3>
                  <p>
                    Añade una cuenta manualmente: nombre <strong>Daybook Ticket</strong>, código de tiempo de 6 dígitos
                    y período de 30 segundos. La clave se muestra solo en esta pantalla y nunca se envía a un servicio
                    de imágenes.
                  </p>
                  <button
                    className="secondary"
                    type="button"
                    disabled={busy}
                    aria-expanded={showKey}
                    onClick={() => setShowKey(!showKey)}
                  >
                    {showKey ? 'Ocultar clave' : 'Mostrar clave de configuración'}
                  </button>
                  {showKey && <code className="security-secret">{secret}</code>}
                </div>
              )}
              {(status.enabled || totpURI) && (
                <form
                  onSubmit={event => {
                    event.preventDefault();
                    const form = event.currentTarget,
                      fields = new FormData(form),
                      password = String(fields.get('password') || ''),
                      code = String(fields.get('code') || ''),
                      // Activating the second factor shows recovery codes on this page: never leave before they are saved.
                      enrolling = Boolean(totpURI) || codes.length > 0;
                    void run(async () => {
                      if (password)
                        await call('/api/security', memberId, 'POST', { action: 'reauthenticate', password });
                      await call(
                        backupMode ? '/api/auth/two-factor/verify-backup-code' : '/api/auth/two-factor/verify-totp',
                        memberId,
                        'POST',
                        { code },
                      );
                      form.reset();
                      setTotpURI('');
                      setShowKey(false);
                      await load();
                      if (enrolling) setNotice('Identidad verificada.');
                      else verified('Identidad verificada.');
                    });
                  }}
                >
                  {status.enabled && (
                    <label>
                      Contraseña para acciones sensibles
                      <input
                        name="password"
                        type="password"
                        autoComplete="current-password"
                        maxLength={128}
                        disabled={busy}
                      />
                      <small>Completa también tu contraseña para cambiar políticas, cerrar sesiones o exportar.</small>
                    </label>
                  )}
                  <label>
                    {backupMode ? 'Código de recuperación' : 'Código del autenticador'}
                    <input
                      key={backupMode ? 'backup' : 'totp'}
                      name="code"
                      type="text"
                      inputMode={backupMode ? 'text' : 'numeric'}
                      autoComplete="one-time-code"
                      required
                      minLength={backupMode ? 1 : 6}
                      maxLength={backupMode ? 64 : 6}
                      pattern={backupMode ? undefined : '[0-9]{6}'}
                      disabled={busy}
                    />
                  </label>
                  <div className="security-actions">
                    <button className="primary" disabled={busy}>
                      {busy && <LoaderCircle size={15} className="spin" />}Verificar identidad
                    </button>
                    {status.enabled && (
                      <button
                        type="button"
                        className="text-button"
                        disabled={busy}
                        onClick={() => setBackupMode(!backupMode)}
                      >
                        {backupMode ? 'Usar aplicación' : 'Usar recuperación'}
                      </button>
                    )}
                  </div>
                </form>
              )}
              {codes.length > 0 && (
                <div className="security-recovery">
                  <h3>Códigos de recuperación</h3>
                  <p>
                    Guárdalos fuera de Daybook. Cada código se utiliza una sola vez; no los compartas en tickets ni
                    correos.
                  </p>
                  <ul>
                    {codes.map(code => (
                      <li key={code}>
                        <code>{code}</code>
                      </li>
                    ))}
                  </ul>
                  <label className="checkbox-label">
                    <input
                      type="checkbox"
                      checked={recoverySaved}
                      disabled={busy}
                      onChange={event => setRecoverySaved(event.target.checked)}
                    />
                    Guardé estos códigos en un lugar seguro.
                  </label>
                  <button
                    className="secondary"
                    type="button"
                    disabled={busy || !recoverySaved || !status.enabled}
                    onClick={() =>
                      void run(async () => {
                        await call('/api/security', memberId, 'POST', {
                          action: 'acknowledge_recovery',
                          confirmed: true,
                        });
                        setCodes([]);
                        setRecoverySaved(false);
                        await load();
                        setNotice('Custodia de recuperación confirmada.');
                      })
                    }
                  >
                    Confirmar custodia y ocultar códigos
                  </button>
                </div>
              )}
              {status.enabled && !codes.length && !status.recoveryAcknowledged && (
                <p className="security-notice">
                  Debes renovar y guardar tus códigos antes de activar la obligación del equipo.
                </p>
              )}
              {status.enabled && (
                <details>
                  <summary>Gestionar recuperación y autenticador</summary>
                  <form
                    onSubmit={event => {
                      event.preventDefault();
                      const form = event.currentTarget,
                        password = String(new FormData(form).get('password') || '');
                      void run(async () => {
                        const result = await api<{ backupCodes: string[] }>(
                          '/api/auth/two-factor/generate-backup-codes',
                          memberId,
                          'POST',
                          { password },
                        );
                        setCodes(result.backupCodes);
                        setRecoverySaved(false);
                        form.reset();
                        await load();
                      });
                    }}
                  >
                    <label>
                      Contraseña para renovar códigos
                      <input
                        type="password"
                        name="password"
                        autoComplete="current-password"
                        required
                        maxLength={128}
                        disabled={busy}
                      />
                    </label>
                    <button className="secondary" disabled={busy || !status.fresh}>
                      Generar códigos nuevos
                    </button>
                  </form>
                  {!status.policy.requireStaffMfa && (
                    <form
                      onSubmit={event => {
                        event.preventDefault();
                        const form = event.currentTarget,
                          password = String(new FormData(form).get('password') || '');
                        void run(async () => {
                          await api('/api/auth/two-factor/disable', memberId, 'POST', { password });
                          form.reset();
                          setCodes([]);
                          await load();
                          setNotice('Doble factor desactivado para tu cuenta.');
                        });
                      }}
                    >
                      <label>
                        Contraseña para desactivar
                        <input
                          type="password"
                          name="password"
                          autoComplete="current-password"
                          required
                          maxLength={128}
                          disabled={busy}
                        />
                      </label>
                      <button className="secondary" disabled={busy || !status.fresh}>
                        Desactivar mi segundo factor
                      </button>
                    </form>
                  )}
                </details>
              )}
              {status.canManagePolicy && (
                <div className="security-policy">
                  <h3>Política del equipo</h3>
                  <p>
                    Al activarla, los agentes y administradores deberán verificar su segundo factor antes de volver a
                    consultar tickets. Los clientes conservan su acceso habitual. Primero debes guardar los códigos y
                    verificar tu identidad.
                  </p>
                  <button
                    className="secondary"
                    type="button"
                    disabled={
                      busy ||
                      !status.fresh ||
                      (!status.policy.requireStaffMfa && (!status.enabled || !status.recoveryAcknowledged))
                    }
                    onClick={() =>
                      void run(async () => {
                        setStatus(
                          await api<Status>('/api/security/policy', memberId, 'PATCH', {
                            requireStaffMfa: !status.policy.requireStaffMfa,
                            version: status.policy.version,
                          }),
                        );
                        setNotice('Política del equipo actualizada.');
                      })
                    }
                  >
                    {status.policy.requireStaffMfa
                      ? 'Desactivar obligación del equipo'
                      : 'Exigir doble factor al equipo'}
                  </button>
                </div>
              )}
              {!embedded && (
                <div className="security-actions">
                  {!status.challengeRequired && (
                    <a className="secondary" href={safeTicketReturnPath(returnTo)}>
                      Volver a Daybook Ticket
                    </a>
                  )}
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await api('/api/auth/sign-out', memberId, 'POST', {});
                        setCodes([]);
                        setTotpURI('');
                        setShowKey(false);
                        router.replace('/login');
                        router.refresh();
                      })
                    }
                  >
                    Cerrar sesión
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </section>
      {status && !status.challengeRequired && (
        <section className="panel">
          <div className="section-head">
            <h2>
              <Monitor size={18} />
              Sesiones de mi cuenta
            </h2>
          </div>
          <div className="security-body">
            <p>
              Los dispositivos se identifican por navegador y sistema, sin mostrar direcciones IP ni credenciales de
              sesión.
            </p>
            <ul className="security-session-list">
              {sessions.map(session => (
                <li key={session.id}>
                  <div>
                    <strong>{session.label}</strong>
                    <small>
                      Inicio: {formatDateTime(session.createdAt)}
                      {session.current ? ' · Esta sesión' : ''}
                    </small>
                  </div>
                  {!session.current && (
                    <button
                      className="secondary"
                      type="button"
                      disabled={busy || !status.fresh}
                      onClick={() =>
                        void run(async () => {
                          await call('/api/security/sessions', memberId, 'DELETE', { id: session.id });
                          await load();
                          setNotice('Sesión cerrada.');
                        })
                      }
                    >
                      Cerrar sesión
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <button
              className="secondary"
              type="button"
              disabled={busy || !status.fresh || sessions.filter(s => !s.current).length === 0}
              onClick={() =>
                void run(async () => {
                  await call('/api/security/sessions', memberId, 'DELETE', { others: true });
                  await load();
                  setNotice('Las otras sesiones quedaron cerradas.');
                })
              }
            >
              Cerrar las otras sesiones
            </button>
          </div>
        </section>
      )}
      {status && ['owner', 'admin'].includes(status.role) && !status.challengeRequired && (
        <BusinessExportPanel memberId={status.memberId} fresh={status.fresh} />
      )}
    </div>
  );
}
function BusinessExportPanel({ memberId, fresh }: { memberId: string; fresh: boolean }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  return (
    <section className="panel">
      <div className="section-head">
        <h2>
          <Download size={18} />
          Exportar datos del negocio
        </h2>
      </div>
      <form
        className="security-body"
        onSubmit={async event => {
          event.preventDefault();
          if (busy) return;
          const form = event.currentTarget,
            password = String(new FormData(form).get('exportPassword') || '');
          setBusy(true);
          setError('');
          try {
            const response = await daybookFetch('/api/security/export', {
              method: 'POST',
              credentials: 'same-origin',
              cache: 'no-store',
              headers: { 'Content-Type': 'application/json', 'X-Daybook-Member-Id': memberId },
              body: JSON.stringify({ password, confirmation: 'EXPORTAR NEGOCIO' }),
            });
            if (!response.ok) {
              const data = await response.json().catch(() => ({}));
              throw new Error(data.error || 'No se pudo exportar.');
            }
            const url = URL.createObjectURL(await response.blob()),
              link = document.createElement('a');
            link.href = url;
            link.download = 'daybook-negocio.export';
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 30000);
            form.reset();
          } catch (reason) {
            setError(reason instanceof Error ? reason.message : 'No se pudo exportar.');
          } finally {
            setBusy(false);
          }
        }}
      >
        <p>
          Incluye información de este negocio y sus archivos enviados. Excluye cuentas de acceso globales, contraseñas,
          sesiones, claves, tokens y suscripciones de dispositivos. Este archivo no sustituye la recuperación operativa
          de la plataforma.
        </p>
        <label>
          Clave para cifrar la exportación
          <input
            name="exportPassword"
            type="password"
            autoComplete="new-password"
            minLength={16}
            maxLength={256}
            required
            disabled={busy}
          />
        </label>
        {error && (
          <p role="alert" className="security-error">
            {error}
          </p>
        )}
        <button className="primary" disabled={busy || !fresh}>
          {busy ? <LoaderCircle size={15} className="spin" /> : <Download size={15} />}Descargar exportación privada
        </button>
      </form>
    </section>
  );
}
type Health = {
  jobs: {
    id: string;
    name: string;
    lastStartedAt: string | null;
    lastSucceededAt: string | null;
    lastFailedAt: string | null;
    lastErrorCode: string | null;
  }[];
  mail: { status: string; count: number }[];
  inbound: { status: string; count: number }[];
  scheduler: { lastSucceededAt: string | null; lastFailedAt: string | null; lastErrorCode: string | null } | null;
  backups: { id: string; status: string; localDate: string; verifiedAt: string | null; errorCode: string | null }[];
  checkedAt: string;
};
type Audit = {
  items: { id: string; actorName: string; action: SecurityAction; createdAt: string }[];
  nextCursor: string | null;
};
export function SecurityHealthPanel({ memberId }: { memberId: string }) {
  const [data, setData] = useState<Health | null>(null),
    [audit, setAudit] = useState<Audit>({ items: [], nextCursor: null }),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const [health, events] = await Promise.all([
      api<Health>('/api/security/health', memberId),
      api<Audit>('/api/security/audit', memberId),
    ]);
    setData(health);
    setAudit(events);
  }, [memberId]);
  useEffect(() => {
    let live = true;
    Promise.all([api<Health>('/api/security/health', memberId), api<Audit>('/api/security/audit', memberId)])
      .then(([health, events]) => {
        if (live) {
          setData(health);
          setAudit(events);
        }
      })
      .catch(reason => {
        if (live) setError(reason instanceof Error ? reason.message : 'No se pudo consultar.');
      });
    return () => {
      live = false;
    };
  }, [memberId]);
  return (
    <section className="panel security-center">
      <div className="section-head">
        <h2>
          <ShieldCheck size={18} />
          Salud y auditoría
        </h2>
        <button
          className="text-button"
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError('');
            try {
              await load();
            } catch (reason) {
              setError(reason instanceof Error ? reason.message : 'No se pudo consultar.');
            } finally {
              setBusy(false);
            }
          }}
        >
          Actualizar
        </button>
      </div>
      <div className="security-body">
        {error && (
          <p role="alert" className="security-error">
            {error}
          </p>
        )}
        {!data && !error && <SkeletonList label="Consultando estado…" rows={1} lines={2} />}
        {data && (
          <>
            <div className="security-health-grid">
              <div>
                <h3>Correo saliente</h3>
                {data.mail.length ? (
                  data.mail.map(row => (
                    <p key={row.status}>
                      {row.status}: {row.count}
                    </p>
                  ))
                ) : (
                  <p>Sin envíos registrados.</p>
                )}
              </div>
              <div>
                <h3>Correo recibido</h3>
                {data.inbound.length ? (
                  data.inbound.map(row => (
                    <p key={row.status}>
                      {row.status}: {row.count}
                    </p>
                  ))
                ) : (
                  <p>Sin ingresos registrados.</p>
                )}
              </div>
              <div>
                <h3>Programadores</h3>
                {data.jobs.map(job => (
                  <div key={job.id}>
                    <strong>{job.name}</strong>
                    <p>
                      Última pasada correcta:{' '}
                      {job.lastSucceededAt ? formatDateTime(job.lastSucceededAt) : 'Aún no registrada'}
                    </p>
                    {job.lastErrorCode && <p>Revisión pendiente: {job.lastErrorCode}</p>}
                  </div>
                ))}
              </div>
              <div>
                <h3>Respaldos</h3>
                {data.backups.length ? (
                  data.backups.map(row => (
                    <p key={row.id}>
                      {row.localDate} · {row.status}
                      {row.verifiedAt ? ' · Integridad comprobada' : ''}
                    </p>
                  ))
                ) : (
                  <p>Aún no hay respaldos registrados.</p>
                )}
              </div>
            </div>
            <h3>Actividad administrativa</h3>
            {!audit.items.length ? (
              <p>Aún no hay eventos de seguridad registrados.</p>
            ) : (
              <ul className="security-audit-list">
                {audit.items.map(event => (
                  <li key={event.id}>
                    <strong>{actions[event.action] || 'Acción de seguridad'}</strong>
                    <span>{event.actorName}</span>
                    <time dateTime={event.createdAt}>{formatDateTime(event.createdAt)}</time>
                  </li>
                ))}
              </ul>
            )}
            {audit.nextCursor && (
              <button
                className="secondary"
                disabled={busy}
                type="button"
                onClick={async () => {
                  setBusy(true);
                  setError('');
                  try {
                    const next = await api<Audit>(
                      `/api/security/audit?cursor=${encodeURIComponent(audit.nextCursor!)}`,
                      memberId,
                    );
                    setAudit(old => ({ items: [...old.items, ...next.items], nextCursor: next.nextCursor }));
                  } catch (reason) {
                    setError(reason instanceof Error ? reason.message : 'No se pudo cargar.');
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Cargar eventos anteriores
              </button>
            )}
          </>
        )}
      </div>
    </section>
  );
}
