import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  DELAY_REASONS,
  FULFILLMENT_STAGES,
  STAGE_DESCRIPTIONS,
  STAGE_LABELS,
  TRACK_STAGES,
  stageChangeProblem,
  stageOptions,
} from '../lib/fulfillment-model';
import { FAULT_GROUPS, REQUIREMENTS } from '../lib/ticket-category-model';
import { ACCESS_REQUEST_LABELS, DECIDABLE_STATUSES } from '../lib/access-request-model';
import { COMPANY_MANAGER_LABEL, ROLE_LABELS, memberRoleLabel } from '../lib/role-labels';
import { creationPriorityHint } from '../lib/ticket-priority';
import * as mobile from '../mobile/src/data/labels';
import { memberSchema } from '../mobile/src/data/schemas';
import * as mobilePeople from '../mobile/src/features/people/model';

/**
 * The mobile app keeps its own copy of a few words and lists it cannot import. These tests keep the copy equal to
 * the web's, so a requirement reads «Listo para entregar» in both.
 */
test('mobile tracking stages match the web', () => {
  assert.deepEqual(mobile.STAGE_LABELS, STAGE_LABELS);
  assert.deepEqual(mobile.STAGE_DESCRIPTIONS, STAGE_DESCRIPTIONS);
  assert.deepEqual([...mobile.TRACK_STAGES], [...TRACK_STAGES]);
});

test('mobile requirement kinds match the web', () => {
  assert.deepEqual(
    mobile.REQUIREMENTS.map(({ id, label }) => ({ id, label })),
    REQUIREMENTS.map(({ id, label }) => ({ id, label })),
  );
});

test('mobile equipment kinds are the web equipment elements', () => {
  const web = FAULT_GROUPS.find(group => group.id === 'equipment')!.elements;
  const byId = (items: readonly { id: string; label: string }[]) =>
    [...items].map(({ id, label }) => ({ id, label })).sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(byId(mobile.EQUIPMENT_KINDS), byId(web));
});

test('mobile delay reasons and stage moves match the web', () => {
  assert.deepEqual(
    mobile.DELAY_REASONS.map(({ id, label }) => ({ id, label })),
    DELAY_REASONS.map(({ id, label }) => ({ id, label })),
  );
  for (const from of FULFILLMENT_STAGES) {
    assert.deepEqual(mobile.stageOptions(from), stageOptions(from), from);
    for (const to of mobile.stageOptions(from))
      assert.equal(mobile.stageNeedsReason(from, to), Boolean(stageChangeProblem(from, to, '')), `${from} → ${to}`);
  }
});

test('mobile fault groups match the web classification', () => {
  const plain = (
    groups: readonly { id: string; label: string; elements: readonly { id: string; label: string }[] }[],
  ) =>
    groups.map(({ id, label, elements }) => ({
      id,
      label,
      elements: elements.map(({ id, label }) => ({ id, label })),
    }));
  assert.deepEqual(plain(mobile.FAULT_GROUPS), plain(FAULT_GROUPS));
});

