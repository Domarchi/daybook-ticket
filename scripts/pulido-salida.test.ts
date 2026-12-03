// Arreglos de la auditoría antes de la salida a producción (2026-12-02): aviso al recibir un ticket, fechas en
// hora de Chile y 24 horas, CSV para Excel en español, estados con un solo nombre (y el del cliente en el portal),
// el portal sin piezas internas, el correo apagado dicho en claro y el modo oscuro con los tokens del sistema.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { alertScope } from '../lib/alerts';
import { buildMailPayload } from '../lib/mail-templates';
import { PUSH_EVENTS } from '../lib/push-validation';
import { SUPPORT_EVENT_LABELS } from '../lib/notification-event-labels';
import { formatDate, formatDateTime, formatTime, spreadsheetDateTime } from '../lib/date-format';
import { spreadsheetCsv, spreadsheetCsvCell } from '../lib/spreadsheet-csv';
import {
  CLIENT_STATUS_FILTERS,
  assigneesAlongHistory,
  clientStatusLabel,
  historyStatusLabel,
  statusLabel,
} from '../lib/ticket-status';
import type { AccessContext } from '../lib/access';

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const access = (role: AccessContext['role']): AccessContext => ({
  organizationId: 'org',
  ownerId: 'owner',
  userId: 'user',
  role,
  member: {
    id: 'member',
    name: 'Ficticia',
    email: 'ficticia@example.test',
    role,
    status: 'active',
    hasAccount: true,
    customerCompanyId: null,
    companyAccess: 'own',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  } as AccessContext['member'],
});

test('recibir un ticket avisa a quien lo recibe, no a quien se lo asigna a sí mismo', async () => {
  const mutations = await read('lib/ticket-mutations.ts');
  const start = mutations.indexOf('export async function patchTicketInTransaction(');
  const body = mutations.slice(start, mutations.indexOf('\nexport ', start + 10));
  assert.match(body, /const assignedTo = changes\.assigneeMemberId as string \| null \| undefined;/);
  assert.match(body, /if \(assignedTo && assignedTo !== fresh\.member\.id\)/);
  assert.match(body, /event: 'ticket_assigned',\s*eventKey: `ticket:\$\{id\}:version:\$\{rows\[0\]\.version\}`/);
  assert.match(body, /recipientMemberId: assignedTo,/);
  assert.match(body, /await db\(\)\.execute\(stmt, tx\);/, 'en la misma transacción que el cambio');
  // The claim route and the PATCH route both go through patchTicket.
  assert.match(await read('app/api/tickets/[id]/claim/route.ts'), /patchTicket\(access, .*, data, true\)/);
  assert.match(await read('app/api/tickets/[id]/route.ts'), /patchTicket\(access, id,/);
});

test('el aviso de asignación entra a la campana del equipo, al push y al correo, nunca al portal', () => {
  assert.match(alertScope(access('agent')).sql, /'ticket_assigned'\)/);
  assert.match(alertScope(access('client')).sql, /NOT IN \([^)]*'ticket_assigned'\)/);
  assert.ok((PUSH_EVENTS as readonly string[]).includes('ticket_assigned'));
  assert.equal(SUPPORT_EVENT_LABELS.ticket_assigned, 'Ticket asignado');
  const payload = buildMailPayload({
    id: '00000000-0000-4000-8000-000000000001',
    environment: 'qa',
    event: 'ticket_assigned',
    ticketId: 42,
    from: 'QA <mail@example.test>',
    to: 'agente@example.test',
    url: 'https://daybook-qa.example.test/?ticket=42',
  });
  assert.match(payload.html!, /Te asignaron un ticket/);
  assert.match(payload.text, /Ticket #42 quedó a tu cargo/);
});

