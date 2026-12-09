import assert from 'node:assert/strict';
import test from 'node:test';
import { STAGE_DESCRIPTIONS, STAGE_LABELS, TRACK_STAGES } from '../lib/fulfillment-model';
import { FAULT_GROUPS, REQUIREMENTS } from '../lib/ticket-category-model';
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
