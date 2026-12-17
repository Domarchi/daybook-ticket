import test from 'node:test';
import assert from 'node:assert/strict';
import { bearerIntakeKey, generateIntakeKey, hashIntakeKey } from '../lib/access-request-keys';
import {
  approvalProblem,
  decideIntake,
  intakeSubmissionSchema,
  invitationExpiryText,
  invitationMessage,
  matchCompany,
  normalizePhone,
  normalizeWorkType,
} from '../lib/access-request-model';
import type { FormIntake, IntakeResult } from '../lib/access-requests';
import { BACKUP_TABLES } from '../lib/backup-format';
import { BUSINESS_EXPORT_TABLES } from '../lib/business-export';
import { createFormIntakeHandler } from '../lib/form-intake-handler';
import { ApiError } from '../lib/server';

const answer = {
  source: 'google_form',
  responseId: '2_ABaOnud8',
  submittedAt: '2026-12-02T19:00:00.000Z',
  name: 'Ana Pérez Soto',
  email: ' Ana.Perez@Gmail.com ',
  phone: '+56 9 1234 5678',
  jobTitle: 'Capataz',
  workType: 'Terreno: capataz o personal de obra',
  company: 'Constructora Norte',
};

test('the form key is random, shown once and stored only as its hash', () => {
  const a = generateIntakeKey(),
    b = generateIntakeKey();
  assert.match(a.key, /^dbf_[0-9a-f]{64}$/);
  assert.notEqual(a.key, b.key);
  assert.equal(a.hash, hashIntakeKey(a.key));
  assert.equal(a.hint, a.key.slice(-4));
  assert.ok(!a.hash.includes(a.key));
  assert.equal(bearerIntakeKey(`Bearer ${a.key}`), a.key);
  for (const header of [null, '', a.key, `Basic ${a.key}`, `Bearer ${a.key}x`, 'Bearer dbf_123', `Bearer  ${a.key}`])
    assert.equal(bearerIntakeKey(header), null, String(header));
});

test('a form answer is normalized and never carries RUT or birth date', () => {
  const parsed = intakeSubmissionSchema.parse(answer);
  assert.equal(parsed.email, 'ana.perez@gmail.com');
  assert.equal(parsed.name, 'Ana Pérez Soto');
  assert.equal(intakeSubmissionSchema.parse({ ...answer, email: '' }).email, null);
  assert.equal(intakeSubmissionSchema.parse({ ...answer, email: null, phone: null }).phone, null);
  for (const bad of [
    { ...answer, rut: '12.345.678-9' },
    { ...answer, birthDate: '1990-01-01' },
    { ...answer, email: 'no-es-correo' },
    { ...answer, name: ' ' },
    { ...answer, responseId: 'a b' },
    { ...answer, source: 'csv' },
  ])
    assert.equal(intakeSubmissionSchema.safeParse(bad).success, false, JSON.stringify(bad));
});

test('phone, work type and company follow the form wording', () => {
  assert.equal(normalizePhone('912345678'), '+56 9 1234 5678');
  assert.equal(normalizePhone('+56 9 1234 5678'), '+56 9 1234 5678');
  assert.equal(normalizePhone('56912345678'), '+56 9 1234 5678');
  assert.equal(normalizePhone('22 123 4567'), '22 123 4567');
  assert.equal(normalizePhone(null), null);
  assert.equal(normalizeWorkType('Oficina'), 'office');
  assert.equal(normalizeWorkType('Terreno: capataz o personal de obra'), 'field');
  assert.equal(normalizeWorkType('Otro'), null);
  const companies = [
    { id: 'a', name: 'Constructora Norte S.A.' },
    { id: 'b', name: 'Obra Los Álamos' },
  ];
  assert.equal(matchCompany(companies, 'constructora norte s a')?.id, 'a');
  assert.equal(matchCompany(companies, 'OBRA LOS ALAMOS')?.id, 'b');
  assert.equal(matchCompany(companies, 'Los Álamos'), null);
  assert.equal(matchCompany(companies, null), null);
});

