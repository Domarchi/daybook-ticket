# Ventana de producción: migración 0023

Pasos para aplicar la 0023 (categoría, cargo y área del usuario, F1). Esta lista está preparada para revisión: **no
se ejecuta nada sin la orden expresa de la persona responsable.**

El detalle técnico de la migración y del operador está en
[EVOLUTION_RELEASE_OPERATOR.md](EVOLUTION_RELEASE_OPERATOR.md#0023-categoría-cargo-y-área-del-usuario-f1). No usar el
migrador genérico ni SQL manual de escritura sobre producción.

## Qué cambia y qué no

| | 0023 |
| --- | --- |
| Efecto | tabla nueva y vacía `memberAreas` con dos índices; en `members`, `userTier` (`'normal'` por defecto), `jobTitle` y `areaId`, más tres restricciones `NOT VALID`; `securityAudit.detailJson` nula |
| Datos | ninguna fila cambia: todas las personas quedan en `normal`, sin cargo ni área; `members` no se reescribe |
| Bloqueos | el operador bloquea todas las tablas públicas en `SHARE ROW EXCLUSIVE` (las escrituras de la app esperan unos segundos) y el `ALTER TABLE members` toma `ACCESS EXCLUSIVE` un instante |
| Riesgo propio | una lectura larga sobre `members` agota el `lock_timeout` de 3 s (`55P03`) y la ventana se revierte entera |
| Sin la migración | el código de F1 **no funciona**: lee las columnas nuevas en cada petición |
| Con la migración y sin F1 | `main` funciona igual: no lee las columnas nuevas |

**Orden obligatorio:**

1. fusionar este PR de infraestructura (el operador admite `--through=0023`);
2. migrar;
3. auditar;
4. recién entonces, fusionar F1 (PR #162).

Mientras tanto:
- **Despliegue automático:** desactivar el de `main` en Vercel, o correr la auditoría del paso 5 justo antes del merge
  de F1.
- **Vistas previas:** confirmar que los despliegues de vista previa no usan la base de producción. El de la rama de
  F1 fallaría en todas las rutas contra una base sin 0023.

0023 requiere 0022 aplicada antes, porque el operador migra un prefijo contiguo. Si 0022 todavía no está en
producción, ver las dos opciones del paso 4.

## Antes de la ventana

- [ ] **Orden expresa** de la persona responsable, con fecha y hora. Fuera del horario de mayor uso.
- [ ] **CI en verde** en el PR de infraestructura, incluidos los trabajos `database` (corre
  `check-evolution-0023-database.mjs`) y `recover-fictitious-workspace`.
- [ ] **Producción sana:** `https://daybook-ticket.vercel.app/api/health?deep=1` responde `status ok` y `database ok`.
- [ ] **Sin despliegues en curso** ni otra sesión migrando. Un solo proceso por vez.
- [ ] **Entorno privado:** `DATABASE_URL` y `DIRECT_DATABASE_URL` existen solo en el entorno del proceso autorizado.
  Node 24 y checkout limpio en `main`, al SHA que ya incluye este PR. Sin instalar ni actualizar dependencias.
- [ ] **`prod-run.sh` privado** admite `--through=0023`. Esa copia no está en Git: **la actualiza el coordinador.**

## Paso 1. Ensayo local desde 0021, con miles de personas

Se hace en un PostgreSQL 17 desechable, con el operador real. El script crea su propia base `daybook_ticket`, la
migra a 0021 y carga 5.000 personas ficticias en dos espacios. Al terminar, borra la base.

```sh
docker run --rm -d --name daybook-ensayo-0023 -e POSTGRES_PASSWORD=ensayo -p 127.0.0.1:55432:5432 postgres:17
until docker exec daybook-ensayo-0023 pg_isready -U postgres >/dev/null 2>&1; do sleep 1; done
DAYBOOK_LOCAL_REHEARSAL=0023 DAYBOOK_REHEARSAL_PEOPLE=5000 \
DATABASE_URL='postgresql://postgres:ensayo@127.0.0.1:55432/postgres?sslmode=disable' \
node --import tsx scripts/check-evolution-0023-database.mjs
docker rm -f daybook-ensayo-0023
```

Debe terminar con una línea `{"result":"PASS","rehearsal":"0023",…}`. Esa línea trae `blockedMs` (la espera ante el
bloqueo, unos 3 s) y `apply0022Ms` y `apply0023Ms` (la duración de cada aplicación). Anotar los tres valores.

El script comprueba:
- que la auditoría desde 0021 muestra 0022 y 0023 pendientes;
- que, con una lectura abierta sobre `members`, `--through=0023` falla con `55P03` tras unos 3 s y también deja 0022
  sin aplicar (el diario queda en 22 filas);
- que la simulación no deja ni tablas ni columnas;
- que 0022 se aplica sola y después 0023, y que la auditoría posterior da `already_applied_no_changes`;
- que el `relfilenode` de `members` y de `securityAudit` no cambia, es decir, que no hubo reescritura;
- que las tres restricciones quedan con `convalidated=false` y que ninguna persona tiene otra categoría, cargo o área;
- que las escrituras nuevas se rechazan: un área de otro espacio (`23503`), una categoría inventada o un cargo de 161
  caracteres (`23514`) y un nombre de área repetido (`23505`);
- que la auditoría detecta un `VALIDATE` hecho a mano, una FK borrada o cambiada, un índice cambiado, una restricción
  de más y un valor por defecto cambiado, y que vuelve a `PASS` al deshacerlos.

Si falla con `evolution_constraint_definition_mismatch` o `evolution_index_definition_mismatch`, el script imprime lo
que muestra PostgreSQL. **No aplicar en producción hasta corregir el catálogo del operador en un PR revisado.**

Que el código de `main` funciona contra el esquema migrado lo demuestra el CI del PR: los trabajos de base y de
recuperación migran desde cero hasta 0023 y corren las pruebas de `main`.

## Paso 2. Bloqueos: `lock_timeout` de 3 s

El operador fija `lock_timeout='3s'`, `statement_timeout='45s'` y, en PostgreSQL 17, `transaction_timeout='180s'`. No
se cambian. Si una transacción de la app tiene `members` en uso, la ventana falla con `55P03` en lugar de esperar, y
no cambia nada.

Justo antes del paso 4, revisar en la consola de Neon (solo lectura) que no haya transacciones largas:

```sql
SELECT pid, state, wait_event_type, now() - xact_start AS duracion
  FROM pg_stat_activity
 WHERE datname = 'daybook_ticket' AND xact_start IS NOT NULL AND now() - xact_start > interval '2 seconds';
```

Si devuelve filas, esperar a que terminen. **No cancelar sesiones de la app** para hacer lugar.

## Paso 3. Respaldo de Neon

- [ ] **Anotar la hora UTC** justo antes del paso 4. Es el punto de restauración de Neon y debe quedar dentro de la
  retención disponible. Opcional: crear una rama de Neon desde ese instante (`antes-0023-AAAAMMDD`).
- [ ] **Respaldo nuevo y verificado** según [AUTOMATIC_BACKUPS.md](AUTOMATIC_BACKUPS.md), con copia fuera del
  computador.
- [ ] **Despliegue actual de Vercel anotado.** Volver a él no exige revertir 0023.

## Paso 4. Aplicar

Cada modo exige su propio `--through` y sus confirmaciones exactas. Con `prod-run.sh`, usar el prefijo
correspondiente.

### Opción A (recomendada): 0022 sola y después 0023

Primero se sigue [VENTANA_0022.md](VENTANA_0022.md) completa: auditoría, simulación, aplicación y auditoría posterior
con `--through=0022`. Después:

```sh
node scripts/migrate-evolution-production.mjs --audit --through=0023
# PASS, con 0023 como única pendiente.

DAYBOOK_PRODUCTION_MIGRATION_CONFIRM_TARGET='daybook-ticket:ep-dawn-moon-bbwpjcrp.c-15.us-east-1.aws.neon.tech/daybook_ticket:through-0023' \
node scripts/migrate-evolution-production.mjs --dry-run --through=0023
# PASS (would_apply), sin dejar nada. Si falla, no aplicar.

DAYBOOK_PRODUCTION_MIGRATION_CONFIRM_TARGET='daybook-ticket:ep-dawn-moon-bbwpjcrp.c-15.us-east-1.aws.neon.tech/daybook_ticket:through-0023' \
DAYBOOK_PRODUCTION_MIGRATION_ALLOW_APPLY='evolution-through-0023' \
node scripts/migrate-evolution-production.mjs --apply --through=0023
```

- **Ventajas:**
  - dos transacciones cortas, con menos tiempo de bloqueo cada una;
  - si 0023 falla, 0022 queda aplicada, y eso es compatible con `main`;
  - un error queda atribuido a una sola migración.
- **Riesgos:**
  - son dos ventanas o dos pasos, con más comandos;
  - entre ambas, `main` funciona con 0022, como ya fue revisado.

### Opción B: ambas con `--through=0023`

```sh
node scripts/migrate-evolution-production.mjs --audit --through=0023
# PASS, con 0022 y 0023 pendientes.

DAYBOOK_PRODUCTION_MIGRATION_CONFIRM_TARGET='daybook-ticket:ep-dawn-moon-bbwpjcrp.c-15.us-east-1.aws.neon.tech/daybook_ticket:through-0023' \
node scripts/migrate-evolution-production.mjs --dry-run --through=0023

DAYBOOK_PRODUCTION_MIGRATION_CONFIRM_TARGET='daybook-ticket:ep-dawn-moon-bbwpjcrp.c-15.us-east-1.aws.neon.tech/daybook_ticket:through-0023' \
DAYBOOK_PRODUCTION_MIGRATION_ALLOW_APPLY='evolution-through-0023' \
node scripts/migrate-evolution-production.mjs --apply --through=0023
```

- **Ventaja:** una sola ventana y una sola transacción.
- **Riesgos:**
  - una falla de 0023, por ejemplo `55P03`, revierte también 0022;
  - las tablas quedan bloqueadas durante ambas migraciones;
  - un error no dice cuál de las dos migraciones lo causó sin volver a auditar.

### En cualquiera de las dos

Si la respuesta del `COMMIT` se pierde (`commit_outcome_unknown`): **no reintentar**. Detener todo y auditar el mismo
prefijo con una conexión nueva.

## Paso 5. Auditoría antes del merge de F1

```sh
node scripts/migrate-evolution-production.mjs --audit --through=0023
```

Debe dar `PASS` con `already_applied_no_changes`. Esta auditoría comprueba también:
- las tres restricciones con su definición exacta y `convalidated=false`;
- el catálogo completo de `memberAreas`;
- las columnas nuevas, con su tipo y su valor por defecto.

Además:
- [ ] **Salud:** `/api/health?deep=1` responde `status ok` y `database ok`; `/login` responde 200.
- [ ] **Registros de Vercel** sin errores nuevos.
- [ ] **Justo antes del merge de F1**, repetir la auditoría si pasó tiempo o si el despliegue automático sigue
  activo. Solo con `PASS` se hace el merge.

## Paso 6. Después del merge de F1: prueba de humo

Con el despliegue de F1 ya en producción:

- [ ] **Ingreso:** `/login` responde 200, y se entra con una cuenta de administración y con una de cliente.
- [ ] **`/api/workspace` como cliente:** la respuesta no incluye `userTier` en ningún lugar. Se puede revisar en el
  navegador, en Herramientas de desarrollo › Red, o con la sesión de la cuenta de cliente de prueba:

  > **Corregido después de la ventana (F2 r3, revisión op-0024 I-1).** Esta ventana ya se ejecutó. El bloque original
  > usaba `-b <archivo>` con la cookie pegada como `nombre=valor`, y curl ignora ese formato: la petición salía sin
  > sesión, falla que es segura porque no imprimía «respuesta válida». Se corrige aquí porque este bloque se copia.
  > La forma de obtener la cookie sin exponerla está en [VENTANA_0024.md](VENTANA_0024.md#paso-7-después-del-merge-de-f2-prueba-de-humo).

  La cookie se envía con `-H @archivo`, lo que exige curl 7.55 o posterior. El archivo tiene permisos 600 y una sola
  línea, `Cookie: __Secure-daybook.session_token=<valor>`. El valor se lee con `read -rs`, así que no queda en la línea de
  comandos, en el historial ni en `ps`. La respuesta va en un `mktemp -d` con permisos 700, que se borra al terminar.

  ```sh
  install -m 600 /dev/null ~/.cookie-cliente-0023
  ( IFS= read -rs -p 'Valor de __Secure-daybook.session_token: ' valor; echo
    printf 'Cookie: __Secure-daybook.session_token=%s\n' "$valor" > ~/.cookie-cliente-0023 )
  ( out=$(mktemp -d) && chmod 700 "$out" && trap 'rm -rf "$out"' EXIT
    code=$(curl -s -o "$out/ws.json" -w '%{http_code}' -H @"$HOME/.cookie-cliente-0023" \
      https://daybook-ticket.vercel.app/api/workspace)
    test "$code" = 200 && grep -q '"viewer"' "$out/ws.json" && echo "respuesta válida"
    grep -c '"userTier"' "$out/ws.json"   # Debe imprimir 0; solo vale si antes imprimió «respuesta válida».
  )
  rm -f ~/.cookie-cliente-0023   # y cerrar sesión en el navegador
  ```

  La cookie vive solo en ese archivo temporal; no se guarda ni se comparte.
- [ ] **Crear un área:** como administración, en el espacio de Servicios Daybook (del dueño, nunca en el de un
  cliente), crear «Área de prueba 0023» y comprobar que aparece.
  Después, archivarla. No hay borrado de áreas, así que queda archivada.
- [ ] **Salud y registros** de Vercel sin errores nuevos durante la primera hora.

## Paso 7. Reversión y sus límites

**No hay migración inversa:**
- no se borran columnas, tablas ni restricciones;
- no se edita el diario.

El operador no revierte una migración aplicada.

| Momento | Qué hacer | Límites |
| --- | --- | --- |
| Falla la auditoría o la simulación | No aplicar. Nada cambió. | Revisar el código de error; no editar SQL ni el diario. |
| Falla la aplicación con un error claro | La transacción se revirtió entera. Anotar el código y no reintentar a ciegas. | Con la opción B, 0022 también quedó sin aplicar. |
| `commit_outcome_unknown` | Detener todo y auditar el mismo prefijo con una conexión nueva antes de cualquier acción. | Un `ROLLBACK` posterior no prueba que no se confirmó. |
| Problema después de migrar y antes de F1 | No revertir 0023: `main` la tolera. Basta con no fusionar F1. | Los respaldos de antes de la migración no se restauran con `main` («Schema version mismatch: members», sin escribir nada). Para restaurar en este intervalo, usar un respaldo hecho después de migrar, o esperar a F1. |
| Problema después del merge de F1 | Volver al despliegue anterior de Vercel (`main` sin F1). | Ver los límites de abajo. |
| Último recurso | Restaurar Neon al punto anotado en el paso 3. | Pierde todo lo escrito después. Es un procedimiento aparte, con su propia autorización. |

**Límites de volver al código anterior después de F1** (m-3 de la revisión):
- **Borrado de personas:** el código anterior no limpia ni el cargo ni el área. Si se borra una persona en ese
  intervalo, hay que limpiarlos después con el código de F1.
- **Respaldos del código anterior:** no traen `memberAreas`, pero sí `members.areaId`. Si ya hay áreas asignadas,
  restaurarlos falla por la FK (`23503`).
- **Categoría, cargo y área:** el código anterior no los muestra ni los edita, pero sí los conserva.

## Respaldos

- **Antes del merge de F1:** los respaldos por espacio de `main` hechos después de migrar traen las columnas nuevas,
  pero no `memberAreas`, que sigue vacía. F1 los acepta, porque reconoce el perfil sin áreas.
- **Desde F1:** `memberAreas` entra en el respaldo, antes que `members`, y en la exportación del negocio. Los
  respaldos de antes de 0023 se restauran con sus valores por defecto.