test('la campana nombra y dibuja el aviso de asignación', async () => {
  const alerts = await read('app/ticket-alerts.tsx');
  assert.match(
    alerts,
    /item\.event === 'ticket_assigned'\s*\? SUPPORT_EVENT_LABELS\[item\.event\]|'ticket_assigned'\s*\n?\s*\? SUPPORT_EVENT_LABELS/,
  );
  assert.match(alerts, /item\.event === 'ticket_assigned' \? \(\s*<UserCheck size=\{size\} \/>/);
  assert.match(await read('lib/push.ts'), /Te asignaron el ticket #\$\{event\.ticketId\}\./);
});

test('las fechas van en hora de Chile y en 24 horas, también a medianoche y con horario de verano', () => {
  // 17:05 UTC is 14:05 in Santiago in December (UTC-3); 04:05 UTC is 01:05.
  assert.equal(formatDateTime('2026-12-02T17:05:33Z'), '2 dic 2026, 14:05');
  assert.equal(formatDateTime('2026-12-02T17:05:33Z', 'compact'), '2 dic, 14:05');
  assert.equal(formatDateTime('2026-12-02T17:05:33Z', 'numeric'), '02-12-2026, 14:05');
  assert.equal(formatDateTime('2026-12-02T17:05:33Z', 'long'), '2 de diciembre de 2026 a las 14:05');
  assert.equal(formatTime('2026-12-03T03:05:00Z'), '00:05');
  // July is UTC-4.
  assert.equal(formatTime('2026-07-01T16:30:00Z'), '12:30');
  assert.equal(formatDate('2026-12-03T02:00:00Z'), '2 dic 2026', 'el día es el de Chile, no el de UTC');
  assert.equal(formatDateTime(null), '');
  assert.equal(formatDateTime('no es una fecha'), '');
  assert.doesNotMatch(formatDateTime('2026-12-02T23:59:00Z'), /a\.\s?m\.|p\.\s?m\./);
});

test('ninguna pantalla vuelve a escribir horas con el reloj de 12 horas del navegador', async () => {
  for (const path of [
    'app/security-center.tsx',
    'app/company-reports.tsx',
    'app/workspace-administration.tsx',
    'app/public-ticket-progress.tsx',
    'app/team-tools.tsx',
    'app/client-portal.tsx',
    'app/ticket-alerts.tsx',
    'app/desk-parts/shared.tsx',
    'app/access-panel.tsx',
    'app/mail-delivery-list.tsx',
    'app/fulfillment-panel.tsx',
    'app/client-requirements.tsx',
  ]) {
    const source = await read(path);
    assert.doesNotMatch(source, /\)\.toLocaleString\('es-CL'|toLocaleDateString|timeStyle:/, path);
    assert.doesNotMatch(source, /new Intl\.DateTimeFormat\('es'/, path);
    assert.match(source, /from '@\/lib\/date-format'/, path);
  }
});

test('el CSV abre limpio en Excel en español de Chile', () => {
  const csv = spreadsheetCsv([
    ['ID', 'Asunto', 'Departamento', 'Creación'],
    [7, 'Dice "hola"; y sigue', 'Soporte', spreadsheetDateTime('2026-12-02T17:05:33Z')],
    [8, '=HYPERLINK("x")', null, spreadsheetDateTime('2026-12-03T03:05:00Z')],
  ]);
  assert.ok(csv.startsWith('﻿'), 'con BOM para que Excel lea UTF-8');
  const [head, first, second] = csv.slice(1).split('\r\n');
  assert.equal(head, '"ID";"Asunto";"Departamento";"Creación"');
  assert.equal(first, '"7";"Dice ""hola""; y sigue";"Soporte";"02-12-2026 14:05"');
  assert.equal(second, '"8";"\'=HYPERLINK(""x"")";"";"03-12-2026 00:05"');
  assert.equal(spreadsheetCsvCell('-1'), '"\'-1"');
  assert.equal(spreadsheetDateTime(undefined), '');
});

test('la exportación de tickets usa el CSV para Excel y llama Departamento al departamento', async () => {
  const desk = await read('app/desk.tsx');
  const start = desk.indexOf('const exportCsv = async () => {');
  const body = desk.slice(start, desk.indexOf('\n  };', start));
  assert.match(body, /'Prioridad',\s*'Departamento',\s*'Responsable',/);
  assert.doesNotMatch(body, /'Equipo'/);
  assert.match(body, /spreadsheetDateTime\(t\.createdAt\),\s*spreadsheetDateTime\(t\.dueAt\),/);
  assert.match(body, /new Blob\(\[spreadsheetCsv\(rows\)\]/);
});

test('el cliente ve Recibido y En revisión; el equipo sigue viendo Sin asignar y En proceso', async () => {
  assert.equal(clientStatusLabel({ status: 'open', assigneeMemberId: null }), 'Recibido');
  assert.equal(clientStatusLabel({ status: 'open', assigneeMemberId: 'agente' }), 'En revisión');
  assert.equal(clientStatusLabel({ status: 'resolved', assigneeMemberId: 'agente' }), 'Solucionado');
  assert.equal(clientStatusLabel({ status: 'closed' }), 'Cerrado');
  assert.equal(statusLabel({ status: 'open', assigneeMemberId: null }), 'Sin asignar');
  assert.deepEqual(
    CLIENT_STATUS_FILTERS.map(option => `${option.queue}:${option.label}`),
    ['unassigned:Recibido', 'inprogress:En revisión', 'resolved:Solucionado', 'closed:Cerrado'],
  );
  const portal = await read('app/client-portal.tsx');
  assert.doesNotMatch(portal, /STATUS_VIEW_LABELS|[^t]statusLabel\(/, 'el portal no usa las etiquetas del equipo');
  assert.match(portal, /CLIENT_STATUS_FILTERS\.map\(/);
});

test('el historial nombra cada estado como el resto del escritorio', async () => {
  const events = [
    { action: 'status', beforeValue: 'resolved', afterValue: 'open' },
    { action: 'assigneeMemberId', beforeValue: null, afterValue: 'ana' },
    { action: 'status', beforeValue: 'open', afterValue: 'resolved' },
  ];
  const assignees = assigneesAlongHistory(events, 'ana');
  assert.deepEqual(assignees, [null, 'ana', 'ana']);
  assert.equal(historyStatusLabel('open', assignees[0]), 'Sin asignar');
  assert.equal(historyStatusLabel('open', assignees[2]), 'En proceso');
  assert.equal(historyStatusLabel('resolved', null), 'Solucionado');
  const tools = await read('app/team-tools.tsx');
  assert.doesNotMatch(tools, /'Abierto'|'Ticket resuelto'/);
  assert.match(
    tools,
    /if \(value && STORED_STATUSES\.includes\(value\)\) return historyStatusLabel\(value, assignee\);/,
  );
  assert.match(tools, /resolved: 'Ticket solucionado',/);
  assert.doesNotMatch(await read('app/satisfaction.tsx'), /fue resuelto/);
});

test('el portal no muestra piezas internas', async () => {
  const [switcher, portal, inbound, alerts] = await Promise.all([
    read('app/workspace-navigation.tsx'),
    read('app/client-portal.tsx'),
    read('app/email-inbound.tsx'),
    read('app/ticket-alerts.tsx'),
  ]);
  assert.match(switcher, /if \(!error && items\.length < 2\) return null;/, 'un solo espacio: nada que cambiar');
  assert.match(portal, /const helpAvailable = Boolean\(data\.evolution\?\.features\.knowledge\);/);
  assert.match(portal, /\{helpAvailable && \(\s*<button className=\{shown === 'help'/);
  assert.match(portal, /\{helpAvailable && \(\s*<button className="client-resource-link"/);
  assert.match(inbound, /if \(!administrator && !state\?\.configured\) return null;/);
  assert.match(
    inbound,
    /\{administrator && \(\s*<button type="button" className="icon-button" aria-label="Actualizar correo entrante"/,
  );
  // The push note lives in the alerts panel, not as a banner on every screen.
  const feedback = alerts.slice(alerts.indexOf('ticket-push-feedback'), alerts.indexOf('{alerts.push.error &&'));
  assert.doesNotMatch(feedback, /unconfigured/);
  assert.match(
    alerts,
    /alerts\.push\.status === 'unconfigured' &&\s*' Los avisos con la página cerrada aún no están disponibles/,
  );
});

test('con el correo apagado los paneles lo dicen en claro, sin jerga ni pendientes como problema', async () => {
  const [mail, inbound, delivery] = await Promise.all([
    read('app/access-panel.tsx'),
    read('app/email-inbound.tsx'),
    read('app/mail-delivery-list.tsx'),
  ]);
  const panel = mail.slice(mail.indexOf('export function MailPanel('));
  assert.match(panel, /\{on \? 'Configurado' : 'Correo apagado'\}/);
  assert.match(panel, /Daybook no envía correos en este espacio\./);
  assert.doesNotMatch(panel, /Pendiente de configuración/);
  assert.ok(panel.indexOf('<span>Pendientes</span>') < panel.indexOf(') : ('), 'los pendientes solo con correo');
  assert.doesNotMatch(inbound, /webhook|dominio de recepción/i);
  assert.match(inbound, /La recepción por correo está apagada/);
  assert.match(delivery, /awaiting_configuration: 'Sin enviar: correo apagado'/);
});

test('«Olvidé mi contraseña» avisa antes si el correo está apagado', async () => {
  const [form, page, mail] = await Promise.all([
    read('app/login/login-form.tsx'),
    read('app/login/page.tsx'),
    read('lib/mail.ts'),
  ]);
  assert.match(page, /recoveryByMail=\{recoveryMailConfigured\(\)\}/);
  assert.match(mail, /export function recoveryMailConfigured\(\): boolean \{\s*return configuration\(\)\.configured;/);
  assert.match(
    form,
    /: recoveryByMail\s*\? 'Te enviaremos un enlace para volver a entrar\.'\s*: 'La recuperación por correo no está disponible\./,
  );
  assert.match(form, /\{!forgotWithoutMail && \(\s*<form onSubmit=\{submit\}>/);
  // The server keeps answering 503 for a request that arrives anyway.
  assert.match(
    await read('app/api/auth/[...all]/route.ts'),
    /request-password-reset' && !\(await getMailStatus\(''\)\)\.configured/,
  );
});

test('el modo oscuro usa los tokens del sistema en cifras, pestañas, reparto, recordatorios y métricas', async () => {
  const [globals, theme, ops, reminders, metrics] = await Promise.all([
    read('app/globals.css'),
    read('app/evolution-theme.css'),
    read('app/operations-settings.css'),
    read('app/notification-settings.css'),
    read('app/agent-metrics.css'),
  ]);
  assert.doesNotMatch(globals, /\.stat-icon\.(blue|amber|green|purple)\{background:#/);
  assert.match(globals, /\.stat-icon\.blue\{background:var\(--db-info-soft\);color:var\(--db-info\)\}/);
  assert.doesNotMatch(globals, /\.queue-tabs[^{]*span\{[^}]*background:#/);
  assert.doesNotMatch(theme, /\.stat-icon/);
  assert.match(ops, /\.ops-scope\{[^}]*background:var\(--db-surface-subtle\);/);
  assert.doesNotMatch(reminders, /#fdfbf6|#fff7e5|#fff0ee/);
  assert.match(metrics, /\.agent-metrics-coverage-warning\{color:var\(--db-warning\)\}/);
});

test('la tarjeta del requerimiento cabe en la columna del ticket', async () => {
  const css = await read('app/fulfillment-panel.css');
  assert.match(css, /\.fulfillment-panel \{ min-width: 0; \}/);
  assert.match(
    css,
    /\.fulfillment-inline button \{ min-height: var\(--touch-target\); flex: 1 1 100%; white-space: normal;/,
  );
});

test('la página guarda bajo el botón de Bita su distancia al borde, su alto y 24 px de aire', async () => {
  const css = await read('app/bita.css');
  assert.match(css, /--bita-launcher-height: 48px;\s*--bita-launcher-bottom: var\(--space-5\);/);
  assert.match(css, /bottom: var\(--bita-launcher-bottom\);/);
  assert.match(
    css,
    /body:has\(\.bita-launcher, \.bita-panel\) \.content \{\s*padding-bottom: calc\(var\(--bita-launcher-bottom\) \+ var\(--bita-launcher-height\) \+ 24px\);/,
  );
  assert.match(css, /--bita-launcher-bottom: calc\(var\(--space-4\) \+ env\(safe-area-inset-bottom\)\);/);
});