test('an answer only waits for the administrator; going to Ticket needs a company and an email', () => {
  assert.equal(decideIntake({ existingMember: false }), 'pending');
  assert.equal(decideIntake({ existingMember: true }), 'already_member');
  assert.equal(approvalProblem({ email: 'ana@gmail.com', companyId: 'c1' }), null);
  assert.match(approvalProblem({ email: 'ana@gmail.com', companyId: null })!, /empresa/);
  assert.match(approvalProblem({ email: null, companyId: 'c1' })!, /correo/);
});

test('the WhatsApp message names the person, the link and the expiry in Chile', () => {
  assert.match(invitationExpiryText('2026-12-05T21:30:00.000Z'), /^5 de diciembre de 2026\D+18:30$/);
  const text = invitationMessage({
    name: 'Ana Pérez',
    url: 'https://daybook.example/login?invite=abc',
    expiresAt: '2026-12-05T21:30:00.000Z',
    siteUrl: 'https://daybook.example',
  });
  assert.match(text, /^Hola Ana:/);
  assert.match(text, /https:\/\/daybook\.example\/login\?invite=abc/);
  assert.match(text, /5 de diciembre de 2026\D+18:30/);
});

test('the access request tables stay out of backups and business exports', () => {
  // Transient intake queue and a credential hash: the members they create are backed up as usual.
  for (const table of ['accessRequests', 'accessRequestIntake']) {
    assert.ok(!(BACKUP_TABLES as readonly string[]).includes(table), table);
    assert.ok(!(BUSINESS_EXPORT_TABLES as readonly string[]).includes(table), table);
  }
});

const pulled = [
  {
    responseId: '2_ABaOnud8',
    name: 'Ana Pérez Soto',
    email: 'ana.perez@gmail.com',
    url: 'https://daybook.example/login?invite=x',
    expiresAt: '2026-12-05T21:30:00.000Z',
  },
];

