'use client';
import { useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, FileUp, Upload } from 'lucide-react';
import { daybookFetch } from '@/lib/browser-request';
import { EQUIPMENT_KINDS, equipmentKindLabel } from '@/lib/client-equipment-model';
import {
  EQUIPMENT_IMPORT_MAX_CHARS,
  EQUIPMENT_IMPORT_MAX_ROWS,
  equipmentImportReady,
  equipmentProblemsCsv,
  equipmentTemplateCsv,
  type EquipmentImportPreview,
} from '@/lib/equipment-import-model';
import { downloadCsv } from './member-import';
import './member-import.css';
import './equipment-import.css';

type Run = (action: () => Promise<unknown>, message: string) => Promise<boolean>;
type Imported = { created: number; existing: number; assigned: number; companiesCreated: string[] };
type Body = { mode: 'preview' | 'apply'; csv: string; createMissingCompanies: boolean };

class ImportRequestError extends Error {
  constructor(
    message: string,
    public preview?: EquipmentImportPreview,
  ) {
    super(message);
  }
}

async function send<T>(body: Body): Promise<T> {
  const response = await daybookFetch('/api/equipment/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result: Record<string, unknown> = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new ImportRequestError(
      typeof result.error === 'string' ? result.error : 'No se pudo revisar el archivo.',
      result.preview as EquipmentImportPreview | undefined,
    );
  return result as T;
}

/**
 * «Importar planilla» in Equipos: a CSV saved from Excel or Google Sheets with one piece of equipment per row. The file
 * is checked first and nothing is written until the admin confirms; then everything is created at once, or nothing.
 */
export function EquipmentImportPanel({ busy, run, onClose }: { busy: boolean; run: Run; onClose: () => void }) {
  const [csv, setCsv] = useState<{ name: string; text: string } | null>(null),
    [createMissingCompanies, setCreateMissing] = useState(false),
    [preview, setPreview] = useState<EquipmentImportPreview | null>(null),
    [done, setDone] = useState<Imported | null>(null),
    [error, setError] = useState<string | null>(null),
    [working, setWorking] = useState(false),
    fileInput = useRef<HTMLInputElement>(null),
    disabled = busy || working;

  const fail = (reason: unknown) => {
    setError(reason instanceof Error ? reason.message : 'No se pudo revisar el archivo.');
    if (reason instanceof ImportRequestError && reason.preview) setPreview(reason.preview);
  };
  const call = async (mode: Body['mode']) => {
    if (!csv) return;
    setWorking(true);
    setError(null);
    try {
      if (mode === 'preview')
        setPreview(await send<EquipmentImportPreview>({ mode, csv: csv.text, createMissingCompanies }));
      else {
        const result = await send<Imported>({ mode, csv: csv.text, createMissingCompanies });
        setDone(result);
        // Refreshes the inventory and the companies; the equipment already exists.
        await run(async () => undefined, `${result.created} equipos importados`);
      }
    } catch (reason) {
      fail(reason);
    } finally {
      setWorking(false);
    }
  };
  const reset = () => {
    setCsv(null);
    setPreview(null);
    setDone(null);
    setError(null);
    if (fileInput.current) fileInput.current.value = '';
  };

  return (
    <section className="panel member-import" aria-labelledby="equipment-import-title">
      <div className="section-head">
        <h2 id="equipment-import-title">Importar equipos desde una planilla</h2>
        <FileSpreadsheet size={18} aria-hidden="true" />
      </div>
      {done ? (
        <div className="member-import-result" role="status">
          <p className="member-import-done">
            <CheckCircle2 size={18} aria-hidden="true" />
            Se importaron {done.created} equipos
            {done.assigned ? `, ${done.assigned} ya asignados a su usuario` : ''}
            {done.companiesCreated.length ? ` y se crearon ${done.companiesCreated.length} empresas` : ''}.
            {done.existing ? ` ${done.existing} ya estaban en el inventario y quedaron como estaban.` : ''}
          </p>
          <div className="member-import-actions">
            <button type="button" className="secondary" onClick={reset}>
              Importar otro archivo
            </button>
            <button type="button" className="primary" onClick={onClose}>
              Cerrar
            </button>
          </div>
        </div>
      ) : (
        <>
          <ol className="equipment-import-steps">
            <li>
              Descarga la plantilla, o usa tu propia planilla de Excel, Google Sheets o Power BI exportado a Excel: una
              fila por equipo con empresa, ID del equipo, tipo, N° de serie y, si los sabes, marca y modelo y el correo
              de la persona que lo usa (debe tener cuenta de cliente en esa empresa).
            </li>
            <li>Guárdala como CSV: en Excel «Guardar como → CSV»; en Google Sheets «Archivo → Descargar → CSV».</li>
            <li>
              Súbela con «Subir planilla (CSV)» y pulsa «Revisar archivo». No se guarda nada hasta que confirmes. Hasta{' '}
              {EQUIPMENT_IMPORT_MAX_ROWS} equipos por archivo.
            </li>
          </ol>
          <p className="member-import-kinds">Tipos de equipo: {EQUIPMENT_KINDS.map(kind => kind.label).join(', ')}.</p>
          <div className="member-import-controls">
            <button
              type="button"
              className="secondary"
              onClick={() => downloadCsv('daybook-plantilla-equipos.csv', equipmentTemplateCsv())}
            >
              <Download size={15} aria-hidden="true" />
              Descargar plantilla
            </button>
            <label className={`equipment-upload${csv ? ' chosen' : ''}`}>
              <Upload size={15} aria-hidden="true" />
              {csv ? `Planilla: ${csv.name}` : 'Subir planilla (CSV)'}
              <input
                ref={fileInput}
                className="sr-only"
                type="file"
                accept=".csv,text/csv"
                disabled={disabled}
                onChange={async event => {
                  const file = event.target.files?.[0];
                  setPreview(null);
                  setError(null);
                  if (!file) return setCsv(null);
                  if (file.size > EQUIPMENT_IMPORT_MAX_CHARS * 2) {
                    setCsv(null);
                    return setError('El archivo es demasiado grande. Divídelo en partes de hasta 500 equipos.');
                  }
                  setCsv({ name: file.name, text: await file.text() });
                }}
              />
            </label>
            <label className="member-import-check">
              <input
                type="checkbox"
                checked={createMissingCompanies}
                disabled={disabled}
                onChange={event => {
                  setCreateMissing(event.target.checked);
                  setPreview(null);
                }}
              />
              Crear las empresas que falten
            </label>
            <button type="button" className="primary" disabled={disabled || !csv} onClick={() => void call('preview')}>
              <FileUp size={15} aria-hidden="true" />
              {working ? 'Revisando…' : 'Revisar archivo'}
            </button>
          </div>
          {error && (
            <p role="alert" className="member-import-error">
              {error}
            </p>
          )}
          {preview && <PreviewView preview={preview} disabled={disabled} onApply={() => void call('apply')} />}
        </>
      )}
    </section>
  );
}

