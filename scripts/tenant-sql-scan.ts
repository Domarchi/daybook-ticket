/**
 * F0b — Chequeo estático de SQL sin "ownerId" (prueba 13 de la auditoría). Sin base de datos.
 *
 * Heurística documentada (no es un parser SQL; ver docs/AISLAMIENTO.md):
 * 1. Recorre los literales de texto ('…', "…" y `…`) de lib/**\/*.{ts,tsx} y app/**\/*.{ts,tsx} (sin pruebas ni
 *    .d.ts), sin comentarios.
 *    En las plantillas, cada `${…}` queda como una marca opaca `⟦n⟧`; su contenido no cuenta como SQL.
 * 2. Un literal es una sentencia si, tras espacios y paréntesis, empieza por SELECT, WITH, UPDATE, DELETE o INSERT.
 *    El SQL armado por concatenación de varios literales solo se ve en la parte que empieza la sentencia.
 * 3. Tablas con inquilino: las de db/schema.ts y db/auth-schema.ts que declaran la columna `ownerId` (ownerTables).
 * 4. Una sentencia LEE una tabla con inquilino si la nombra tras FROM o JOIN. Debe tener al menos un filtro de
 *    alcance en cualquier parte del texto: `"ownerId"` (o `"organizationId"`, 1:1 con ownerId) comparado con un
 *    parámetro `$n`, `$⟦n⟧`, `ANY($n…)`, `IN ($n…)` o una marca `⟦n⟧` (en cualquier orden); o una marca cuya
 *    expresión sea el `.sql` de un ámbito reconocido (SCOPE_HELPERS o sus alias importados), siempre que TODAS las
 *    asignaciones de ese nombre en el archivo llamen a uno y nunca se asigne su `.sql`; o una marca `${nombre}` cuyas
 *    definiciones en el mismo archivo (texto, arreglo u `otro.join(…)`) cumplan TODAS lo anterior (`every`: una sola
 *    definición sin filtro, o de otra forma, como un ternario, invalida el nombre en todo el archivo).
 *    `a."ownerId"=b."ownerId"` solo une tablas y no cuenta; `"ownerId"<>$1` tampoco.
 * 5. Cada `UPDATE <tabla>` y `DELETE FROM <tabla>` sobre una tabla con inquilino (también dentro de un WITH) debe tener
 *    ese filtro en su propio WHERE: el de profundidad 0 del tramo que va desde la palabra hasta el paréntesis que lo
 *    cierra (o el fin del texto), sin contar sus subconsultas `(SELECT …)`, y con el alias de la tabla destino (o su
 *    nombre, si no tiene alias) o sin alias. Así un `UPDATE … WHERE id=$1` (hallazgo M-1) falla aunque el SELECT
 *    previo estuviera acotado, y no valen una subconsulta en el SET, `WHERE id IN (SELECT … WHERE "ownerId"=$1)` ni
 *    `UPDATE x … FROM y WHERE y."ownerId"=$1`.
 * 6. Un INSERT solo se revisa por lo que LEE (INSERT … SELECT … FROM); su lista de columnas no cuenta como filtro.
 * Lo que no detecta: SQL dentro de `${…}`, sentencias armadas uniendo arreglos, filtros condicionales
 * (`${cond ? 'AND "ownerId"=$2' : ''}` es opaco y no cuenta), y una JOIN sin ownerId dentro de una sentencia que sí
 * filtra por otra tabla (el filtro se exige por sentencia, no por tabla). Tampoco de dónde sale el valor ni cómo se
 * combina (`… OR "ownerId"=$2`, `"ownerId"=$1 OR TRUE`), los nombres con esquema (`public.tickets`, `UPDATE ONLY`),
 * un parámetro de función o una desestructuración con el nombre de un ámbito, ni lo que se agrega con `where +=`.
 * En una escritura que se acota con `${x.sql}` de un ámbito reconocido no se comprueba el alias (lo fija el ámbito).
 */

