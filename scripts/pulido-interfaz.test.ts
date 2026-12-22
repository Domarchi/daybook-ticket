// Pulido de interfaz y textos (auditoría de diciembre 2026, sección «Polish»): plurales, fecha del separador,
// avisos que no tapan lo que anuncian, atajos de teclado según el equipo, accesibilidad y vistas en pausa con salida.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { countOf, pluralWord } from '../lib/plural';
import { chatDateLabel } from '../lib/ticket-chat';

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('los plurales concuerdan con la cifra', async () => {
  assert.equal(countOf(1, 'persona', 'personas'), '1 persona');
  assert.equal(countOf(0, 'persona', 'personas'), '0 personas');
  assert.equal(countOf(3, 'ticket', 'tickets'), '3 tickets');
  assert.equal(pluralWord(1, 'invitación pendiente', 'invitaciones pendientes'), 'invitación pendiente');
  const access = await read('app/access-panel.tsx');
  assert.doesNotMatch(access, /<span>personas en el equipo<\/span>/);
  assert.match(access, /pluralWord\(teamCount, 'persona en el equipo', 'personas en el equipo'\)/);
  const backups = await read('app/automatic-backup-panel.tsx');
  assert.doesNotMatch(backups, /No se pudo consultar los respaldos/);
  assert.match(backups, /No se pudieron consultar los respaldos\./);
  // «En espera» is retired; the availability row no longer names it.
  assert.doesNotMatch(await read('app/operations-settings.tsx'), /abiertos o en espera/);
});

test('el separador de fecha va con mayúscula inicial y el resto en minúsculas', async () => {
  const label = chatDateLabel('2026-12-02T15:00:00.000Z');
  assert.equal(label, 'Miércoles, 2 de diciembre de 2026');
  assert.equal(chatDateLabel('no es una fecha'), 'Fecha no disponible');
  assert.doesNotMatch(await read('app/ticket-chat.css'), /\.ticket-chat-date span \{[^}]*text-transform: capitalize/);
});

test('el aviso emergente no tapa la lista abierta ni el ticket que se está mirando', async () => {
  const alerts = await read('app/ticket-alerts.tsx');
  assert.match(alerts, /const toastCovered = Boolean\(latest && \(open \|\| latest\.ticketId === currentTicketId\)\);/);
  assert.match(alerts, /\{latest && !toastCovered && \(/);
  assert.match(
    await read('app/desk.tsx'),
    /<TicketAlerts alerts=\{alerts\} onOpen=\{openAlert\} currentTicketId=\{ticketId\} \/>/,
  );
  assert.match(
    await read('app/client-portal.tsx'),
    /currentTicketId=\{shown === 'tickets' && !creating \? selectedId : null\}/,
  );
});

test('los atajos dicen ⌘ en Apple, Ctrl en el resto y desaparecen en un teléfono táctil', async () => {
  const hints = await read('hooks/use-keyboard-hints.ts');
  assert.match(hints, /'\(hover: none\) and \(pointer: coarse\)'/);
  assert.match(hints, /mod: apple \? '⌘' : 'Ctrl'/);
  const editor = await read('app/message-content.tsx');
  assert.doesNotMatch(editor, /Ctrl\/⌘/);
  assert.match(editor, /`Enter para una nueva línea · \$\{hints\.mod\} \+ Enter para enviar\.`/);
  assert.match(await read('app/desk-parts/shared.tsx'), /return hints\.show \? <kbd>\{hints\.mod\} K<\/kbd> : null;/);
});

test('accesibilidad: salto al contenido, tablas alcanzables y una sola región de conversación', async () => {
  for (const shell of ['app/desk.tsx', 'app/client-portal.tsx']) {
    const source = await read(shell);
    assert.match(source, /<SkipLink \/>/, shell);
    assert.match(source, /id=\{CONTENT_ID\} tabIndex=\{-1\}/, shell);
  }
  assert.match(await read('app/agent-metrics.tsx'), /agent-metrics-table-wrap" tabIndex=\{0\} role="region"/);
  assert.match(await read('app/satisfaction-report.tsx'), /satisfaction-table-wrap" tabIndex=\{0\} role="region"/);
  assert.doesNotMatch(await read('app/desk-parts/ticket-view.tsx'), /aria-label="Conversación del ticket"/);
  const ops = await read('app/operations-settings.tsx');
  assert.match(ops, /<h2>\{title\}<\/h2>/);
  // Dashboard 1: still an h2; in Configuración it carries the id the rail's «Mi disponibilidad» focuses.
  assert.match(ops, /<h2 id=\{headingId\} tabIndex=\{headingId \? -1 : undefined\}>\s*Tu disponibilidad\s*<\/h2>/);
});

test('una función en pausa abierta por enlace ofrece volver, y Ajustes dice a qué sección llegó', async () => {
  const sections = await read('app/desk-parts/section-view.tsx');
  assert.equal(sections.match(/<PausedFeature onBack=\{\(\) => go\('inbox'\)\}>/g)?.length, 2);
  assert.match(sections, /Volver a la bandeja/);
  assert.match(await read('app/desk-parts/settings-view.tsx'), /no está disponible en este espacio/);
});

test('el acceso no pregunta a cada empleado si es el propietario, y Seguridad habla claro', async () => {
  assert.doesNotMatch(await read('app/login/login-form.tsx'), /propietario del espacio/);
  const security = await read('app/security-center.tsx');
  for (const jargon of ['Activación gradual', 'Verificación sensible pendiente', 'Doble factor pendiente'])
    assert.doesNotMatch(security, new RegExp(jargon));
  assert.match(security, /<h3>Activar doble factor<\/h3>/);
});
