// A disposable local Daybook Ticket for trying the mobile app: empty local database, real migrations, the owner
// and a client activated through the real invitation flow, a few fictitious requests, and `next start` left running. Fictitious data only; nothing real is
// reachable (no mail, push or provider is configured). Build first (`npm run build`), then:
//
//   DAYBOOK_E2E_DATABASE_URL=postgresql://daybook_e2e:...@127.0.0.1:55434/daybook_e2e_mobile?sslmode=disable \
//     node scripts/mobile-dev-backend.mjs
//
// The sign-in it prints is written to mobile/.dev-backend.json (ignored by Git) and dies with the database.
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = fileURLToPath(new URL('..', import.meta.url));
const port = Number(process.env.DAYBOOK_MOBILE_DEV_PORT || 5181);
const site = `http://127.0.0.1:${port}`;
const databaseUrl = process.env.DAYBOOK_E2E_DATABASE_URL || '';
const OWNER = { email: 'owner@example.test', name: 'Propietaria de Prueba' };

// Same guard as the browser tests: this script wipes the database it is given.
const target = new URL(databaseUrl || 'postgresql://invalid');
if (!['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) || !/^daybook_e2e/.test(target.pathname.slice(1)))
  throw new Error('Solo corre contra una base local desechable cuyo nombre empieza por daybook_e2e.');

const pool = new pg.Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 10_000 });
try {
  await pool.query('DROP SCHEMA IF EXISTS drizzle CASCADE');
  await pool.query('DROP SCHEMA public CASCADE');
  await pool.query('CREATE SCHEMA public');
} finally {
  await pool.end();
}

const env = { ...process.env, DATABASE_URL: databaseUrl, DIRECT_DATABASE_URL: databaseUrl };
execFileSync(process.execPath, ['scripts/migrate.mjs'], { cwd: root, env, stdio: 'inherit' });
const invitationFile = `${root}mobile/.dev-invitation.json`;
execFileSync(process.execPath, ['scripts/provision-owner.mjs', '--output', invitationFile], {
  cwd: root,
  env: { ...env, DAYBOOK_SITE_URL: site, DAYBOOK_OWNER_EMAIL: OWNER.email, DAYBOOK_OWNER_NAME: OWNER.name },
  stdio: 'inherit',
});
const { invitationUrl } = JSON.parse(readFileSync(invitationFile, 'utf8'));
rmSync(invitationFile);

const server = spawn('npx', ['next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...env,
    NODE_ENV: 'production',
    NEXT_TELEMETRY_DISABLED: '1',
    BETTER_AUTH_SECRET: 'daybook-mobile-dev-disposable-secret-not-for-production',
    DAYBOOK_SITE_URL: site,
    DAYBOOK_OWNER_EMAIL: OWNER.email,
  },
});
const stop = () => server.kill('SIGTERM');
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

for (let attempt = 0; ; attempt++) {
  try {
    if ((await fetch(`${site}/api/health`)).ok) break;
  } catch {
    // Not listening yet.
  }
  if (attempt > 120) throw new Error('El servidor local no respondió.');
  await new Promise(resolve => setTimeout(resolve, 500));
}

// Everyone activates their account exactly as a person would, with the invitation's own token.
const headers = { 'content-type': 'application/json', origin: site };
const newPassword = () => `Movil-dev-${randomBytes(12).toString('hex')}`;

async function activate(invitation, person) {
  const token = new URL(invitation).searchParams.get('invite') ?? '';
  const password = newPassword();
  const signUp = await fetch(`${site}/api/auth/sign-up/email`, {
    method: 'POST',
    headers: { ...headers, 'x-daybook-invite': token },
    body: JSON.stringify({ email: person.email, name: person.name, password }),
  });
  if (!signUp.ok) throw new Error(`No se pudo activar la cuenta de ${person.email} (${signUp.status}).`);
  const cookie = signUp.headers
    .getSetCookie()
    .map(value => value.split(';')[0])
    .join('; ');
  const call = async (path, method = 'GET', body) => {
    const response = await fetch(site + path, {
      method,
      headers: { ...headers, cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(`${method} ${path} → ${response.status}: ${data?.error ?? ''}`);
    return data;
  };
  await call('/api/workspaces/invitations/accept', 'POST', { token });
  return { email: person.email, password, call };
}

const owner = await activate(invitationUrl, OWNER);

// A fictitious client with her notebook, three requests and one answer from support.
const ROSA = { email: 'rosa@example.test', name: 'Rosa Fuentes' };
const { company } = await owner.call('/api/companies', 'POST', { name: 'Constructora Andes' });
// Inviting someone is a sensitive action: the server asks for the password again, as it does on the web.
await owner.call('/api/security', 'POST', { action: 'reauthenticate', password: owner.password });
const invited = await owner.call('/api/members', 'POST', {
  ...ROSA,
  role: 'client',
  customerCompanyId: company.id,
  phone: '+56 9 1234 5678',
  equipment: { assetTag: 'NB-0231', kind: 'computer', serial: 'PF3X9K21', model: 'Lenovo ThinkPad T14' },
});
const rosa = await activate(invited.invitationUrl, ROSA);
// A second person on the support team, so a ticket can be handed to someone else.
const CARLA = { email: 'carla.soto@example.test', name: 'Carla Soto' };
const colleague = await owner.call('/api/members', 'POST', { ...CARLA, role: 'agent' });
await activate(colleague.invitationUrl, CARLA);
const workspace = await rosa.call('/api/workspace');
const department = workspace.settings.departments[0];
const [notebook] = (await rosa.call('/api/equipment/mine')).equipment;
const request = (subject, body, extra = {}) =>
  rosa.call('/api/tickets', 'POST', {
    operationId: crypto.randomUUID(),
    subject,
    body,
    department,
    bodyFormat: 'markdown',
    ...extra,
  });
const first = await request(
  'El notebook no enciende después de la actualización',
  'Desde la actualización de anoche queda con la pantalla negra. Ya probé con el cargador de un compañero.',
  { assetId: notebook.id },
);
await request('No puedo entrar a la carpeta de Obra Norte', 'Me pide permisos al abrir la carpeta compartida.');
await request('Monitor adicional', 'Necesito un segundo monitor para revisar planos.', { requirement: 'equipment' });
await owner.call(`/api/tickets/${first.ticket.id}/claim`, 'POST', { expectedVersion: first.ticket.version });
await owner.call(`/api/tickets/${first.ticket.id}/messages`, 'POST', {
  operationId: crypto.randomUUID(),
  kind: 'reply',
  body: 'Hola Rosa. Mantén presionado el botón de encendido **15 segundos** y vuelve a encender.\n\n- Si enciende, avísame.\n- Si sigue igual, paso a verlo hoy.',
  bodyFormat: 'markdown',
});

writeFileSync(
  `${root}mobile/.dev-backend.json`,
  JSON.stringify(
    {
      site,
      staff: { email: owner.email, password: owner.password },
      client: { email: rosa.email, password: rosa.password },
    },
    null,
    2,
  ),
  { mode: 0o600 },
);
console.log(`\nDaybook local listo en ${site}. Acceso ficticio en mobile/.dev-backend.json. Ctrl+C para detenerlo.`);
