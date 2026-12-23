import assert from 'node:assert/strict';
import test from 'node:test';
import { controlRequestHeaders } from '../lib/control-signature';
import {
  CONTROL_INVITE_INTERNAL_ROLE,
  decideInvite,
  inviteBodySchema,
  inviteReply,
  isValidInviteEmail,
  normalizeInviteEmail,
  type ExistingPerson,
} from '../lib/control-invite-model';
import { CONTROL_FEATURES } from '../lib/control-handler';
import { RATE_RULES } from '../lib/rate-limit';

const REQUEST_ID = '2f0c6d6e-3f0a-4a53-9a39-8f6a7f3d1a11';
const valid = {
  requestId: REQUEST_ID,
  email: 'Ana.Rojas@Example.Test',
  name: 'Ana Rojas',
  companyId: 'empresa-1',
  role: 'requester',
};

test('invitar: el cuerpo válido se acepta y dryRun es opcional', () => {
  assert.equal(inviteBodySchema.parse(valid).dryRun, undefined);
  assert.equal(inviteBodySchema.parse({ ...valid, dryRun: true }).dryRun, true);
  assert.equal(inviteBodySchema.parse({ ...valid, name: '  Ana Rojas  ' }).name, 'Ana Rojas');
});

test('invitar: el rol sale de una lista blanca de uno solo (requester) y se traduce a client', () => {
  assert.equal(CONTROL_INVITE_INTERNAL_ROLE, 'client');
  for (const role of ['agent', 'admin', 'owner', 'client', 'Requester', ' requester', '', null, 7, undefined])
    assert.equal(inviteBodySchema.safeParse({ ...valid, role }).success, false, String(role));
});

test('invitar: requestId UUID, campos obligatorios, sin claves de más y dryRun booleano', () => {
  for (const requestId of ['no-uuid', '', 123, undefined])
    assert.equal(inviteBodySchema.safeParse({ ...valid, requestId }).success, false, String(requestId));
  for (const field of ['requestId', 'email', 'name', 'companyId', 'role']) {
    const body: Record<string, unknown> = { ...valid };
    delete body[field];
    assert.equal(inviteBodySchema.safeParse(body).success, false, field);
  }
  assert.equal(inviteBodySchema.safeParse({ ...valid, name: '   ' }).success, false);
  assert.equal(inviteBodySchema.safeParse({ ...valid, companyId: '' }).success, false);
  assert.equal(inviteBodySchema.safeParse({ ...valid, email: 'a'.repeat(260) }).success, false);
  assert.equal(inviteBodySchema.safeParse({ ...valid, ownerId: 'otro-workspace' }).success, false);
  assert.equal(inviteBodySchema.safeParse({ ...valid, customerCompanyId: 'x' }).success, false);
  assert.equal(inviteBodySchema.safeParse({ ...valid, dryRun: 'true' }).success, false);
  assert.equal(inviteBodySchema.safeParse(undefined).success, false);
});

test('invitar: los mensajes de error no repiten los datos enviados', () => {
  const result = inviteBodySchema.safeParse({
    ...valid,
    email: 'secreto@example.test',
    name: 'Nombre Privado',
    role: 'admin-secreto',
    requestId: 'uuid-malo',
  });
  assert.equal(result.success, false);
  const text = JSON.stringify(result.error?.issues);
  for (const leaked of ['secreto', 'Privado', 'admin-secreto', 'uuid-malo']) assert.ok(!text.includes(leaked), leaked);
});

test('invitar: el correo se normaliza (minúsculas, sin espacios al borde) y se valida aparte', () => {
  assert.equal(normalizeInviteEmail('  Ana.Rojas@Example.TEST \n'), 'ana.rojas@example.test');
  assert.equal(isValidInviteEmail('ana.rojas@example.test'), true);
  for (const bad of ['', 'sin-arroba', 'a b@example.test', 'ana@', '@example.test', 'ana@example', 'a@b@c.cl'])
    assert.equal(isValidInviteEmail(bad), false, bad);
});

const person = (over: Partial<ExistingPerson> = {}): ExistingPerson => ({
  id: 'm1',
  role: 'client',
  customerCompanyId: 'empresa-1',
  state: 'invited',
  expiresAt: '2026-12-25T10:00:00.000Z',
  ...over,
});
const base = { emailValid: true, companyFound: true, companyId: 'empresa-1', existing: null };

test('invitar: decisión por caso', () => {
  assert.deepEqual(decideInvite(base), { outcome: 'invite' });
  assert.deepEqual(decideInvite({ ...base, emailValid: false }), { outcome: 'email_invalid' });
  assert.deepEqual(decideInvite({ ...base, companyFound: false }), { outcome: 'company_not_found' });
  // El correo inválido se dice antes que la empresa; la empresa antes que cualquier cuenta existente.
  assert.equal(decideInvite({ ...base, emailValid: false, companyFound: false }).outcome, 'email_invalid');
  assert.equal(decideInvite({ ...base, companyFound: false, existing: person() }).outcome, 'company_not_found');
  assert.equal(decideInvite({ ...base, existing: person({ state: 'active' }) }).outcome, 'already_active');
  assert.equal(decideInvite({ ...base, existing: person({ state: 'invited' }) }).outcome, 'already_invited');
  assert.equal(decideInvite({ ...base, existing: person({ state: 'expired' }) }).outcome, 'already_invited');
  assert.equal(decideInvite({ ...base, existing: person({ state: 'bounced' }) }).outcome, 'bounced');
  // Una cuenta revocada no se reabre desde el Centro y no hay un resultado propio: ya_invitada con su estado.
  const revoked = decideInvite({ ...base, existing: person({ state: 'revoked' }) });
  assert.equal(revoked.outcome, 'already_invited');
});