function handler(
  overrides: { intake?: FormIntake | null; result?: IntakeResult; limited?: boolean; pulled?: typeof pulled } = {},
) {
  const { key, hash } = generateIntakeKey();
  const calls = { find: [] as string[], receive: 0, rate: 0, pull: [] as number[], accounts: 0 };
  const intake: FormIntake | null =
    overrides.intake === undefined
      ? { ownerId: 'o1', organizationId: 'w1', mode: 'on', connectedBy: 'm1' }
      : overrides.intake;
  const run = createFormIntakeHandler({
    findIntake: async keyHash => {
      calls.find.push(keyHash);
      return keyHash === hash ? intake : null;
    },
    rateLimit: async () => {
      calls.rate++;
      if (overrides.limited) throw new ApiError(429, 'Demasiadas.');
    },
    receive: async () => {
      calls.receive++;
      return overrides.result ?? { status: 'pending', duplicate: false };
    },
    pull: async (_intake, max) => {
      calls.pull.push(max);
      return { invitations: overrides.pulled ?? pulled, remaining: 3 };
    },
    accounts: async () => {
      calls.accounts++;
      return [
        {
          email: 'ana.perez@gmail.com',
          name: 'Ana Pérez Soto',
          state: 'invited',
          expiresAt: '2026-12-05T21:30:00.000Z',
          remindersSent: 1,
          lastEmailAt: '2026-12-02T21:30:00.000Z',
          bouncedAt: null,
        },
        {
          email: 'luis@gmail.com',
          name: 'Luis',
          state: 'active',
          expiresAt: null,
          remindersSent: 0,
          lastEmailAt: null,
          bouncedAt: null,
        },
      ];
    },
    siteUrl: 'https://daybook.example',
  });
  const post = (body: unknown, auth = `Bearer ${key}`) =>
    run(
      new Request('https://daybook.example/api/access-requests/intake', {
        method: 'POST',
        headers: { authorization: auth, 'content-type': 'application/json' },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    );
  return { post, calls, key, hash };
}

test('the intake refuses a missing or unknown key before reading the database', async () => {
  const h = handler();
  assert.equal((await h.post(answer, '')).status, 401);
  assert.equal((await h.post(answer, 'Bearer secreto')).status, 401);
  assert.deepEqual(h.calls.find, []);
  const other = generateIntakeKey().key;
  assert.equal((await h.post(answer, `Bearer ${other}`)).status, 401);
  assert.equal(h.calls.receive, 0);
});

test('the intake answers a ping, refuses bad bodies and respects off and the rate limit', async () => {
  const h = handler();
  const ping = await h.post({ ping: true });
  assert.equal(ping.status, 200);
  assert.deepEqual(await ping.json(), { status: 'ok', mode: 'on' });
  assert.equal((await h.post('{no json')).status, 400);
  assert.equal((await h.post({ ...answer, rut: '1-9' })).status, 400);
  assert.equal((await h.post({ pull: true, max: 26 })).status, 400);
  assert.equal((await h.post('x'.repeat(9000))).status, 413);
  assert.equal(h.calls.receive, 0);
  const off = handler({ intake: { ownerId: 'o1', organizationId: 'w1', mode: 'off', connectedBy: 'm1' } });
  const paused = await off.post(answer);
  assert.equal(paused.status, 503);
  assert.equal((await paused.json()).status, 'paused');
  assert.equal((await off.post({ pull: true, max: 5 })).status, 503);
  assert.equal(off.calls.receive, 0);
  assert.deepEqual(off.calls.pull, []);
  const limited = handler({ limited: true });
  await assert.rejects(limited.post(answer), (error: unknown) => error instanceof ApiError && error.status === 429);
  assert.equal(limited.calls.receive, 0);
});

test('an answer is only stored; links come back only when the script picks up approved answers', async () => {
  const stored = await (await handler().post(answer)).json();
  assert.deepEqual(stored, { status: 'pending', mode: 'on', duplicate: false });
  assert.ok(!('inviteUrl' in stored));
  const h = handler();
  const pickup = await (await h.post({ pull: true, max: 10 })).json();
  assert.deepEqual(h.calls.pull, [10]);
  assert.equal(pickup.remaining, 3);
  assert.equal(pickup.siteUrl, 'https://daybook.example');
  assert.equal(pickup.invitations.length, 1);
  assert.equal(pickup.invitations[0].inviteUrl, 'https://daybook.example/login?invite=x');
  assert.equal(pickup.invitations[0].email, 'ana.perez@gmail.com');
  assert.match(pickup.invitations[0].expiresAtText, /^5 de diciembre de 2026\D+18:30$/);
  // The finished family email travels with the link; the symbol only once per batch.
  assert.equal(pickup.invitations[0].subject, 'Activa tu cuenta de Daybook Ticket');
  assert.match(pickup.invitations[0].html, /href="https:\/\/daybook\.example\/login\?invite=x"/);
  assert.match(pickup.invitations[0].html, /cid:daybook-mark/);
  assert.match(pickup.invitations[0].text, /^Hola Ana:/);
  assert.equal(pickup.mark.cid, 'daybook-mark');
  assert.ok(pickup.mark.pngBase64.length > 1000);
  const empty = handler({ pulled: [] });
  assert.equal((await (await empty.post({ pull: true, max: 10 })).json()).mark, null);
});

test('the sheet reads account states with the form key, also while registration is off, never with links', async () => {
  const off = handler({ intake: { ownerId: 'o1', organizationId: 'w1', mode: 'off', connectedBy: 'm1' } });
  const response = await off.post({ accounts: true });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(off.calls.accounts, 1);
  assert.equal(off.calls.rate, 1);
  assert.equal(body.accounts.length, 2);
  assert.equal(body.accounts[0].state, 'invited');
  assert.match(body.accounts[0].expiresAtText, /^5 de diciembre de 2026\D+18:30$/);
  assert.equal(body.accounts[1].expiresAtText, null);
  assert.ok(!JSON.stringify(body).includes('invite='));
  assert.equal((await off.post({ accounts: true }, 'Bearer otra')).status, 401);
  assert.equal((await off.post({ accounts: true, extra: 1 })).status, 400);
  assert.equal(off.calls.accounts, 1);
});
