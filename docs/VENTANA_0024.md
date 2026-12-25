# Ventana de producción: migración 0024

Pasos para aplicar la 0024 (origen de la prioridad y foto del solicitante, F2). Esta lista está preparada para
revisión: **no se ejecuta nada sin la orden expresa de la persona responsable.**

El detalle técnico de la migración y del operador está en
[EVOLUTION_RELEASE_OPERATOR.md](EVOLUTION_RELEASE_OPERATOR.md#0024-origen-de-la-prioridad-y-foto-del-solicitante-f2). No
usar el migrador genérico ni SQL manual de escritura sobre producción.

## Qué cambia y qué no

| | 0024 |
| --- | --- |
| Efecto | en `tickets`, `prioritySource` (`'default'` por defecto) y la foto del solicitante (`requesterTier`, `requesterJobTitle`, `requesterAreaId`, `requesterAreaName`, nulas); en `ticketSlaOutcomes`, `initialPriority` y `finalPriority` (nulas); tres CHECK `NOT VALID` |
| Datos | ninguna fila cambia: todos los tickets quedan en `'default'` y sin foto, y ningún resultado de SLA tiene prioridades; ninguna de las dos tablas se reescribe |
| Bloqueos | el operador bloquea todas las tablas públicas en `SHARE ROW EXCLUSIVE` (las escrituras esperan hasta el `COMMIT`, `blockedMs` del ensayo); desde el primer `ALTER TABLE`, también las lecturas de `tickets` esperan hasta el `COMMIT` (`readBlockedMs`) |
| Riesgo propio | una lectura larga sobre `tickets` o `ticketSlaOutcomes` agota el `lock_timeout` de 3 s (`55P03`) y la ventana se revierte entera; ese intento también pausa la app hasta 3 s |
| Sin la migración | el código de F2 **no funciona**: escribe y lee las columnas nuevas |
| Con la migración y sin F2 | `main` funciona igual: no lee ni escribe las columnas nuevas |

**Orden obligatorio:**

1. fusionar este PR de infraestructura (el operador admite `--through=0024`);
2. ensayar (paso 1);
3. respaldo lógico antes (paso 3);
4. migrar (paso 4);
5. respaldo lógico después (paso 5);
6. auditar justo antes del merge de F2 (paso 6);
7. recién entonces, fusionar F2 (PR #165), y hacer la prueba de humo (paso 7).

0024 requiere 0023 aplicada antes (ya lo está). La auditoría del paso 4 debe mostrar **solo** 0024 como pendiente. Si
muestra otra cosa, detener la ventana.

Mientras tanto:
- **Despliegue automático:** este PR puede desplegarse, porque `main` tolera el esquema con o sin 0024. Lo que no puede
  llegar a producción antes de migrar es F2: no fusionarlo, y correr la auditoría del paso 6 justo antes del merge.
- **Vistas previas:** confirmar que los despliegues de vista previa no usan la base de producción. El de la rama de
  F2 fallaría al crear tickets contra una base sin 0024.

## Antes de la ventana

- [ ] **Orden expresa** de la persona responsable, con fecha y hora. Fuera del horario de mayor uso, y lejos de la
  hora del respaldo automático programado y de la generación del balance mensual (los dos leen `tickets` mucho rato).
- [ ] **CI en verde** en el PR de infraestructura, incluidos los trabajos `database` (corre
  `check-evolution-0024-database.mjs`) y `recover-fictitious-workspace`.
- [ ] **Producción sana:** `https://daybook-ticket.vercel.app/api/health?deep=1` responde `status ok` y `database ok`.
- [ ] **Sin despliegues en curso** ni otra sesión migrando. Un solo proceso por vez.
- [ ] **Entorno privado:** `DATABASE_URL` y `DIRECT_DATABASE_URL` existen solo en el entorno del proceso autorizado.
  Node 24 y checkout limpio en `main`, al SHA que ya incluye este PR. Sin instalar ni actualizar dependencias.
- [ ] **`prod-run.sh` privado** admite `--through=0024`. Esa copia no está en Git: **la actualiza el coordinador.**
- [ ] **Tamaño de producción** (solo lectura, en la consola de Neon): `SELECT count(*) FROM tickets;` y
  `SELECT count(*) FROM "ticketSlaOutcomes";`. Si `tickets` supera la mitad de lo ensayado (40.000), repetir el
  ensayo con `DAYBOOK_REHEARSAL_TICKETS` en el doble de esa cifra.

## Paso 1. Ensayo local desde 0023, con 40.000 tickets

Se hace en un PostgreSQL 17 desechable, con el operador real. El script crea su propia base `daybook_ticket`, la
migra a 0023 y carga 40.000 tickets ficticios en dos espacios, dos mensajes por ticket y un resultado de SLA por cada
ticket resuelto. Al terminar, borra la base.

```sh
docker run --rm -d --name daybook-ensayo-0024 -e POSTGRES_PASSWORD=ensayo -p 127.0.0.1:55432:5432 postgres:17
until docker exec daybook-ensayo-0024 pg_isready -U postgres >/dev/null 2>&1; do sleep 1; done
DAYBOOK_LOCAL_REHEARSAL=0024 DAYBOOK_REHEARSAL_TICKETS=40000 \
DATABASE_URL='postgresql://postgres:ensayo@127.0.0.1:55432/postgres?sslmode=disable' \
node --import tsx scripts/check-evolution-0024-database.mjs
docker rm -f daybook-ensayo-0024
```

Debe terminar con una línea `{"result":"PASS","rehearsal":"0024",…}`. Anotar de esa línea:

- `postgres`: la versión del servidor (debe ser 17.x; el script lo exige);
- `tickets`, `messages` y `outcomes`: lo que se cargó;
- `applyMs`: la duración de la aplicación;
- `blockedMs`: la escritura concurrente más larga durante la aplicación (cuánto esperan las escrituras de la app);
- `readBlockedMs`: la lectura concurrente de `tickets` más larga durante la aplicación;
- `failedAttempt` y `lateFailedAttempt`: lo que cuesta a la app un intento que falla por `lock_timeout` (`waitMs`,
  unos 3 s, y lo que esperaron una escritura y una lectura en ese intento).

El script comprueba:
- que la auditoría desde 0023 muestra solo 0024 pendiente, y que un archivo alterado se detiene con
  `migration_source_hash_mismatch`;
- que `lock_timeout` actúa en todos los caminos, con `55P03` tras unos 3 s y sin dejar nada (diario en 24 filas, sin
  columnas ni CHECK nuevos): `--audit` detrás de un `ACCESS EXCLUSIVE`, `--apply` detrás de una lectura larga de
  `tickets`, `--apply` detrás de una lectura larga de `ticketSlaOutcomes` (las sentencias de `tickets` ya habían
  corrido y también se revierten) y `--dry-run`;
- que una FK, un `VALIDATE`, otro valor por defecto, otro tipo de columna o un índice que aparezcan durante la
  aplicación la abortan antes del `COMMIT`;
- que la simulación no deja nada;
- que la aplicación pasa con un escritor y un lector concurrentes, y que la auditoría posterior da
  `already_applied_no_changes`;
- que el `relfilenode` de `tickets` y de `ticketSlaOutcomes` no cambia, es decir, que no hubo reescritura;
- que los tres CHECK quedan con `convalidated=false` y que ninguna fila quedó rellenada;
- que un `INSERT` como el de `main` sigue funcionando y que las escrituras inválidas se rechazan (`23514`, `23502`);
- que la auditoría detecta un `VALIDATE`, un CHECK ausente, con otra lista o sin `NOT VALID`, otro valor por defecto,
  otro tipo de columna y el archivo alterado, y que vuelve a `PASS` al deshacerlos.

Si falla con `evolution_constraint_definition_mismatch` o `evolution_added_column_schema_mismatch`, el script imprime lo
que muestra PostgreSQL. **No aplicar en producción hasta corregir el catálogo del operador en un PR revisado.**

**Decisión:** con `PASS`, comunicar a la persona responsable `blockedMs` y `readBlockedMs`. Son el tiempo que la app
quedará en pausa. Si alguno supera los 10 s, elegir una hora de muy bajo uso o preguntar antes de seguir.

Que el código de `main` funciona contra el esquema migrado lo demuestra el CI del PR: los trabajos de base y de
recuperación migran desde cero hasta 0024 y corren las pruebas de `main`.

## Paso 2. Bloqueos: `lock_timeout` de 3 s

El operador fija `lock_timeout='3s'`, `statement_timeout='45s'` y, en PostgreSQL 17, `transaction_timeout='180s'`,
justo después del `BEGIN`, en los tres modos. El migrador corre dentro de esa misma transacción. No se cambian. Si
una transacción de la app tiene `tickets` o `ticketSlaOutcomes` en uso, la ventana falla con `55P03` en lugar de
esperar, y no cambia nada.

Justo antes del paso 4, revisar en la consola de Neon (solo lectura) que no haya transacciones largas:

```sql
SELECT pid, state, wait_event_type, now() - xact_start AS duracion
  FROM pg_stat_activity
 WHERE datname = 'daybook_ticket' AND xact_start IS NOT NULL AND now() - xact_start > interval '2 seconds';
```

Si devuelve filas, esperar a que terminen. **No cancelar sesiones de la app** para hacer lugar. Si la aplicación falla
con `55P03`, esperar unos minutos, repetir esta consulta y volver a intentar una sola vez; si falla de nuevo, detener
la ventana y reprogramarla.

## Paso 3. Respaldo lógico ANTES, con copia fuera de Friday

- [ ] **Anotar la hora UTC** justo antes del paso 4. Es el punto de restauración de Neon y debe quedar dentro de la
  retención disponible. Opcional: crear una rama de Neon desde ese instante (`antes-0024-AAAAMMDD`).
- [ ] **Respaldo lógico `.daybook` nuevo y verificado** de Servicios Daybook y de cada espacio con datos, según
  [AUTOMATIC_BACKUPS.md](AUTOMATIC_BACKUPS.md): descargarlo desde el panel (o crearlo con
  `scripts/daybook-backup.mjs create` donde aplique) y comprobarlo con `verify`. La contraseña del respaldo va solo en
  un archivo de entorno privado con permisos 600, nunca en la línea de comandos.

  ```sh
  install -d -m 700 ~/daybook-backups/0024
  # Guardar las descargas como ~/daybook-backups/0024/antes-0024-<espacio>.daybook
  node --env-file="$HOME/.daybook-backup.env" --import tsx scripts/daybook-backup.mjs verify \
    ~/daybook-backups/0024/antes-0024-servicios-daybook.daybook
  # Debe imprimir {"valid":true,...} con la cuenta de tablas, filas y archivos. Anotarla.
  (cd ~/daybook-backups/0024 && sha256sum antes-0024-*.daybook > SHA256SUMS-antes)
  ```

- [ ] **Copia fuera de Friday:** copiar los `.daybook` y `SHA256SUMS-antes` a un lugar fuera de este equipo (la unidad
  externa cifrada o el almacenamiento privado de la persona responsable) y comprobar allí `sha256sum -c
  SHA256SUMS-antes`. Nunca dentro del repositorio.
- [ ] **Despliegue actual de Vercel anotado.** Volver a él no exige revertir 0024.

Estos respaldos de antes **no se pueden restaurar con `main` en la base migrada** («Schema version mismatch: tickets»,
sin escribir nada). Sirven para un destino vacío sin 0024 o, desde F2, en cualquier base. Por eso también se hace el
respaldo del paso 5.

## Paso 4. Aplicar con `--through=0024`

Cada modo exige su propio `--through` y sus confirmaciones exactas. Con `prod-run.sh`, usar el prefijo `0024`.

```sh
node scripts/migrate-evolution-production.mjs --audit --through=0024
# PASS, con 0024_ticket_priority_source como única pendiente.

DAYBOOK_PRODUCTION_MIGRATION_CONFIRM_TARGET='daybook-ticket:ep-dawn-moon-bbwpjcrp.c-15.us-east-1.aws.neon.tech/daybook_ticket:through-0024' \
node scripts/migrate-evolution-production.mjs --dry-run --through=0024
# PASS (would_apply), sin dejar nada. Si falla, no aplicar.

DAYBOOK_PRODUCTION_MIGRATION_CONFIRM_TARGET='daybook-ticket:ep-dawn-moon-bbwpjcrp.c-15.us-east-1.aws.neon.tech/daybook_ticket:through-0024' \
DAYBOOK_PRODUCTION_MIGRATION_ALLOW_APPLY='evolution-through-0024' \
node scripts/migrate-evolution-production.mjs --apply --through=0024
# PASS (applied), con appliedMigrations ["0024_ticket_priority_source"].
```

El `--dry-run` también toma los bloqueos y pausa la app el mismo tiempo que la aplicación: hacerlo dentro de la misma
ventana, justo antes.

Si la respuesta del `COMMIT` se pierde (`commit_outcome_unknown`): **no reintentar**. Detener todo y auditar el mismo
prefijo con una conexión nueva.

## Paso 5. Respaldo lógico DESPUÉS, con copia fuera de Friday

Igual que el paso 3, con el nombre `despues-0024-<espacio>.daybook` y `SHA256SUMS-despues`, también copiado fuera de
Friday y comprobado allí. Este es el respaldo que `main` sí puede restaurar mientras F2 no esté fusionado.

```sh
node scripts/migrate-evolution-production.mjs --audit --through=0024
# PASS, con already_applied_no_changes.
```

## Paso 6. Auditoría justo antes del merge de F2

```sh
node scripts/migrate-evolution-production.mjs --audit --through=0024
```

Debe dar `PASS` con `already_applied_no_changes`. Esta auditoría comprueba también:
- los tres CHECK con su definición exacta y `convalidated=false`;
- las siete columnas nuevas, con su tipo, su nulabilidad y su valor por defecto;
- el diario y el hash de cada migración, de 0000 a 0024.

Además:
- [ ] **Salud:** `/api/health?deep=1` responde `status ok` y `database ok`; `/login` responde 200.
- [ ] **Registros de Vercel** sin errores nuevos desde la migración.
- [ ] **Justo antes del merge de F2**, repetir la auditoría si pasó tiempo o si el despliegue automático sigue
  activo. Solo con `PASS` se hace el merge.

## Paso 7. Después del merge de F2: prueba de humo

Con el despliegue de F2 ya en producción:

- [ ] **Ingreso:** `/login` responde 200, y se entra con una cuenta de administración y con la cuenta de cliente de
  prueba.
- [ ] **`/api/workspace` y la vista de un ticket como cliente:** ninguna de las dos respuestas incluye
  `requesterTier` ni `prioritySource`. Se puede revisar en el navegador, en Herramientas de desarrollo › Red, o con la
  sesión de la cuenta de cliente de prueba. `TICKET` es el número de un ticket propio de esa cuenta:

  ```sh
  # La cookie va en un archivo con permisos 600 (no en -H, que la deja visible en ps).
  install -m 600 /dev/null ~/.cookie-cliente-0024   # pegar dentro la cookie de la cuenta de prueba
  TICKET=123   # un ticket de la cuenta de cliente de prueba
  ws=$(curl -s -o ~/ws-0024.json -w '%{http_code}' -b ~/.cookie-cliente-0024 https://daybook-ticket.vercel.app/api/workspace)
  tk=$(curl -s -o ~/tk-0024.json -w '%{http_code}' -b ~/.cookie-cliente-0024 "https://daybook-ticket.vercel.app/api/tickets/$TICKET/conversation")
  test "$ws" = 200 && grep -q '"viewer"' ~/ws-0024.json && echo "workspace válido"
  test "$tk" = 200 && grep -q '"ticket"' ~/tk-0024.json && grep -q '"messages"' ~/tk-0024.json && echo "ticket válido"
  grep -c -E '"(requesterTier|prioritySource)"' ~/ws-0024.json ~/tk-0024.json   # Debe imprimir 0 en ambos.
  rm -f ~/.cookie-cliente-0024 ~/ws-0024.json ~/tk-0024.json
  ```

  El conteo solo vale si antes se imprimieron «workspace válido» y «ticket válido». La cookie vive solo en ese archivo
  temporal; no se guarda ni se comparte.
- [ ] **Ticket de prueba:** como administración, **en el espacio de Servicios Daybook** (del dueño, nunca en el de un
  cliente), crear un ticket con el asunto «Prueba 0024 — no atender». Comprobar que se crea, que muestra su prioridad
  y su origen («Por categoría» o «Manual»), y después resolverlo.
- [ ] **Salud y registros** de Vercel sin errores nuevos durante la primera hora.

## Paso 8. Reversión y sus límites

**No hay migración inversa:**
- no se borran columnas ni restricciones;
- no se edita el diario.

El operador no revierte una migración aplicada.

| Momento | Qué hacer | Límites |
| --- | --- | --- |
| Falla el ensayo, la auditoría o la simulación | No aplicar. Nada cambió. | Revisar el código de error; no editar SQL ni el diario. |
| Falla la aplicación con un error claro (`55P03`, por ejemplo) | La transacción se revirtió entera. Anotar el código y seguir el paso 2. | No reintentar a ciegas. |
| `commit_outcome_unknown` | Detener todo y auditar el mismo prefijo con una conexión nueva antes de cualquier acción. | Un `ROLLBACK` posterior no prueba que no se confirmó. |
| Problema después de migrar y antes de F2 | No revertir 0024: `main` la tolera. Basta con no fusionar F2. | Los respaldos de antes de la migración no se restauran con `main`; usar el del paso 5, o esperar a F2. |
| Problema después del merge de F2 | Volver al despliegue anterior de Vercel (`main` sin F2), solo con la decisión de la persona responsable. | Ver los límites de abajo. |
| Último recurso | Restaurar Neon al punto anotado en el paso 3. | Pierde todo lo escrito después. Es un procedimiento aparte, con su propia autorización. |

**Límites de volver al código anterior después de F2:**
- **Confidencialidad:** el `PATCH` de tickets de `main` devuelve la fila completa al personal, agentes incluidos
  (`lib/ticket-mutations.ts:373,410`). Con F2, los tickets nuevos ya tienen `requesterTier` y el cargo y el área del
  solicitante, así que el código anterior se los mostraría a los agentes en esa respuesta. Por eso volver atrás es una
  decisión de la persona responsable y debe ser breve.
- **Borrado de personas:** el código anterior no limpia la foto del solicitante en `tickets`. Si se borra una persona
  en ese intervalo, hay que limpiarla después con el código de F2.
- **Prioridad y SLA:** el código anterior no deriva la prioridad ni guarda la inicial y la final del SLA. Los tickets
  creados en ese intervalo quedan con `'default'` y sin foto, y los resultados de SLA, sin prioridades.
- **Respaldos del código anterior:** traen las columnas nuevas y se restauran con cualquiera de los dos códigos.

## Respaldos

- **Antes del merge de F2:** los respaldos por espacio de `main` hechos después de migrar traen las columnas nuevas, con
  `'default'` y NULL, y se restauran con `main` y con F2. Los de antes de la migración solo se restauran con F2.
- **Desde F2:** los respaldos de antes de 0024 se restauran con sus valores por defecto (`'default'` y NULL).