test('mobile activity titles are the web desk titles', () => {
  const source = readFileSync(new URL('../app/team-tools.tsx', import.meta.url), 'utf8');
  const block = /const actionLabels: Record<string, string> = \{([\s\S]*?)\n\};/.exec(source)?.[1] ?? '';
  const web = Object.fromEntries([...block.matchAll(/^\s*(\w+): '([^']*)',$/gm)].map(match => [match[1], match[2]]));
  assert.ok(Object.keys(web).length > 20);
  assert.deepEqual(mobile.ACTIVITY_LABELS, web);
});

test('mobile profile labels are the web ones (F7): only words, the roles stay the same', () => {
  assert.deepEqual(mobilePeople.ROLE_LABELS, ROLE_LABELS);
  assert.equal(mobilePeople.COMPANY_MANAGER_LABEL, COMPANY_MANAGER_LABEL);
  for (const role of ['owner', 'admin', 'agent', 'client'] as const)
    for (const companyAccess of [null, undefined, 'own', 'manager'])
      assert.equal(
        mobilePeople.memberRoleLabel({ role, companyAccess }),
        memberRoleLabel({ role, companyAccess }),
        `${role}/${companyAccess}`,
      );
  // A person in one line: the team with their profile, a client with their company and, if a manager, that label.
  const companies = [{ id: 'c1', name: 'Constructora Andes' }];
  const person = (role: 'owner' | 'client', companyAccess: string | null) => ({
    id: 'm',
    name: 'Nadie',
    email: 'nadie@example.test',
    role,
    status: 'active',
    customerCompanyId: role === 'client' ? 'c1' : null,
    companyAccess,
  });
  assert.equal(
    mobilePeople.personDetail(person('owner', null), companies),
    'nadie@example.test · Admin de empresa (propietario)',
  );
  const own = mobilePeople.personDetail(person('client', 'own'), companies);
  assert.equal(own, 'nadie@example.test · Constructora Andes');
  assert.equal(
    mobilePeople.personDetail(person('client', 'manager'), companies),
    'nadie@example.test · Constructora Andes · Usuario gestor de su empresa cliente',
  );
});

test('every mobile screen that names a profile uses the shared labels, and none keeps the old words', () => {
  const read = (path: string) => readFileSync(new URL(`../mobile/src/${path}`, import.meta.url), 'utf8');
  const account = read('features/account.tsx');
  assert.match(account, /import \{ memberRoleLabel \} from '\.\/people\/model';/);
  assert.match(account, /value: memberRoleLabel\(viewer\)/);
  assert.doesNotMatch(account, /const ROLE_LABELS/, 'one copy of the labels: people/model.ts');
  const invite = read('app/(app)/invitar.tsx'),
    person = read('app/(app)/persona/[id].tsx');
  assert.match(invite, /<Chip label=\{ROLE_LABELS\.agent\} selected=\{role === 'agent'\}/);
  assert.match(invite, /<Chip label=\{ROLE_LABELS\.admin\} selected=\{role === 'admin'\}/);
  assert.match(person, /<Chip label=\{ROLE_LABELS\.agent\} selected=\{member\.role === 'agent'\}/);
  assert.match(person, /<Chip label=\{ROLE_LABELS\.admin\} selected=\{member\.role === 'admin'\}/);
  assert.match(person, /<Header title=\{member\.role === 'client' \? ROLE_LABELS\.client : 'Equipo'\} \/>/);
  assert.match(person, /member\.role === 'client' \? \(company \?\? 'Sin empresa'\) : memberRoleLabel\(member\)/);
  assert.match(
    person,
    /\{member\.role === 'client' && member\.companyAccess === 'manager' \? \(\s*<Txt variant="meta" style=\{\{ color: brand\.creamMuted \}\}>\s*\{COMPANY_MANAGER_LABEL\}/,
  );
  assert.match(person, /Un admin de empresa invita personas y cambia la configuración; un agente atiende tickets\./);
  // The long labels wrap to a second line instead of being cut with «…» (as the web's rail does).
  assert.match(
    read('app/(app)/(soporte)/personas.tsx'),
    /<Txt variant="meta" color="textMuted" numberOfLines=\{2\}>\s*\{detail\}/,
  );
  for (const path of [
    'features/account.tsx',
    'features/people/model.ts',
    'app/(app)/invitar.tsx',
    'app/(app)/persona/[id].tsx',
    'app/(app)/metricas.tsx',
    'app/(app)/(soporte)/personas.tsx',
  ]) {
    const source = read(path);
    assert.doesNotMatch(source, /['">]\s*(Propietario|Administrador|Cliente)\s*['"<]/, path);
  }
});

test('mobile form-registration words match the web', () => {
  assert.deepEqual(mobile.ACCESS_REQUEST_LABELS, ACCESS_REQUEST_LABELS);
  assert.deepEqual([...mobile.DECIDABLE_STATUSES], [...DECIDABLE_STATUSES]);
});

test('F2 r3 (I-3): the app offers «Según el solicitante» with the web words and the web hint, never a category', () => {
  const form = readFileSync(new URL('../app/desk-parts/ticket-form.tsx', import.meta.url), 'utf8');
  assert.equal(mobile.PRIORITY_BY_REQUESTER, 'Según el solicitante');
  assert.ok(form.includes(`<option value="">${mobile.PRIORITY_BY_REQUESTER}</option>`), 'the web option');
  // The app keeps no category (memberSchema drops "userTier"), so for every role it reads the hint the web gives an
  // agent: the resulting priority only when it is known without the category. The manual branch names each priority
  // with the web word.
  const parsed = memberSchema.parse({
    id: 'rosa',
    name: 'Rosa',
    email: 'rosa@example.test',
    role: 'client',
    status: 'active',
    userTier: 'high',
  });
  assert.equal('userTier' in parsed, false);
  for (const requester of [null, parsed])
    for (const chosen of [undefined, null, '', 'low', 'normal', 'high', 'urgent', 'junk', 'toString'])
      for (const viewerRole of ['owner', 'admin', 'agent'] as const)
        assert.equal(
          mobile.creationPriorityHint({ requester, chosen }),
          creationPriorityHint({ viewerRole, requester, chosen: chosen ?? undefined }),
          `${viewerRole} ${requester ? 'with' : 'without'} account, ${chosen}`,
        );
  // The staff form uses them: the choice starts empty and only a chosen priority goes in the body.
  const screen = readFileSync(new URL('../mobile/src/features/staff-new-ticket.tsx', import.meta.url), 'utf8');
  assert.match(screen, /useState<Ticket\['priority'\] \| null>\(null\)/);
  assert.match(screen, /\.\.\.\(priority \? \{ priority \} : \{\}\)/);
  assert.match(screen, /label=\{PRIORITY_BY_REQUESTER\}/);
  assert.match(screen, /creationPriorityHint\(\{ requester, chosen: priority \}\)/);
});
