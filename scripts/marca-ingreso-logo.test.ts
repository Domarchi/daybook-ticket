import assert from 'node:assert/strict';
import test from 'node:test';
import type { Pool } from 'pg';
import { Database } from '../db/database';
import { loginCompany, workspaceBrandByOwner } from '../lib/brand-identity';

// Marca por empresa, entrega 4 (I-1): the sign-in page decides whether a company shows before it reads its logo.
// Up to 200 KB per request, without a session: with the option off, reading it anyway would let anyone tell
// workspaces with a logo apart by time and make the server load pictures nobody will see.

const HASH = 'c'.repeat(64);
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const LOGO = { hash: HASH, width: 640, height: 160 };

interface Workspace {
  id: string;
  ownerId: string;
  brand: Record<string, unknown>;
}

/** A database with one workspace that records every query it is asked; `logos: 'missing'` is migration 0021 absent. */
function fakeDatabase(workspace: Workspace | null, logos: 'stored' | 'missing' = 'stored') {
  const queries: { sql: string; values: unknown[] }[] = [];
  const pool = {
    async query(sql: string, values: unknown[]) {
      queries.push({ sql, values });
      if (/"workspaceLogos"/.test(sql)) {
        if (logos === 'missing') throw Object.assign(new Error('relation does not exist'), { code: '42P01' });
        const found = workspace && values[0] === workspace.ownerId && values[1] === HASH;
        return { rows: found ? [{ data: PNG }] : [], rowCount: found ? 1 : 0 };
      }
      if (/FROM organizations/.test(sql)) {
        const found =
          workspace && (/o\.id=\$1/.test(sql) ? values[0] === workspace.id : values[0] === workspace.ownerId);
        const row = found
          ? {
              id: workspace.id,
              ownerId: workspace.ownerId,
              name: 'Nortec',
              data: JSON.stringify({ brand: workspace.brand }),
            }
          : null;
        return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
      }
      throw new Error(`unexpected query: ${sql}`);
    },
  };
  return { database: new Database(pool as unknown as Pool), queries };
}

const logoReads = (queries: { sql: string }[]) => queries.filter(query => /"workspaceLogos"/.test(query.sql)).length;
const nortec = (brand: Record<string, unknown>, id = 'nortec'): Workspace => ({ id, ownerId: 'owner-nortec', brand });
const corporate = { style: 'corporate', color: '#0f6b4f', logo: LOGO };

test('by its address, a workspace whose sign-in brand is not shown never has its logo read', async () => {
  for (const [why, workspace] of [
    ['the option is off', nortec({ ...corporate, login: false })],
    ['the option was never set', nortec(corporate)],
    ['the family look keeps a logo from before', nortec({ ...corporate, style: 'daybook', login: true })],
    ['the shared entrance is nobody’s', nortec({ ...corporate, login: true }, 'daybook')],
  ] as const) {
    const { database, queries } = fakeDatabase(workspace);
    assert.equal(await loginCompany(database, { via: 'address', workspaceId: workspace.id }), null, why);
    assert.equal(logoReads(queries), 0, why);
    assert.equal(queries.length, 1, `${why}: only the workspace's row`);
  }
  // A workspace that does not exist, or an address that is not one, costs the same single query or none.
  const unknown = fakeDatabase(null);
  assert.equal(await loginCompany(unknown.database, { via: 'address', workspaceId: 'nadie' }), null);
  assert.equal(unknown.queries.length, 1);
  const invalid = fakeDatabase(nortec({ ...corporate, login: true }));
  assert.equal(await loginCompany(invalid.database, { via: 'address', workspaceId: '../x' }), null);
  assert.equal(invalid.queries.length, 0);
});

test('when the brand is shown, the logo is read once and reaches the page as before', async () => {
  const { database, queries } = fakeDatabase(nortec({ ...corporate, login: true, showName: false }));
  const company = await loginCompany(database, { via: 'address', workspaceId: 'nortec' });
  assert.deepEqual(company?.logo, { src: `data:image/png;base64,${PNG}`, width: 640, height: 160 });
  assert.equal(company?.showName, false);
  assert.equal(logoReads(queries), 1);
  assert.deepEqual(queries.find(query => /"workspaceLogos"/.test(query.sql))?.values, ['owner-nortec', HASH]);
  // Shown without a logo: nothing to read.
  const plain = fakeDatabase(nortec({ style: 'corporate', color: '#0f6b4f', login: true }));
  assert.equal((await loginCompany(plain.database, { via: 'address', workspaceId: 'nortec' }))?.name, 'Nortec');
  assert.equal(logoReads(plain.queries), 0);
  // Migration 0021 not applied: the company shows, with its name instead of a picture.
  const missing = fakeDatabase(nortec({ ...corporate, login: true, showName: false }), 'missing');
  const named = await loginCompany(missing.database, { via: 'address', workspaceId: 'nortec' });
  assert.equal(named?.logo, null);
  assert.equal(named?.showName, true);
});

test('an invitation shows the corporate logo whatever the option says, and the family look reads none', async () => {
  const invited = fakeDatabase(nortec({ ...corporate, login: false }, 'daybook'));
  const company = await loginCompany(invited.database, { via: 'invitation', ownerId: 'owner-nortec' });
  assert.equal(company?.style, 'corporate');
  assert.equal(company?.logo?.src, `data:image/png;base64,${PNG}`);
  assert.equal(logoReads(invited.queries), 1);
  const family = fakeDatabase(nortec({ ...corporate, style: 'daybook' }));
  assert.equal((await loginCompany(family.database, { via: 'invitation', ownerId: 'owner-nortec' }))?.style, 'daybook');
  assert.equal(logoReads(family.queries), 0);
  assert.equal(await loginCompany(fakeDatabase(null).database, { via: 'invitation', ownerId: '' }), null);
});

test('the emails still carry the corporate logo, and only the corporate one', async () => {
  const mail = fakeDatabase(nortec({ ...corporate, login: false }));
  assert.equal((await workspaceBrandByOwner(mail.database, 'owner-nortec'))?.logoBase64, PNG);
  const family = fakeDatabase(nortec({ ...corporate, style: 'daybook' }));
  assert.equal((await workspaceBrandByOwner(family.database, 'owner-nortec'))?.logoBase64, null);
  assert.equal(logoReads(family.queries), 0);
});