function PreviewView({
  preview,
  disabled,
  onApply,
}: {
  preview: EquipmentImportPreview;
  disabled: boolean;
  onApply: () => void;
}) {
  const { summary } = preview;
  if (preview.fileProblems.length)
    return (
      <div className="member-import-problems" role="alert">
        <p>
          <AlertTriangle size={16} aria-hidden="true" />
          No se pudo leer el archivo:
        </p>
        <ul>
          {preview.fileProblems.map(problem => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      </div>
    );
  return (
    <div className="member-import-preview">
      <p className="member-import-summary" role="status">
        {summary.total - summary.withProblems} de {summary.total} filas listas · {summary.newEquipment} equipos nuevos
        {summary.assigned ? ` (${summary.assigned} con usuario)` : ''} · {summary.existing} ya en el inventario
        {summary.newCompanies.length ? ` · empresas nuevas: ${summary.newCompanies.join(', ')}` : ''}
      </p>
      {preview.ignoredColumns.length > 0 && (
        <p className="member-import-note">Columnas que no se usan: {preview.ignoredColumns.join(', ')}.</p>
      )}
      <div className="member-import-table-wrap">
        <table className="member-import-table">
          <caption className="sr-only">Revisión del archivo, fila por fila</caption>
          <thead>
            <tr>
              <th scope="col">Línea</th>
              <th scope="col">Equipo</th>
              <th scope="col">Empresa</th>
              <th scope="col">Usuario</th>
              <th scope="col">Resultado</th>
            </tr>
          </thead>
          <tbody>
            {preview.rows.map(row => (
              <tr key={row.line} className={row.problems.length ? 'has-problems' : undefined}>
                <td>{row.line}</td>
                <td>
                  <strong>{row.assetTag || '—'}</strong>
                  <small>
                    {[
                      row.kind ? equipmentKindLabel(row.kind) : null,
                      row.model || null,
                      row.serial ? `Serie ${row.serial}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                </td>
                <td>{row.company || '—'}</td>
                <td>
                  {row.assigneeName ? <strong>{row.assigneeName}</strong> : null}
                  <small>{row.assigneeEmail || 'Sin asignar'}</small>
                </td>
                <td>
                  {row.problems.length ? (
                    <ul className="member-import-row-problems">
                      {row.problems.map(problem => (
                        <li key={problem}>{problem}</li>
                      ))}
                    </ul>
                  ) : (
                    <span className="member-import-ok">Lista{row.notes.length ? `. ${row.notes.join(' ')}` : ''}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {equipmentImportReady(preview) ? (
        <div className="member-import-actions">
          <button type="button" className="primary" disabled={disabled || !summary.newEquipment} onClick={onApply}>
            {summary.newEquipment ? `Importar ${summary.newEquipment} equipos` : 'No hay equipos nuevos'}
          </button>
          <p className="member-import-note">Se guardan todos juntos o ninguno.</p>
        </div>
      ) : (
        <div className="member-import-actions">
          <p className="member-import-note">
            {summary.withProblems === 1 ? 'Hay 1 fila' : `Hay ${summary.withProblems} filas`} con problemas. Corrígelas
            en la planilla y vuelve a cargar el archivo: no se guarda ningún equipo mientras haya problemas.
          </p>
          <button
            type="button"
            className="secondary"
            onClick={() => downloadCsv('daybook-problemas-equipos.csv', equipmentProblemsCsv(preview))}
          >
            <Download size={15} aria-hidden="true" />
            Descargar problemas (CSV)
          </button>
        </div>
      )}
    </div>
  );
}