test('invitar: quien ya existe en otra empresa no se mueve ni se identifica', () => {
  for (const state of ['active', 'invited', 'expired', 'bounced', 'revoked'] as const) {
    const decision = decideInvite({
      ...base,
      existing: person({ state, customerCompanyId: 'empresa-2' }),
    });
    assert.deepEqual(decision, { outcome: 'other_company' }, state);
  }
  // Un cliente sin empresa tampoco es de esta empresa.
  assert.equal(decideInvite({ ...base, existing: person({ customerCompanyId: null }) }).outcome, 'other_company');
  // El equipo (no tiene empresa) se resuelve por su estado, sin decir su rol.
  assert.equal(
    decideInvite({ ...base, existing: person({ role: 'agent', customerCompanyId: null, state: 'active' }) }).outcome,
    'already_active',
  );
});

test('invitar: la respuesta solo lleva lo permitido por el contrato', () => {
  assert.deepEqual(inviteReply({ outcome: 'would_invite' }, true), { ok: true, outcome: 'would_invite', dryRun: true });
  assert.deepEqual(inviteReply({ outcome: 'company_not_found' }, false), {
    ok: true,
    outcome: 'company_not_found',
    dryRun: false,
  });
  assert.deepEqual(
    inviteReply(
      { outcome: 'invited', accountId: 'm1', state: 'invited', expiresAt: '2026-12-25T10:00:00.000Z' },
      false,
    ),
    {
      ok: true,
      outcome: 'invited',
      accountId: 'm1',
      state: 'invited',
      expiresAt: '2026-12-25T10:00:00.000Z',
      dryRun: false,
    },
  );
  // other_company nunca lleva cuenta, estado ni vencimiento, aunque se los pasen.
  assert.deepEqual(
    inviteReply({ outcome: 'other_company', accountId: 'm9', state: 'active', expiresAt: 'x' } as never, false),
    { ok: true, outcome: 'other_company', dryRun: false },
  );
});

test('ping anuncia companies y accounts.invite; el límite de invitaciones es 30/min por clave', () => {
  assert.deepEqual(CONTROL_FEATURES, ['accounts', 'jobs', 'campaigns', 'companies', 'accounts.invite']);
  assert.equal(RATE_RULES.controlInvite.max, 30);
  assert.equal(RATE_RULES.controlInvite.windowMs, 60_000);
  assert.ok(RATE_RULES.controlInviteDryRun.max >= RATE_RULES.controlInvite.max);
});

// Las dos rutas nuevas, sin base de datos: la puerta (404 sin clave, 401 con firma mala) cierra antes de leer nada.
const KEY = 'clave-de-prueba-del-centro-de-control-0123456789';

async function withControlEnvironment<T>(env: Record<string, string | undefined>, work: () => Promise<T>) {
  const saved = { key: process.env.DAYBOOK_CONTROL_KEY, member: process.env.DAYBOOK_CONTROL_MEMBER_ID };
  const set = (name: string, value: string | undefined) =>
    value === undefined ? delete process.env[name] : (process.env[name] = value);
  set('DAYBOOK_CONTROL_KEY', env.key);
  set('DAYBOOK_CONTROL_MEMBER_ID', env.member);
  try {
    return await work();
  } finally {
    set('DAYBOOK_CONTROL_KEY', saved.key);
    set('DAYBOOK_CONTROL_MEMBER_ID', saved.member);
  }
}

const routes = {
  invite: {
    path: '/api/control/accounts/invite',
    method: 'POST',
    load: () => import('../app/api/control/accounts/invite/route'),
  },
  companies: {
    path: '/api/control/companies',
    method: 'GET',
    load: () => import('../app/api/control/companies/route'),
  },
} as const;

for (const [name, route] of Object.entries(routes)) {
  const body = route.method === 'POST' ? JSON.stringify({ ...valid, dryRun: true }) : '';
  const call = async (headers: Record<string, string>) => {
    const loaded = await route.load();
    const handler =
      route.method === 'POST'
        ? (loaded as { POST: (r: Request) => Promise<Response> }).POST
        : (loaded as { GET: (r: Request) => Promise<Response> }).GET;
    return handler(
      new Request(`https://ticket.example.test${route.path}`, {
        method: route.method,
        headers,
        body: route.method === 'GET' ? undefined : body,
      }),
    );
  };
  test(`${name}: sin clave de control responde 404, como el resto`, async () => {
    await withControlEnvironment({ key: undefined, member: undefined }, async () => {
      const response = await call({});
      assert.equal(response.status, 404);
    });
  });
  test(`${name}: sin firma o con firma ajena responde 401 y no revela nada`, async () => {
    await withControlEnvironment({ key: KEY, member: 'member-admin' }, async () => {
      const unsigned = await call({});
      assert.equal(unsigned.status, 401);
      const foreign = await call(
        controlRequestHeaders(
          'otra-clave-de-prueba-distinta-0123456789012',
          { method: route.method, pathWithQuery: route.path, body },
          Date.now(),
          'nonce-ajeno-0001',
        ),
      );
      assert.equal(foreign.status, 401);
      assert.deepEqual(await foreign.json(), { error: 'Firma no válida.' });
    });
  });
}
