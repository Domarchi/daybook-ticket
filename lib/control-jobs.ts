import type { Database } from '../db/database';
import type { AccessContext } from './access';
import { lockControlAccess, recordControlAudit } from './control-access';
import { invitationMails, MAX_REMINDERS_PER_TICK } from './invitation-reminders';
import { invitationReminderDecision, withinSendingHours } from './invitation-reminders-model';
import { getSettingsInTransaction } from './settings-transaction';
import { DEFAULT_SETTINGS, type Settings } from './types';
import { notificationEnvironment } from './mail-templates';
import { acquireTicketWorkLock } from './work-lock';

/**
 * What runs by itself in this workspace, for the Centro de control (E2, no migration). Everything is read from the
 * tables the jobs already keep; the only switch the Centro may flip is the activation reminders one
 * (Settings.invitationReminders), the same box as Configuración › Notificaciones. The others are shown read-only
 * and keep being changed in Ticket, where their own checks live.
 */
export type ControlJob = {
  id: string;
  name: string;
  description: string;
  schedule: string;
  /** null when the job has no switch of its own (it always runs). */
  enabled: boolean | null;
  /** Whether the Centro may change `enabled`. */
  switchable: boolean;
  lastStartedAt: string | null;
  lastSucceededAt: string | null;
  lastFailedAt: string | null;
  lastErrorCode: string | null;
  /** A short fact about recent activity, e.g. «3 recordatorios en 7 días». */
  activity: string | null;
  /** Only for reminders: how many would go out on the next run in sending hours (nothing is sent to compute it). */
  dueNow?: number;
  withinSendingHours?: boolean;
};

export const SWITCHABLE_JOBS = ['invitation_reminders'] as const;
export type SwitchableJob = (typeof SWITCHABLE_JOBS)[number];

type Health = {
  lastStartedAt: string | null;
  lastSucceededAt: string | null;
  lastFailedAt: string | null;
  lastErrorCode: string | null;
};
const NO_HEALTH: Health = { lastStartedAt: null, lastSucceededAt: null, lastFailedAt: null, lastErrorCode: null };
const HEALTH_COLUMNS = '"lastStartedAt","lastSucceededAt","lastFailedAt","lastErrorCode"';

type HealthTable = 'notificationJobHealth' | 'serviceContextJobHealth' | 'automationJobHealth';

async function health(database: Database, table: HealthTable, ownerId: string): Promise<Health> {
  return (
    (await database
      .prepare(`SELECT ${HEALTH_COLUMNS} FROM "${table}" WHERE "ownerId"=$1`)
      .bind(ownerId)
      .first<Health>()) ?? NO_HEALTH
  );
}

async function readSettings(database: Database, ownerId: string): Promise<Settings> {
  const row = await database
    .prepare('SELECT data FROM settings WHERE "ownerId"=$1')
    .bind(ownerId)
    .first<{ data: string }>();
  return { ...structuredClone(DEFAULT_SETTINGS), ...(row ? JSON.parse(row.data) : {}) };
}

async function mailCount(database: Database, ownerId: string, event: string, since: string) {
  const row = await database
    .prepare(
      // One bounce alerts every administrator, so distinct event keys count events, not emails.
      `SELECT COUNT(DISTINCT split_part("eventKey", ':', 2))::integer AS n, MAX("createdAt") AS last FROM "mailOutbox" WHERE "ownerId"=$1 AND event=$2 AND status<>'cancelled' AND "createdAt">=$3`,
    )
    .bind(ownerId, event, since)
    .first<{ n: number; last: string | null }>();
  return { n: row?.n ?? 0, last: row?.last ?? null };
}

