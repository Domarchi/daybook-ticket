/**
 * Bulk import of the equipment inventory from a spreadsheet (CSV saved from Excel or Google Sheets). Pure: reads the
 * file, maps its columns and checks every row against what already exists. The server (`lib/equipment-import.ts`)
 * loads that context and writes; the screen shows the same results before anything is written.
 */
import { assetTagProblem, normalizeAssetTag } from './asset-tag';
import {
  EQUIPMENT_KINDS,
  MODEL_MAX_LENGTH,
  duplicateSerialProblem,
  existingEquipmentProblem,
  normalizeModel,
  normalizeSerial,
  serialMismatchProblem,
  serialProblem,
  type EquipmentKind,
} from './client-equipment-model';
import { importCsv, kindFromText, looseKey, parseCsv } from './member-import-model';

export const EQUIPMENT_IMPORT_MAX_ROWS = 500;
export const EQUIPMENT_IMPORT_MAX_CHARS = 300_000;

export type EquipmentColumn = 'company' | 'assetTag' | 'kind' | 'serial' | 'model' | 'assignee';
export const EQUIPMENT_COLUMNS: { key: EquipmentColumn; label: string; required: boolean; aliases: string[] }[] = [
  { key: 'company', label: 'Empresa', required: true, aliases: ['empresa', 'compania', 'cliente'] },
  {
    key: 'assetTag',
    label: 'ID del equipo',
    required: true,
    aliases: ['id del equipo', 'id equipo', 'id', 'etiqueta', 'id de inventario', 'codigo de inventario', 'codigo'],
  },
  { key: 'kind', label: 'Tipo de equipo', required: true, aliases: ['tipo de equipo', 'tipo', 'tipo equipo'] },
  {
    key: 'serial',
    label: 'N° de serie',
    required: true,
    aliases: ['n de serie', 'numero de serie', 'serie', 'serial', 'n serie', 'nro de serie', 'no de serie'],
  },
  { key: 'model', label: 'Marca y modelo', required: false, aliases: ['marca y modelo', 'modelo', 'marca'] },
  {
    key: 'assignee',
    label: 'Asignado a (correo)',
    required: false,
    aliases: ['asignado a (correo)', 'asignado a', 'asignado', 'correo', 'correo del usuario', 'usuario', 'email'],
  },
];

export type EquipmentImportRow = { line: number } & Record<EquipmentColumn, string>;
export type EquipmentImportFile = { rows: EquipmentImportRow[]; problems: string[]; ignoredColumns: string[] };

/** Maps the header to the known columns and returns the data rows with their line number in the file. */
export function readEquipmentFile(text: string): EquipmentImportFile {
  if (text.length > EQUIPMENT_IMPORT_MAX_CHARS)
    return {
      rows: [],
      problems: ['El archivo es demasiado grande. Divídelo en partes de hasta 500 equipos.'],
      ignoredColumns: [],
    };
  let table: string[][];
  try {
    table = parseCsv(text);
  } catch (error) {
    return { rows: [], problems: [(error as Error).message], ignoredColumns: [] };
  }
  if (!table.length) return { rows: [], problems: ['El archivo está vacío.'], ignoredColumns: [] };
  const [header, ...data] = table;
  const positions = new Map<EquipmentColumn, number>(),
    ignoredColumns: string[] = [],
    problems: string[] = [];
  header.forEach((title, position) => {
    const key = looseKey(title);
    const column = EQUIPMENT_COLUMNS.find(item => item.aliases.includes(key));
    if (!column) {
      if (key) ignoredColumns.push(title.trim());
    } else if (positions.has(column.key)) problems.push(`La columna «${column.label}» aparece dos veces.`);
    else positions.set(column.key, position);
  });
  const missing = EQUIPMENT_COLUMNS.filter(column => column.required && !positions.has(column.key));
  if (missing.length)
    problems.push(
      `Faltan columnas: ${missing.map(column => `«${column.label}»`).join(', ')}. Usa la plantilla como guía.`,
    );
  if (!data.length) problems.push('El archivo no tiene filas con equipos, solo el encabezado.');
  if (data.length > EQUIPMENT_IMPORT_MAX_ROWS)
    problems.push(`El archivo tiene ${data.length} filas. Importa hasta ${EQUIPMENT_IMPORT_MAX_ROWS} por vez.`);
  if (problems.length) return { rows: [], problems, ignoredColumns };
  const rows = data.map((cells, index) => {
    const row = { line: index + 2 } as EquipmentImportRow;
    for (const column of EQUIPMENT_COLUMNS) row[column.key] = (cells[positions.get(column.key) ?? -1] ?? '').trim();
    return row;
  });
  return { rows, problems: [], ignoredColumns };
}