export interface SqlLiteral {
  /** Texto del literal; en plantillas cada `${…}` queda como `⟦n⟧`. */
  text: string;
  /** Expresiones de cada `${…}`, por índice n. */
  expressions: string[];
  /** Línea (1-based) donde empieza el literal. */
  line: number;
  /** Índice del carácter que sigue al literal (para mirar los argumentos que vienen después). */
  end: number;
}

export interface SqlFinding {
  file: string;
  line: number;
  /** `read` (lectura sin filtro), `update` o `delete` (escritura sin filtro en su WHERE). */
  kind: 'read' | 'update' | 'delete';
  table: string;
  /** Sentencia normalizada (espacios colapsados), para identificarla en la lista de excepciones. */
  sql: string;
}

/** Tablas con columna "ownerId" de los esquemas dados (db/schema.ts y db/auth-schema.ts), leídas de su texto. */
export function ownerTables(...schemaSources: string[]): Set<string> {
  const tables = new Set<string>();
  for (const schemaSource of schemaSources) {
    const starts = [...schemaSource.matchAll(/pgTable\(\s*'([A-Za-z0-9_]+)'/g)];
    starts.forEach((match, index) => {
      const body = schemaSource.slice(match.index, starts[index + 1]?.index ?? schemaSource.length);
      if (/\bownerId:\s*text\('ownerId'\)/.test(body)) tables.add(match[1]);
    });
  }
  return tables;
}

/** Literales de texto de un archivo TypeScript, sin comentarios. */
export function stringLiterals(source: string): SqlLiteral[] {
  const literals: SqlLiteral[] = [];
  let index = 0;
  const lineAt = (position: number) => source.slice(0, position).split('\n').length;

  function readQuoted(quote: string): number {
    // index points at the opening quote; returns the position after the closing one.
    let position = index + 1;
    while (position < source.length && source[position] !== quote) {
      if (source[position] === '\\') position++;
      position++;
    }
    return position + 1;
  }

  /** Reads a template starting at `start` (the backtick). Returns [end, text, expressions]. */
  function readTemplate(start: number): [number, string, string[]] {
    let position = start + 1,
      text = '';
    const expressions: string[] = [];
    while (position < source.length && source[position] !== '`') {
      if (source[position] === '\\') {
        text += source.slice(position, position + 2);
        position += 2;
      } else if (source[position] === '$' && source[position + 1] === '{') {
        const close = skipExpression(position + 2);
        text += `⟦${expressions.length}⟧`;
        expressions.push(source.slice(position + 2, close));
        position = close + 1;
      } else text += source[position++];
    }
    return [position + 1, text, expressions];
  }

  /** From inside `${`, returns the index of the matching `}`; nested strings and templates are skipped. */
  function skipExpression(start: number): number {
    let position = start,
      depth = 0;
    while (position < source.length) {
      const char = source[position];
      if (char === "'" || char === '"') {
        let cursor = position + 1;
        while (cursor < source.length && source[cursor] !== char) {
          if (source[cursor] === '\\') cursor++;
          cursor++;
        }
        position = cursor + 1;
      } else if (char === '`') position = readTemplate(position)[0];
      else if (char === '{') {
        depth++;
        position++;
      } else if (char === '}') {
        if (depth === 0) return position;
        depth--;
        position++;
      } else position++;
    }
    return position;
  }

  while (index < source.length) {
    const char = source[index],
      next = source[index + 1];
    if (char === '/' && next === '/') {
      const end = source.indexOf('\n', index);
      index = end < 0 ? source.length : end;
    } else if (char === '/' && next === '*') {
      const end = source.indexOf('*/', index + 2);
      index = end < 0 ? source.length : end + 2;
    } else if (char === "'" || char === '"') {
      const end = readQuoted(char);
      literals.push({ text: unescape(source.slice(index + 1, end - 1)), expressions: [], line: lineAt(index), end });
      index = end;
    } else if (char === '`') {
      const [end, text, expressions] = readTemplate(index);
      literals.push({ text, expressions, line: lineAt(index), end });
      index = end;
    } else if (char === '/' && /(?:[=(,:;!&|?{}[\n]|\breturn)\s*$/.test(source.slice(Math.max(0, index - 20), index))) {
      // A regular expression literal (after an operator or opening token): skip it so its quotes do not count.
      let position = index + 1,
        inClass = false;
      while (position < source.length && source[position] !== '\n') {
        if (source[position] === '\\') position++;
        else if (source[position] === '[') inClass = true;
        else if (source[position] === ']') inClass = false;
        else if (source[position] === '/' && !inClass) break;
        position++;
      }
      index = position + 1;
    } else index++;
  }
  return literals;
}

const unescape = (text: string) => text.replace(/\\(["'\\])/g, '$1');

const STATEMENT = /^[\s(]*(SELECT|WITH|UPDATE|DELETE|INSERT)\b/i;
/**
 * `"ownerId"` or `"organizationId"` (1:1 with ownerId: organizations_owner is unique), optionally qualified by
 * `alias.` or `"table".` (the qualifier is part of the match, so a write can check it is its own target).
 */
const TENANT = String.raw`(?:(?:\b[A-Za-z_][A-Za-z0-9_]*|"[A-Za-z0-9_]+")\.)?"(?:ownerId|organizationId)"`;
/** A bound value: `$1`, `$⟦n⟧` (a computed placeholder number) or `⟦n⟧` (an interpolated bind). */
const VALUE = String.raw`(?:\$\d+|\$?⟦\d+⟧)`;
const OWNER_FILTER = new RegExp(
  [
    String.raw`${TENANT}\s*(?:=|IS NOT DISTINCT FROM)\s*(?:${VALUE}|ANY\s*\(\s*${VALUE})`,
    String.raw`${TENANT}\s+IN\s*\(\s*${VALUE}`,
    String.raw`${VALUE}(?:::text)?\s*=\s*${TENANT}`,
  ].join('|'),
  'i',
);
const OWNER_FILTERS = new RegExp(OWNER_FILTER.source, 'gi');
const QUALIFIER = /(?:\b([A-Za-z_][A-Za-z0-9_]*)|"([A-Za-z0-9_]+)")\.\s*"(?:ownerId|organizationId)"/i;

/**
 * Which qualifier a filter may carry. Reads accept any (undefined). A write accepts only its target's alias (or its
 * name, without an alias) or none: `UPDATE x … FROM y WHERE y."ownerId"=$1` scopes y, not x (I-2, revisión F0b r1).
 */
type Qualifiers = ((qualifier: string | undefined) => boolean) | undefined;

function ownerFilter(text: string, accept: Qualifiers): boolean {
  if (!accept) return OWNER_FILTER.test(text);
  return [...text.matchAll(OWNER_FILTERS)].some(match => {
    const qualified = QUALIFIER.exec(match[0]);
    return accept(qualified ? (qualified[1] ?? qualified[2]) : undefined);
  });
}

export const normalizeSql = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * Recognised scope helpers: they return `{ sql, values }` whose sql already filters by the context ownerId and the
 * client rule (lib/access.ts ticketAccessSql; lib/ticket-read-scope.ts and lib/alerts.ts build on it).
 */
export const SCOPE_HELPERS = ['ticketAccessSql', 'ticketReadScope', 'alertScope'] as const;

/** Every `name = …` (also `let name: T = …`) in `source`: the index where each right-hand side starts. */
function assignments(source: string, name: string): number[] {
  const pattern = new RegExp(String.raw`\b${name}\s*(?::\s*[\w[\]<>]+\s*)?=(?![=>])\s*`, 'g');
  return [...source.matchAll(pattern)].map(match => match.index + match[0].length);
}

/**
 * Identifiers in `source` assigned from a recognised scope helper (or an import alias of one). I-3 (revisión F0b
 * r1): the name counts only if EVERY assignment to it in the file calls a helper and its `.sql` is never assigned,
 * so `const scope = { sql: 'TRUE' }` in a new function of the same file makes every `${scope.sql}` of it unscoped.
 */
export function scopeVariables(source: string): Set<string> {
  const helpers = new Set<string>(SCOPE_HELPERS);
  for (const match of source.matchAll(/\b(\w+)\s+as\s+(\w+)/g)) if (helpers.has(match[1])) helpers.add(match[2]);
  const names = new Set<string>();
  for (const match of source.matchAll(/\b(\w+)\s*=\s*(\w+)\(/g)) if (helpers.has(match[2])) names.add(match[1]);
  for (const name of names) {
    const helperCall = (start: number) => helpers.has(/^(?:await\s+)?(\w+)\(/.exec(source.slice(start))?.[1] ?? '');
    if (!assignments(source, name).every(helperCall) || new RegExp(String.raw`\b${name}\.sql\s*=(?![=>])`).test(source))
      names.delete(name);
  }
  return names;
}

/**
 * The right-hand side of every `name = …` in `source`: the text when it is a string/template literal, an array
 * literal or `other.join(…)`; `null` for anything else (a ternary, a call…), which can never count as scoped. Used to
 * resolve `${where}`-style interpolations to the text that defines them (one file only).
 */
function definitions(source: string, name: string): (string | null)[] {
  return assignments(source, name).map(start => {
    const first = source[start];
    if (first === '`' || first === "'" || first === '"') {
      const literal = stringLiterals(source.slice(start))[0];
      return literal ? literal.text.replace(/⟦(\d+)⟧/g, (_, n) => `\${${literal.expressions[Number(n)]}}`) : null;
    }
    if (first === '[') return source.slice(start, source.indexOf(']', start) + 1);
    const joined = /^(\w+)\.join\(/.exec(source.slice(start));
    return joined ? `\${${joined[1]}}` : null;
  });
}

function hasScope(
  text: string,
  expressions: string[],
  source: string,
  scopes: Set<string>,
  accept: Qualifiers = undefined,
  depth = 0,
): boolean {
  if (ownerFilter(text, accept)) return true;
  if (depth > 3) return false;
  return [...text.matchAll(/⟦(\d+)⟧/g)].some(match =>
    expressionScoped(expressions[Number(match[1])] ?? '', source, scopes, accept, depth),
  );
}

/**
 * Whether an interpolation is a scope: `${x.sql}` of a recognised helper, or `${name}` whose definitions in the file
 * are ALL scoped (I-3: `every`, not `some`; a name without any definition in the file is not scoped).
 */
function expressionScoped(
  raw: string,
  source: string,
  scopes: Set<string>,
  accept: Qualifiers,
  depth: number,
): boolean {
  const expression = raw.trim();
  const scoped = /^(\w+)\.sql$/.exec(expression);
  if (scoped) return scopes.has(scoped[1]);
  if (!/^\w+$/.test(expression)) return false;
  const found = definitions(source, expression);
  return (
    found.length > 0 &&
    found.every(text => {
      if (text === null) return false;
      if (text.startsWith('['))
        return [...text.matchAll(/\b(\w+)\.sql\b/g)].some(match => scopes.has(match[1])) || ownerFilter(text, accept);
      const nested = stringLiterals(`\`${text}\``)[0];
      return nested ? hasScope(nested.text, nested.expressions, source, scopes, accept, depth + 1) : false;
    })
  );
}

/** From `start`, the text up to the parenthesis that closes the enclosing group (or the end). */
function enclosing(text: string, start: number): string {
  let depth = 0;
  for (let position = start; position < text.length; position++) {
    if (text[position] === '(') depth++;
    else if (text[position] === ')') {
      if (depth === 0) return text.slice(start, position);
      depth--;
    }
  }
  return text.slice(start);
}

/**
 * I-2 (revisión F0b r1): the text after the WHERE at parenthesis depth 0 of a write's segment, or null. A WHERE inside
 * a subquery of the SET (or of anything else) is at depth ≥ 1 and is not the write's own WHERE.
 */
function topLevelWhere(segment: string): string | null {
  let depth = 0;
  for (let position = 0; position < segment.length; position++) {
    const char = segment[position];
    if (char === "'") {
      const close = segment.indexOf("'", position + 1);
      position = close < 0 ? segment.length : close;
    } else if (char === '(') depth++;
    else if (char === ')') depth--;
    else if (
      depth === 0 &&
      /^WHERE\b/i.test(segment.slice(position, position + 6)) &&
      !/\w/.test(segment[position - 1] ?? '')
    )
      return segment.slice(position + 5);
  }
  return null;
}

/** `clause` without its parenthesised subqueries: each `(SELECT …)` or `(WITH …)` becomes `()`. */
function withoutSubqueries(clause: string): string {
  const opening = /\(\s*(?:SELECT|WITH)\b/iy;
  let result = '';
  for (let position = 0; position < clause.length; position++) {
    opening.lastIndex = position;
    if (!opening.test(clause)) {
      result += clause[position];
      continue;
    }
    let depth = 0,
      end = position;
    for (; end < clause.length; end++) {
      if (clause[end] === '(') depth++;
      else if (clause[end] === ')' && --depth === 0) break;
    }
    result += '()';
    position = end;
  }
  return result;
}

const tableName = String.raw`(?:"([A-Za-z0-9_]+)"|([A-Za-z_][A-Za-z0-9_]*))`;
/** `UPDATE <table> [[AS] alias]` or `DELETE FROM <table> [[AS] alias]`: groups 1 verb, 2–3 table, 4 alias. */
const WRITE = new RegExp(
  String.raw`\b(UPDATE|DELETE\s+FROM)\s+${tableName}(?:\s+(?:AS\s+)?(?!(?:SET|WHERE|USING|RETURNING|FROM)\b)([A-Za-z_][A-Za-z0-9_]*))?`,
  'gi',
);

/** Statements in one file that touch a table with "ownerId" without a recognised scope filter. */
export function scanSource(file: string, source: string, tables: Set<string>): SqlFinding[] {
  const findings: SqlFinding[] = [];
  const scopes = scopeVariables(source);
  for (const literal of stringLiterals(source)) {
    const statement = STATEMENT.exec(literal.text);
    if (!statement) continue;
    const text = literal.text,
      sql = normalizeSql(text);
    const name = (match: RegExpMatchArray) => match[2] ?? match[3];
    // Writes: each UPDATE/DELETE target needs the filter in its own WHERE: the one at depth 0 of its segment (up to
    // its closing paren), outside subqueries, on the target's alias or name or unqualified (I-2).
    for (const match of text.matchAll(WRITE)) {
      const table = name(match);
      if (!tables.has(table)) continue;
      const target = (match[4] ?? table).toLowerCase();
      const accept = (qualifier: string | undefined) => qualifier === undefined || qualifier.toLowerCase() === target;
      const where = topLevelWhere(enclosing(text, match.index));
      if (where === null || !hasScope(withoutSubqueries(where), literal.expressions, source, scopes, accept))
        findings.push({
          file,
          line: literal.line,
          kind: /^UPDATE/i.test(match[1]) ? 'update' : 'delete',
          table,
          sql,
        });
    }
    // Reads: any FROM/JOIN of a table with "ownerId" needs a scope filter somewhere in the statement. A statement
    // already reported for an unscoped write is not reported again for what it reads.
    if (findings.at(-1)?.sql === sql && findings.at(-1)?.line === literal.line) continue;
    const read = [...text.matchAll(new RegExp(String.raw`\b(FROM|JOIN)\s+${tableName}`, 'gi'))]
      .filter(match => !/DELETE\s+$/i.test(text.slice(Math.max(0, match.index - 10), match.index)))
      .map(name)
      .find(table => tables.has(table));
    if (read && !hasScope(text, literal.expressions, source, scopes))
      findings.push({ file, line: literal.line, kind: 'read', table: read, sql });
  }
  return findings;
}

/** Number of SQL statements (literals that start like one) in `source`: proof that the scan is not empty. */
export function countStatements(source: string): number {
  return stringLiterals(source).filter(literal => STATEMENT.test(literal.text)).length;
}

/** Top-level comma-separated items from `open` (an index at `[` or `(`) to its closing bracket. */
function bracketItems(source: string, open: number): string[] | null {
  const close = source[open] === '[' ? ']' : ')';
  const items: string[] = [];
  let depth = 0,
    current = '',
    position = open + 1;
  while (position < source.length) {
    const char = source[position];
    if (char === "'" || char === '"' || char === '`') {
      const literal = stringLiterals(source.slice(position))[0];
      const length = literal ? literal.end : 1;
      current += source.slice(position, position + length);
      position += length;
      continue;
    }
    if ('([{'.includes(char)) depth++;
    else if (')]}'.includes(char)) {
      if (depth === 0 && char === close) {
        if (current.trim()) items.push(current.trim());
        return items;
      }
      depth--;
    } else if (char === ',' && depth === 0) {
      items.push(current.trim());
      current = '';
      position++;
      continue;
    }
    current += char;
    position++;
  }
  return null;
}

/**
 * Statements whose highest `$n` differs from the number of values bound right after them (`query(sql, [ … ])` or
 * `.prepare(sql).bind( … )`). Only statements with static placeholders and value lists without spreads are checked.
 * PostgreSQL refuses both a missing and an unused parameter, so a mismatch is a bug; it guards edits like M-1.
 */
export function placeholderProblems(file: string, source: string): { checked: number; problems: string[] } {
  const problems: string[] = [];
  let checked = 0;
  for (const literal of stringLiterals(source)) {
    if (!STATEMENT.test(literal.text)) continue;
    if (literal.expressions.some(expression => !/^\s*[A-Z][A-Z0-9_]*\s*$/.test(expression))) continue;
    const after = source.slice(literal.end, literal.end + 400);
    const array = /^\s*,\s*\[/.exec(after),
      bind = /^\s*,?\s*\)\s*\.bind\(/.exec(after);
    const open = array ? literal.end + array[0].length - 1 : bind ? literal.end + bind[0].length - 1 : -1;
    if (open < 0) continue;
    const items = bracketItems(source, open);
    if (!items || items.some(item => item.startsWith('...'))) continue;
    const expected = maxPlaceholder(literal.text);
    checked++;
    if (items.length !== expected)
      problems.push(
        `${file}:${literal.line}: ${items.length} valores para ${expected} parámetros: ${normalizeSql(literal.text).slice(0, 120)}`,
      );
  }
  return { checked, problems };
}

/** One frozen exception: statements of `file` whose normalized SQL starts with `sql`. */
export interface SqlException {
  file: string;
  sql: string;
  /** Cuántas sentencias de ese archivo empiezan así (por omisión 1). */
  count?: number;
  reason: string;
}

/** Problems of the frozen exception list against the real findings: unlisted findings and stale entries. */
export function sqlExceptionProblems(findings: SqlFinding[], exceptions: SqlException[], ceiling: number): string[] {
  const problems: string[] = [];
  const total = exceptions.reduce((sum, item) => sum + (item.count ?? 1), 0);
  if (total > ceiling) problems.push(`Las excepciones crecieron por encima del tope: ${total} > ${ceiling}`);
  else if (total < ceiling) problems.push(`El tope de excepciones tiene holgura: baja el tope a ${total}`);
  for (const item of exceptions)
    if (item.reason.trim().length < 20) problems.push(`Excepción sin motivo suficiente: ${item.file} ${item.sql}`);
  // Longest prefix first, so a specific entry is not consumed by a broader one.
  const remaining = exceptions
    .map(item => ({ ...item, left: item.count ?? 1 }))
    .sort((left, right) => right.sql.length - left.sql.length);
  for (const finding of findings) {
    const match = remaining.find(
      item => item.left > 0 && item.file === finding.file && finding.sql.startsWith(item.sql),
    );
    if (match) match.left--;
    else
      problems.push(
        `SQL sin "ownerId" (${finding.kind} ${finding.table}) en ${finding.file}:${finding.line}: ${finding.sql.slice(0, 160)}`,
      );
  }
  for (const item of remaining)
    if (item.left > 0)
      problems.push(
        `Excepción que ya no ocurre (quítala y baja el tope): ${item.file} ${item.sql} (${item.left} de más)`,
      );
  return problems;
}

/** Max `$n` placeholder of a statement (0 when it has none). */
export function maxPlaceholder(text: string): number {
  return Math.max(0, ...[...text.matchAll(/\$(\d+)/g)].map(match => Number(match[1])));
}