/** How many invited people the next reminder run would write to, with the same rules and cap as the run itself. */
async function remindersDue(database: Database, ownerId: string, now: Date): Promise<number> {
  const candidates = (
    await database
      .prepare(
        `SELECT m.id, m.email, m.status, m."userId", COALESCE(m."isTest", false) AS "isTest",
          i."expiresAt", i."createdAt" AS "invitedAt", i."acceptedAt"
        FROM members m JOIN invitations i ON i."memberId"=m.id AND i."ownerId"=m."ownerId"
        WHERE m."ownerId"=$1 AND m.status='invited' AND m."userId" IS NULL AND i."acceptedAt" IS NULL AND i."expiresAt"<=$2
        ORDER BY i."expiresAt" LIMIT 200`,
      )
      .bind(ownerId, now.toISOString())
      .all<{
        id: string;
        email: string;
        status: string;
        userId: string | null;
        isTest: boolean;
        expiresAt: string;
        invitedAt: string;
        acceptedAt: string | null;
      }>()
  ).results;
  const mails = await invitationMails(
    database,
    ownerId,
    candidates.map(c => c.id),
  );
  const due = candidates.filter(
    c =>
      invitationReminderDecision(
        {
          status: c.status,
          userId: c.userId,
          isTest: c.isTest,
          email: c.email,
          invitation: { expiresAt: c.expiresAt, createdAt: c.invitedAt, acceptedAt: c.acceptedAt },
          mails: mails.get(c.id) || [],
        },
        now,
      ).send,
  ).length;
  return Math.min(due, MAX_REMINDERS_PER_TICK);
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export async function listControlJobs(
  database: Database,
  access: AccessContext,
  now: Date = new Date(),
): Promise<ControlJob[]> {
  const ownerId = access.ownerId;
  const week = new Date(now.getTime() - 7 * 24 * 3600 * 1000).toISOString();
  const [settings, notification, serviceContext, automation, reminders, bounces, due, extras] = await Promise.all([
    readSettings(database, ownerId),
    health(database, 'notificationJobHealth', ownerId),
    health(database, 'serviceContextJobHealth', ownerId),
    health(database, 'automationJobHealth', ownerId),
    mailCount(database, ownerId, 'invitation_reminder', week),
    mailCount(database, ownerId, 'invitation_bounced', week),
    remindersDue(database, ownerId, now),
    database
      .prepare(
        `SELECT
          (SELECT "remindersEnabled" FROM "notificationSettings" WHERE "ownerId"=$1) AS "ticketReminders",
          (SELECT enabled FROM "automationSettings" WHERE "ownerId"=$1) AS automations,
          (SELECT enabled FROM "automaticBackupSettings" WHERE "ownerId"=$1) AS backups,
          (SELECT "localTime" FROM "automaticBackupSettings" WHERE "ownerId"=$1) AS "backupTime",
          (SELECT "lastErrorCode" FROM "automaticBackupSettings" WHERE "ownerId"=$1) AS "backupError",
          (SELECT row_to_json(r) FROM (SELECT status, "createdAt", "verifiedAt", "errorCode" FROM "automaticBackupRuns"
             WHERE "ownerId"=$1 AND environment=$2 ORDER BY "createdAt" DESC LIMIT 1) r) AS "lastBackup",
          (SELECT MAX(COALESCE("verifiedAt","createdAt")) FROM "automaticBackupRuns" WHERE "ownerId"=$1 AND environment=$2
             AND status='complete' AND "verifiedAt" IS NOT NULL AND "deletedAt" IS NULL) AS "lastGoodBackup",
          (SELECT MAX("createdAt") FROM "automaticBackupRuns" WHERE "ownerId"=$1 AND environment=$2 AND status='failed') AS "lastFailedBackup",
          (SELECT COUNT(*)::integer FROM "mailOutbox" WHERE "ownerId"=$1 AND status='queued') AS "mailQueued"`,
      )
      .bind(ownerId, notificationEnvironment())
      .first<{
        lastGoodBackup: string | null;
        lastFailedBackup: string | null;
        ticketReminders: boolean | null;
        automations: boolean | null;
        backups: boolean | null;
        backupTime: string | null;
        backupError: string | null;
        lastBackup: { status: string; createdAt: string; verifiedAt: string | null; errorCode: string | null } | null;
        mailQueued: number;
      }>(),
  ]);
  const backup = extras?.lastBackup ?? null;
  return [
    {
      id: 'invitation_reminders',
      name: 'Recordatorios de activación',
      description:
        'Reenvía la invitación a quien no activó su cuenta: hasta 3 veces (días 3, 7 y 14), de lunes a viernes entre 9 y 19 h, 10 por vuelta.',
      schedule: 'Cada 30 min, L–V 9–19 h',
      enabled: settings.invitationReminders === true,
      switchable: true,
      ...notification,
      activity: plural(reminders.n, 'recordatorio en 7 días', 'recordatorios en 7 días'),
      dueNow: due,
      withinSendingHours: withinSendingHours(now),
    },
    {
      id: 'invitation_bounce_notice',
      name: 'Aviso cuando rebota una invitación',
      description: 'Si una invitación rebota, avisa al administrador para que corrija el correo.',
      schedule: 'Al recibir el rebote',
      enabled: null,
      switchable: false,
      lastStartedAt: null,
      lastSucceededAt: bounces.last,
      lastFailedAt: null,
      lastErrorCode: null,
      activity: plural(bounces.n, 'aviso en 7 días', 'avisos en 7 días'),
    },
    {
      id: 'ticket_notifications',
      name: 'Avisos de tickets (correo y celular)',
      description:
        'Envía los correos y avisos al celular de tickets nuevos, respuestas y cambios de estado. Comparte la vuelta de 30 minutos con los recordatorios: su estado es el de esa vuelta.',
      schedule: 'Cada 30 min y al momento',
      enabled: null,
      switchable: false,
      ...notification,
      activity: plural(extras?.mailQueued ?? 0, 'correo en cola', 'correos en cola'),
    },
    {
      id: 'ticket_reminders',
      name: 'Recordatorios de tickets',
      description: 'Recuerda al equipo los tickets que esperan respuesta. Se cambia en Ticket › Configuración.',
      schedule: 'Cada 30 min',
      enabled: extras?.ticketReminders ?? false,
      switchable: false,
      ...notification,
      activity: null,
    },
    {
      id: 'service_context',
      name: 'Avisos de contratos y servicios',
      description: 'Vencimientos de contratos, garantías y mantenciones de los equipos de cada empresa.',
      schedule: 'Cada 30 min',
      enabled: null,
      switchable: false,
      ...serviceContext,
      activity: null,
    },
    {
      id: 'automations',
      name: 'Reglas automáticas',
      description: 'Las reglas de asignación y tareas que se ejecutan solas. Se cambian en Ticket › Automatizaciones.',
      schedule: 'Cada 30 min',
      enabled: extras?.automations ?? false,
      switchable: false,
      ...automation,
      activity: null,
    },
    {
      id: 'backups',
      name: 'Respaldo automático',
      description: `Copia cifrada diaria de la base y los archivos${extras?.backupTime ? `, a las ${extras.backupTime}` : ''}. Se cambia en Ticket › Seguridad.`,
      schedule: 'Diario',
      enabled: extras?.backups ?? false,
      switchable: false,
      lastStartedAt: backup?.createdAt ?? null,
      lastSucceededAt: extras?.lastGoodBackup ?? null,
      lastFailedAt: extras?.lastFailedBackup ?? null,
      lastErrorCode: backup?.errorCode ?? extras?.backupError ?? null,
      activity: backup ? `Último: ${backup.status}` : 'Sin respaldos registrados',
    },
  ];
}

/** Flips one switchable job under the work lock and leaves it in the audit trail. Returns the new value. */
export async function setControlJob(
  database: Database,
  access: AccessContext,
  id: SwitchableJob,
  enabled: boolean,
): Promise<boolean> {
  return database.transaction(async tx => {
    await acquireTicketWorkLock(tx, access.ownerId);
    const fresh = await lockControlAccess(tx, access);
    const previous = await getSettingsInTransaction(tx, fresh.ownerId);
    if (id === 'invitation_reminders' && (previous.invitationReminders === true) !== enabled) {
      const next = { ...previous, invitationReminders: enabled };
      await tx.query(
        'INSERT INTO settings ("ownerId",data) VALUES ($1,$2) ON CONFLICT ("ownerId") DO UPDATE SET data=EXCLUDED.data',
        [fresh.ownerId, JSON.stringify(next)],
      );
      await recordControlAudit(tx, fresh, 'setting_changed', `${id}:${enabled ? 'on' : 'off'}`);
    }
    return enabled;
  });
}