/** What exists in the workspace for the rows of one file (keys normalized: upper-case ID and serial, lower-case email). */
export type EquipmentImportContext = {
  companies: { id: string; name: string }[];
  equipmentByTag: ReadonlyMap<
    string,
    { id: string; companyId: string; archived: boolean; assignedName: string | null; serial: string }
  >;
  equipmentBySerial: ReadonlyMap<string, { id: string; assetTag: string | null; archived: boolean }>;
  /** Accounts named in «Asignado a», by email. */
  people: ReadonlyMap<string, { id: string; name: string; role: string; status: string; companyId: string | null }>;
  createMissingCompanies: boolean;
};

export type EquipmentRowResult = {
  line: number;
  company: string;
  /** Null when the company will be created. */
  companyId: string | null;
  assetTag: string;
  kind: EquipmentKind | null;
  serial: string;
  model: string;
  assigneeEmail: string;
  assigneeId: string | null;
  assigneeName: string | null;
  /** «new»: will be created; «existing»: already in the inventory with the same data, left as it is. */
  action: 'new' | 'existing';
  problems: string[];
  notes: string[];
};
export type EquipmentImportPreview = {
  rows: EquipmentRowResult[];
  fileProblems: string[];
  ignoredColumns: string[];
  summary: {
    total: number;
    withProblems: number;
    newEquipment: number;
    existing: number;
    assigned: number;
    newCompanies: string[];
  };
};

/** Equipment is only assigned to a client with access, of the same company as the equipment. */
function assigneeProblem(
  written: string,
  person: { name: string; role: string; status: string; companyId: string | null } | null,
  companyId: string | null,
): string | null {
  if (!person) return `«${written}» no tiene cuenta en el espacio. Invítalo antes o deja la celda vacía.`;
  if (person.role !== 'client' || person.status === 'revoked')
    return `${person.name} no es un cliente con acceso: solo se asignan equipos a clientes.`;
  if (!companyId || person.companyId !== companyId) return `${person.name} pertenece a otra empresa que el equipo.`;
  return null;
}

