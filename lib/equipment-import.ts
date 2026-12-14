/**
 * Bulk import of the equipment inventory (checks in `lib/equipment-import-model.ts`). This file loads what exists and
 * writes: all or nothing, in one transaction that holds the workspace work lock, like a single registration. Existing
 * equipment with the same data is left as it is.
 */
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { requireAdmin, type AccessContext } from './access';
import {
  checkEquipmentRows,
  equipmentImportReady,
  readEquipmentFile,
  type EquipmentImportContext,
  type EquipmentImportPreview,
} from './equipment-import-model';
import { insertEquipment } from './equipment-inventory';
import { db } from './server';
import { lockAccess } from './ticket-mutations';
import { acquireTicketWorkLock } from './work-lock';

type Reader = Pick<PoolClient, 'query'>;

async function loadContext(
  reader: Reader,
  access: Pick<AccessContext, 'ownerId' | 'organizationId'>,
  keys: { tags: string[]; serials: string[]; emails: string[] },
  createMissingCompanies: boolean,
): Promise<EquipmentImportContext> {
  const companies = (
    await reader.query<{ id: string; name: string }>(
      'SELECT id, name FROM "customerCompanies" WHERE "ownerId"=$1 AND "organizationId"=$2 ORDER BY "createdAt", id',
      [access.ownerId, access.organizationId],
    )
  ).rows;
  const byTag = (
    await reader.query<{
      id: string;
      assetTag: string;
      companyId: string;
      archived: boolean;
      assignedName: string | null;
      serial: string;
    }>(
      `SELECT a.id, a."assetTag", a."companyId", a.archived, a.serial, m.name AS "assignedName"
         FROM "customerAssets" a
         LEFT JOIN members m ON m.id = a."assignedContactMemberId" AND m."ownerId" = a."ownerId" AND m.status <> 'revoked'
        WHERE a."ownerId"=$1 AND a."assetTag" = ANY($2::text[])`,
      [access.ownerId, keys.tags],
    )
  ).rows;
  const bySerial = (
    await reader.query<{ id: string; assetTag: string | null; archived: boolean; serial: string }>(
      `SELECT id, "assetTag", archived, upper(regexp_replace(btrim(serial), '\\s+', ' ', 'g')) AS serial
         FROM "customerAssets"
        WHERE "ownerId"=$1 AND upper(regexp_replace(btrim(serial), '\\s+', ' ', 'g')) = ANY($2::text[])
        ORDER BY archived, "createdAt"`,
      [access.ownerId, keys.serials],
    )
  ).rows;
  const equipmentBySerial = new Map<string, { id: string; assetTag: string | null; archived: boolean }>();
  for (const row of bySerial) if (!equipmentBySerial.has(row.serial)) equipmentBySerial.set(row.serial, row);
  const people = (
    await reader.query<{
      id: string;
      name: string;
      role: string;
      status: string;
      companyId: string | null;
      email: string;
    }>(
      `SELECT id, name, role, status, "customerCompanyId" AS "companyId", lower(email) AS email
         FROM members WHERE "ownerId"=$1 AND "organizationId"=$2 AND lower(email) = ANY($3::text[])`,
      [access.ownerId, access.organizationId, keys.emails],
    )
  ).rows;
  return {
    companies,
    equipmentByTag: new Map(byTag.map(row => [row.assetTag, row])),
    equipmentBySerial,
    people: new Map(people.map(person => [person.email, person])),
    createMissingCompanies,
  };
}

async function check(reader: Reader, access: AccessContext, csv: string, createMissingCompanies: boolean) {
  const file = readEquipmentFile(csv);
  // A first pass without context only collects the keys to look up; the real check runs with what exists.
  const keys = checkEquipmentRows(file, {
    companies: [],
    equipmentByTag: new Map(),
    equipmentBySerial: new Map(),
    people: new Map(),
    createMissingCompanies: true,
  }).rows;
  const context = await loadContext(
    reader,
    access,
    {
      tags: keys.map(row => row.assetTag).filter(Boolean),
      serials: keys.map(row => row.serial).filter(Boolean),
      emails: keys.map(row => row.assigneeEmail).filter(Boolean),
    },
    createMissingCompanies,
  );
  return checkEquipmentRows(file, context);
}

/** «Revisar archivo»: what would happen, row by row, without writing anything. */
export async function previewEquipmentImport(
  access: AccessContext,
  input: { csv: string; createMissingCompanies: boolean },
): Promise<EquipmentImportPreview> {
  requireAdmin(access);
  return db().transaction(tx => check(tx, access, input.csv, input.createMissingCompanies));
}

export type EquipmentImportResult =
  | { created: number; existing: number; assigned: number; companiesCreated: string[] }
  /** Nothing was written: a row stopped passing between the preview and the confirmation. */
  | { blocked: EquipmentImportPreview };

/** «Importar equipos»: checks the file again inside the transaction and creates every company and equipment, or nothing. */
export async function applyEquipmentImport(
  access: AccessContext,
  input: { csv: string; createMissingCompanies: boolean },
): Promise<EquipmentImportResult> {
  requireAdmin(access);
  return db().transaction(async tx => {
    await acquireTicketWorkLock(tx, access.ownerId);
    return importEquipmentInTransaction(tx, requireAdmin(await lockAccess(tx, access)), input);
  });
}

/** The checks and writes of one import, inside a transaction that already holds the workspace work lock. */
export async function importEquipmentInTransaction(
  tx: PoolClient,
  fresh: AccessContext,
  input: { csv: string; createMissingCompanies: boolean },
): Promise<EquipmentImportResult> {
  const preview = await check(tx, fresh, input.csv, input.createMissingCompanies);
  if (!equipmentImportReady(preview)) return { blocked: preview };
  const now = new Date().toISOString();
  const createdCompanies = new Map<string, { id: string; name: string }>();
  for (const name of preview.summary.newCompanies) {
    const id = randomUUID();
    await tx.query(
      'INSERT INTO "customerCompanies" (id,"organizationId","ownerId",name,"createdAt","updatedAt") VALUES ($1,$2,$3,$4,$5,$5)',
      [id, fresh.organizationId, fresh.ownerId, name, now],
    );
    createdCompanies.set(name, { id, name });
  }
  let created = 0;
  for (const row of preview.rows) {
    if (row.action !== 'new' || !row.kind) continue;
    const company = row.companyId
      ? { id: row.companyId, name: row.company }
      : (createdCompanies.get(row.company) ?? null);
    if (!company) throw new Error(`Empresa sin crear para la línea ${row.line}.`);
    await insertEquipment(
      tx,
      fresh,
      {
        companyId: company.id,
        assetTag: row.assetTag,
        kind: row.kind,
        serial: row.serial,
        model: row.model,
        assignedMemberId: row.assigneeId,
      },
      company.name,
      row.assigneeName,
    );
    created += 1;
  }
  return {
    created,
    existing: preview.summary.existing,
    assigned: preview.summary.assigned,
    companiesCreated: preview.summary.newCompanies,
  };
}
