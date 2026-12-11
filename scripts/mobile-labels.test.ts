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
import * as mobile from '../mobile/src/data/labels';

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

test('mobile form-registration words match the web', () => {
  assert.deepEqual(mobile.ACCESS_REQUEST_LABELS, ACCESS_REQUEST_LABELS);
  assert.deepEqual([...mobile.DECIDABLE_STATUSES], [...DECIDABLE_STATUSES]);
});