/** Checks every row; the import is all-or-nothing, so one row with problems blocks it. */
export function checkEquipmentRows(file: EquipmentImportFile, context: EquipmentImportContext): EquipmentImportPreview {
  const companies = new Map(context.companies.map(company => [looseKey(company.name), company])),
    seenTags = new Map<string, number>(),
    seenSerials = new Map<string, number>(),
    newCompanies = new Map<string, string>();
  const rows = file.rows.map((row): EquipmentRowResult => {
    const problems: string[] = [],
      notes: string[] = [];
    const companyName = row.company.replace(/\s+/g, ' ').trim();
    const company = companies.get(looseKey(companyName)) ?? null;
    if (!companyName) problems.push('Falta la empresa.');
    else if (companyName.length > 160) problems.push('El nombre de la empresa es demasiado largo.');
    else if (!company) {
      if (context.createMissingCompanies) {
        const key = looseKey(companyName);
        if (!newCompanies.has(key)) newCompanies.set(key, companyName);
        notes.push(`Se crea la empresa «${newCompanies.get(key)}».`);
      } else problems.push(`La empresa «${companyName}» no existe. Créala o marca «Crear las empresas que falten».`);
    }

    const tagProblem = assetTagProblem(row.assetTag),
      tag = normalizeAssetTag(row.assetTag),
      kind = kindFromText(row.kind),
      serialIssue = serialProblem(row.serial),
      serial = normalizeSerial(row.serial),
      model = normalizeModel(row.model);
    if (tagProblem) problems.push(tagProblem);
    else if (seenTags.has(tag)) problems.push(`El ID ${tag} se repite en la línea ${seenTags.get(tag)}.`);
    else seenTags.set(tag, row.line);
    if (!kind)
      problems.push(
        row.kind
          ? `Tipo «${row.kind}» desconocido. Usa: ${EQUIPMENT_KINDS.map(item => item.label).join(', ')}.`
          : 'Falta el tipo de equipo.',
      );
    if (serialIssue) problems.push(serialIssue);
    else if (seenSerials.has(serial))
      problems.push(`La serie ${serial} se repite en la línea ${seenSerials.get(serial)}.`);
    else seenSerials.set(serial, row.line);
    if (row.model.trim().length > MODEL_MAX_LENGTH)
      problems.push(`«Marca y modelo» admite hasta ${MODEL_MAX_LENGTH} caracteres.`);

    const assigneeEmail = row.assignee.trim().toLowerCase();
    const person = assigneeEmail ? (context.people.get(assigneeEmail) ?? null) : null;
    if (assigneeEmail) {
      const problem = assigneeProblem(row.assignee, person, company?.id ?? null);
      if (problem) problems.push(problem);
    }

    let action: 'new' | 'existing' = 'new';
    if (!tagProblem) {
      const existing = context.equipmentByTag.get(tag);
      if (existing) {
        const problem =
          // Who has it does not matter here: the import leaves existing equipment as it is.
          existingEquipmentProblem(tag, { ...existing, assignedName: null }, company?.id ?? '(nueva)') ??
          (serialIssue ? null : serialMismatchProblem(tag, existing.serial, serial));
        if (problem) problems.push(problem);
        else {
          action = 'existing';
          notes.push(`El equipo ${tag} ya está en el inventario: se deja como está.`);
        }
      }
      if (!serialIssue) {
        const other = context.equipmentBySerial.get(serial);
        if (other && other.id !== existing?.id) problems.push(duplicateSerialProblem(serial, other));
      }
    }
    if (person && action === 'new' && !problems.length) notes.push(`Se asigna a ${person.name}.`);
    if (person && action === 'existing')
      notes.push('Su asignación no cambia desde la planilla: cámbiala en el inventario.');
    return {
      line: row.line,
      company: company?.name ?? newCompanies.get(looseKey(companyName)) ?? companyName,
      companyId: company?.id ?? null,
      assetTag: tag,
      kind,
      serial,
      model,
      assigneeEmail,
      assigneeId: person?.id ?? null,
      assigneeName: person?.name ?? null,
      action,
      problems,
      notes,
    };
  });
  const ok = rows.filter(row => !row.problems.length);
  return {
    rows,
    fileProblems: file.problems,
    ignoredColumns: file.ignoredColumns,
    summary: {
      total: rows.length,
      withProblems: rows.length - ok.length,
      newEquipment: ok.filter(row => row.action === 'new').length,
      existing: ok.filter(row => row.action === 'existing').length,
      assigned: ok.filter(row => row.action === 'new' && row.assigneeId).length,
      newCompanies: [...newCompanies.values()],
    },
  };
}

export function equipmentImportReady(preview: EquipmentImportPreview): boolean {
  return !preview.fileProblems.length && preview.summary.total > 0 && preview.summary.withProblems === 0;
}

export function equipmentTemplateCsv(): string {
  return importCsv([
    EQUIPMENT_COLUMNS.map(column => column.label),
    ['Constructora Andes', 'NB-0042', 'Computador', '5CG1234XYZ', 'HP 440 G9', 'rosa.perez@empresa.cl'],
    ['Constructora Andes', 'MON-0107', 'Monitor', 'CN0R7KX2', 'Dell P2422H', ''],
  ]);
}

/** The rows with problems, to fix them in the spreadsheet. */
export function equipmentProblemsCsv(preview: EquipmentImportPreview): string {
  return importCsv([
    ['Línea', 'Empresa', 'ID del equipo', 'N° de serie', 'Problemas'],
    ...preview.rows
      .filter(row => row.problems.length)
      .map(row => [row.line, row.company, row.assetTag, row.serial, row.problems.join(' ')]),
  ]);
}
