import { z } from 'zod';
import { requireAccess, requireAdmin } from '@/lib/access';
import { applyEquipmentImport, previewEquipmentImport } from '@/lib/equipment-import';
import { EQUIPMENT_IMPORT_MAX_CHARS } from '@/lib/equipment-import-model';
import { consumeRateLimit, RATE_RULES } from '@/lib/rate-limit';
import { handle, json, parseBody } from '@/lib/server';

/** Up to 500 rows in one transaction. */
export const maxDuration = 60;

const importSchema = z
  .object({
    mode: z.enum(['preview', 'apply']),
    csv: z
      .string()
      .max(EQUIPMENT_IMPORT_MAX_CHARS, 'El archivo es demasiado grande. Divídelo en partes de hasta 500 equipos.'),
    createMissingCompanies: z.boolean(),
  })
  .strict();

/**
 * Bulk import of the equipment inventory from a spreadsheet. «preview» writes nothing; «apply» creates everything or
 * nothing (409 with the fresh preview when a row stopped passing). Administrators only.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const access = requireAdmin(await requireAccess(request));
    await consumeRateLimit(access, RATE_RULES.memberImport);
    const body = await parseBody(request, importSchema, EQUIPMENT_IMPORT_MAX_CHARS + 50_000);
    const input = { csv: body.csv, createMissingCompanies: body.createMissingCompanies };
    if (body.mode === 'preview') return json(await previewEquipmentImport(access, input));
    const result = await applyEquipmentImport(access, input);
    if ('blocked' in result)
      return json(
        {
          error: 'El archivo tiene filas con problemas. Revísalo de nuevo antes de importar.',
          preview: result.blocked,
        },
        409,
      );
    return json(result, 201);
  });
}
