// A disposable local Daybook Ticket for trying the mobile app: empty local database, real migrations, the owner
// activated through the real invitation flow, and `next start` left running. Fictitious data only; nothing real is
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

// The owner activates the account exactly as a person would, with the invitation's own token.
const token = new URL(invitationUrl).searchParams.get('invite') ?? '';
const password = `Movil-dev-${randomBytes(12).toString('hex')}`;
const headers = { 'content-type': 'application/json', origin: site };
const signUp = await fetch(`${site}/api/auth/sign-up/email`, {
  method: 'POST',
  headers: { ...headers, 'x-daybook-invite': token },
  body: JSON.stringify({ email: OWNER.email, name: OWNER.name, password }),
});
if (!signUp.ok) throw new Error(`No se pudo activar la cuenta de prueba (${signUp.status}).`);
const cookie = signUp.headers
  .getSetCookie()
  .map(value => value.split(';')[0])
  .join('; ');
const accepted = await fetch(`${site}/api/workspaces/invitations/accept`, {
  method: 'POST',
  headers: { ...headers, cookie },
  body: JSON.stringify({ token }),
});
if (!accepted.ok) throw new Error(`No se pudo aceptar la invitación de prueba (${accepted.status}).`);

writeFileSync(`${root}mobile/.dev-backend.json`, JSON.stringify({ site, email: OWNER.email, password }, null, 2), {
  mode: 0o600,
});
console.log(`\nDaybook local listo en ${site}. Acceso ficticio en mobile/.dev-backend.json. Ctrl+C para detenerlo.`);
