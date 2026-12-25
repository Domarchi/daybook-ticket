# Aislamiento entre empresas

Daybook Ticket atiende a muchas empresas en una sola base de datos. Este documento fija la regla y la red de pruebas que la vigilan (fase F0). Hoy el aislamiento depende de que cada consulta filtre a mano; la base no lo impone (sin RLS ni claves foráneas compuestas).

## Modelo de inquilino

- **Workspace** (`organizations.id`, con su `ownerId` único) es el **límite de inquilino**: la empresa que compra el producto. Toda tabla de datos lleva `ownerId`, y `organizations_owner` garantiza que un `ownerId` corresponde a un solo workspace.
- **customerCompany** (`customerCompanies`, `members.customerCompanyId`) es una empresa cliente **dentro** de un workspace. Solo restringe a las cuentas `client`: `own` ve sus propios tickets; `manager` ve además todos los de su empresa. `owner`, `admin` y `agent` ven todo su workspace.
- El ámbito sale de la **URL** (`/api/workspaces/<id>/…`, o `daybook` por omisión) y la identidad de la **sesión** (`resolveWorkspaceAccess`, `lib/access.ts`). Nunca del cuerpo, de parámetros ni de cabeceras.
- El operador de plataforma no es un rol de workspace: sin membresía activa no lee contenido.

## Regla para rutas y consultas nuevas

1. Obtén el contexto con `requireAccess` (y el guard de rol que corresponda); usa su `ownerId`, jamás uno recibido.
2. Toda consulta a una tabla con `ownerId` filtra por él, **también** los `UPDATE`/`DELETE` por id, aunque antes haya un `SELECT … FOR UPDATE` acotado (hallazgo M-1 de la auditoría: las 59 sentencias heredadas se corrigieron en F0b y `scripts/tenant-sql-scan.test.ts` impide que vuelvan).
3. Toda lectura de tickets (y de lo que cuelga de ellos: mensajes, adjuntos, eventos, agregados) pasa por `ticketAccessSql`/`ticketReadScope`, `getTicket` o `lockTicket`. No inventes filtros de cliente sueltos: la regla está en un solo lugar (`canAccessTicket` ≡ `ticketAccessSql`).
4. Un id del otro workspace responde igual que uno inexistente (404, o 400 si viene dentro de un cuerpo), sin decir «es de otro».
5. Los ids que llegan en un cuerpo (empresa, miembro, regla) se validan contra el `ownerId` y el `organizationId` del contexto dentro de la misma transacción.
6. Si la ruta debe atenderse por workspace, agrégala a `lib/workspace-route-registry.ts`.

## La red de pruebas

- `scripts/tenant-isolation-manifest.ts` clasifica **cada** `app/api/**/route.ts`: `workspace` (con casos, con motivo `pending` o **parcial**: con casos y además un motivo `pending` para la lógica escrita dentro de la ruta que ningún caso ejecuta), `public`, `tenant-key` (credencial de un solo workspace, como la clave del formulario de registro: no es pública, su clave fija el `ownerId`), `platform-operator`, `control-signed` u `other` (con justificación).
- `scripts/tenant-isolation.test.ts` (en `npm run test:unit`, sin base) falla si una ruta queda sin clasificar, sobra una entrada, una ruta registrada no es `workspace`, un patrón del registro no despacha su propia ruta o un caso nombrado no existe.
- La misma prueba **congela** la lista exacta de rutas `pending` y de rutas fuera de `workspace` (con su clase). Una ruta nueva no puede entrar como `pending`, `public`, `other` ni con una clase nueva sin editar esa lista en el mismo PR. El tope `pendingCeiling` debe ser igual al largo de la lista y **solo puede bajar**: al cubrir una ruta se quita de la lista y se baja el tope. Subirlo exige aprobación explícita del revisor de seguridad.
- `scripts/check-tenant-isolation-database.mjs` (en `DATABASE_CHECKS`; corre **solo** en la base desechable del CI, `assert.ok(databaseCi)`, sin rama QA) siembra dos workspaces con dos customerCompanies cada uno y ejecuta las funciones reales de `lib` con ids cruzados.
- `scripts/tenant-sql-scan.test.ts` (F0b, prueba 13 de la auditoría; en `npm run test:unit`, sin base) revisa cada sentencia SQL de `lib/**/*.{ts,tsx}` y `app/**/*.{ts,tsx}` (rutas, páginas y componentes de servidor; sin pruebas ni declaraciones). Ver «Chequeo estático de SQL».

## Chequeo estático de SQL (F0b)

Heurística, no un parser SQL (`scripts/tenant-sql-scan.ts`):

- **Tablas con inquilino:** las de `db/schema.ts` y `db/auth-schema.ts` que declaran `ownerId` (hoy 77, con `memberAreas` de F1 y `invitations` del esquema de auth; quedan fuera `inboundMailJobFiles`, `userPreferences` y las de identidad global: `authUser`, `authSession`, `twoFactor`…).
- **Archivos:** `lib/**/*.{ts,tsx}` y `app/**/*.{ts,tsx}`, sin `*.test.ts(x)` ni `*.d.ts`. Desde la ronda 2 (I-4) entran las páginas y los componentes de servidor de `app/`, no solo `app/api/**/route.ts`: un panel nuevo que consulte la base desde un `.tsx` se revisa igual. Hoy el único SQL fuera de `lib/` y de las rutas es el de la portada `app/page.tsx` (membresías activas por `userId`, identidad global), que figura como excepción.
- **Sentencias:** literales de texto (`'…'`, `"…"`, `` `…` ``, sin comentarios) que empiezan por `SELECT`, `WITH`, `UPDATE`, `DELETE` o `INSERT`. Cada `${…}` es opaco.
- **Filtro reconocido:** `"ownerId"` (o `"organizationId"`, que es 1:1 con `ownerId` por `organizations_owner`) comparado con `$n`, `ANY($n)`, `IN ($n…)` o un valor interpolado; o un `${x.sql}` cuyo `x` sale de `ticketAccessSql`, `ticketReadScope` o `alertScope`; o un `${where}` definido en el mismo archivo con uno de esos filtros. `a."ownerId"=b."ownerId"` solo une tablas y **no** cuenta; `"ownerId"<>$1` tampoco.
- **Nombres por archivo, con `every`:** `${x.sql}` cuenta solo si **todas** las asignaciones de `x` en el archivo llaman a uno de esos ámbitos y nunca se asigna `x.sql`; `${where}` cuenta solo si **todas** sus definiciones en el archivo están acotadas. Una función nueva con `const where = 'TRUE'` o `const scope = { sql: 'TRUE' }` hace fallar ese nombre en todo el archivo, también en las sentencias que ya estaban bien (I-3 de la revisión F0b r1).
- **Lecturas:** si la sentencia nombra una tabla con inquilino tras `FROM`/`JOIN`, necesita un filtro en algún lugar de su texto.
- **Escrituras:** cada `UPDATE <tabla>` y `DELETE FROM <tabla>` (también dentro de un `WITH`) necesita el filtro en **su propio** `WHERE`: el de profundidad 0 de su tramo, sin contar sus subconsultas, y con el alias de la tabla destino (o su nombre, si no tiene alias) o sin alias. Así un `UPDATE … WHERE id=$1` falla aunque el `SELECT … FOR UPDATE` previo estuviera acotado (M-1), y tampoco valen una subconsulta en el `SET`, `WHERE id IN (SELECT … WHERE "ownerId"=$1)` ni `UPDATE x … FROM y WHERE y."ownerId"=$1` (I-2).
- **No ve:** SQL armado dentro de `${…}` o uniendo arreglos, filtros condicionales (`${cond ? 'AND "ownerId"=$2' : ''}` no cuenta) y una `JOIN` sin `ownerId` dentro de una sentencia que sí filtra por otra tabla (el filtro se exige por sentencia, no por tabla). Tampoco ve de dónde sale el valor ni cómo se combina (`… OR "ownerId"=$2`, `"ownerId"=$1 OR TRUE`: eso solo lo detecta la base), los nombres con esquema (`public.tickets`, `UPDATE ONLY`), un parámetro o una desestructuración con el nombre de un ámbito, ni lo que se agrega con `where +=`. **No es una garantía:** es una red para el caso común (m-1 y m-2, pendientes en F0c).
- **Lista congelada:** `SQL_EXCEPTIONS` en la prueba, con archivo, comienzo de la sentencia, cantidad y motivo. Su tope `SQL_EXCEPTIONS_CEILING` es igual a la suma y **solo puede bajar**: al corregir una sentencia, quítala y baja el tope. Una consulta nueva sin filtro, o una que deja de cumplir, hace fallar la prueba.
- **Cuadre de parámetros:** la misma prueba exige que cada sentencia con valores literales (`query(sql, [ … ])` o `.bind( … )`, sin `...`) tenga tantos valores como su `$n` más alto.
- **Mutaciones en memoria:** quitar `AND "ownerId"=$2` de una lectura real, de una escritura real o quitar `${scope.sql}` de los conteos hace fallar la prueba con esa sentencia; también un informe nuevo sin filtro.

Tras corregir M-1 (59 sentencias: 54 `UPDATE` por id y 5 relecturas por id, ahora con `AND "ownerId"=$n` y el `ownerId` que la función ya tenía), la lista tenía 41 excepciones. Al leer también `db/auth-schema.ts` entraron las 2 sentencias de `acceptInvitation` que buscan y marcan la invitación por su `"tokenHash"` único (`lib/invitations.ts`), y la lista quedó en 43. Al exigir el `WHERE` de nivel 0 con el alias de la tabla destino (I-2) entraron 4 escrituras acotadas solo a través de otra tabla o de una subconsulta: 3 `UPDATE "pushDeliveries" d … FROM "pushSubscriptions" s WHERE … s."ownerId"=$4` (`lib/push.ts`, `lib/push-registration-compat.ts`) y el `DELETE FROM "ticketPresence" WHERE ctid IN (SELECT … WHERE "ownerId"=$1)` (`lib/ticket-presence.ts`). No hay fuga hoy; su filtro propio queda en F0c. Al escanear también `app/**/*.{ts,tsx}` (I-4) entró la portada `app/page.tsx`, que busca las membresías activas de la identidad de la sesión por `userId`. La lista tiene 48 excepciones y el tope es 48. Las demás son por diseño: el ámbito todavía no existe (resolver el workspace por la URL, la clave del formulario, el token de invitación, la ruta firmada del correo entrante, la cuenta fija del Centro de control), es una clave global con comprobación en el código (`operations."operationId"`, `providerId` del proveedor de correo), es la identidad global de una persona (auditoría de MFA, cierre de sesión en todas partes, derecho al olvido) o es una tarea de plataforma que elige qué workspaces atender (ticks internos, respaldo automático, consola del operador).

## Lecturas por espacio fuera del manifiesto: `/login`

La página de ingreso (`app/login/page.tsx`) lee datos de un espacio **sin sesión**: `organizations` (id, `ownerId`, nombre), `settings` (la marca) y `workspaceLogos` (el logo). Es una página, no una ruta de `app/api/**`, así que el manifiesto no la clasifica y `tenant-isolation.test.ts` no la vigila. La protegen estas reglas, todas en `lib/brand-identity.ts` (`loginCompany`) y `lib/login-brand.ts` (`loginBrandShown`, `loginBrand`):

- **Dos únicas puertas.** Por invitación: el espacio sale del `ownerId` de una invitación vigente (`readInvitation`: token de 64 hex, hash, no vencida, no aceptada, miembro `invited`). Por dirección: el id sale de `return_to=/w/<id>` ya saneado (`safeTicketReturnPath`, `workspaceIdFromPath`) y se valida con su patrón antes de consultar.
- **Solo lectura y solo la identidad pública.** Se leen nombre, color, estilo, barra, crédito y logo. Nunca personas, tickets ni cuentas.
- **Se decide antes de leer el logo.** Por dirección, la marca se muestra solo si el espacio es corporativo, un administrador encendió «Mostrar la marca en la página de ingreso» y no es la entrada común (`daybook`). Si no, la respuesta es la misma que para un espacio inexistente y `workspaceLogos` no se consulta. Así el tiempo no revela qué espacios tienen logo y un visitante no puede forzar lecturas de hasta 200 KB.
- **Lo que queda:** la fila de `organizations`/`settings` se lee siempre por dirección (hace falta para decidir). Es una sola consulta por clave, exista o no el espacio, y su resultado no cambia la página cuando la marca está apagada.
- **Pruebas:** `scripts/marca-ingreso-logo.test.ts` (no se consulta `workspaceLogos` cuando la marca no se muestra) y `scripts/marca-ingreso-correos.test.ts` (qué se muestra y que la página solo usa `loginCompany`).

Toda lectura nueva sin sesión de datos por espacio debe pasar por esas funciones o documentarse aquí con su protección.

## Métricas del equipo y balance mensual (F6)

Dos rutas leen agregados de todo el espacio: `metrics/agents` (Métricas del equipo › Período, solo admin y owner) y `metrics/monthly` (pestaña «Mensual» y «Mi desempeño» del agente). En el manifiesto son `workspace(['agent-metrics'])` y `workspace(['monthly-metrics'])`.

**Casos de base** (`scripts/check-tenant-isolation-database.mjs`, cada uno en una transacción que se deshace al final):

- **`agent-metrics`.** Cada espacio tiene un ticket abierto asignado a su agente. El informe del admin de A trae exactamente al equipo de A, y el agente de A carga solo el ticket de A. No aparece ningún marcador ni `ownerId` de B. Una empresa de B en el filtro es 400.
- **`monthly-metrics`.** B tiene una referencia cruzada corrupta sobre `own1` de A: una respuesta y un cambio de estado atribuidos al agente de A, 26 h antes, o sea, otro día de Santiago.
  - **Exactitud.** El balance de A se compara por valor exacto con SQL independiente filtrado solo por el `ownerId` de A (`monthlyExpected`). B leído por su propio admin coincide igual con B y no trae nada de A.
  - **Control positivo.** Cada mes trae exactamente al equipo de A, el mes en curso tiene tickets creados de A y el agente de A tiene al menos un día con actividad.
  - **Permisos.** Para el owner y el admin de A, una persona de B es 400, igual que un id inexistente. El admin de A puede elegir al agente de A y recibe solo esa fila. El agente de A recibe siempre solo su fila: sin `memberId`, pidiendo al admin de A y pidiendo al agente de B. Los clientes de A reciben 403, con o sin `memberId`.
  - `scripts/tenant-isolation.test.ts` exige que el caso conserve esos controles positivos y de permisos.
- **Canario.** `getMonthlyMetrics` está en `CANARY_READS` con `exact`: todo el personal de A recibe su balance exacto (el agente, solo su fila) y los clientes quedan rechazados.

**Excepción a la regla 3.** Las sentencias de `lib/agent-metrics.ts` y `lib/monthly-metrics.ts` no pasan por `ticketAccessSql`. Filtran cada tabla por `"ownerId"=$1` y unen los tickets con el mismo `ownerId`. Es correcto solo porque ningún cliente llega a ellas:

- `metrics/monthly` exige `requireStaff` y `metrics/agents` exige `requireAdmin`, las dos otra vez con el rol releído en la transacción;
- para el personal, `ticketAccessSql` se reduce al `ownerId` más la membresía viva;
- el cliente y el operador reciben 403 antes de cualquier lectura.

Una lectura nueva que pueda alcanzar un cliente no debe copiar estas sentencias.

**Instantánea sin bloqueo (I-1, revisión F6 r1).** Ambas rutas leen dentro de `readInSnapshot` (`lib/metrics-snapshot.ts`): una transacción `REPEATABLE READ READ ONLY` que no toma el bloqueo de trabajo de tickets ni bloqueos de fila.

- **El actor se relee en la instantánea.** Lo hace `snapshotAccess` (`lib/ticket-mutations.ts`): miembro activo con el mismo `ownerId`, `organizationId` y `userId`. Ese rol decide el alcance: un admin degradado a agente recibe solo lo suyo (`scripts/monthly-metrics.test.ts`).
- **Lo que cambia frente al bloqueo.** Sin `FOR NO KEY UPDATE`, una revocación que se confirma después de tomada la instantánea no detiene esa lectura. La lectura termina con lo que había en ese instante, cuando la persona aún tenía acceso; la siguiente solicitud ya se rechaza.
- **Hueco conocido.** Los casos de base llaman a `getMonthlyMetrics` con el actor directamente. `readInSnapshot` y `snapshotAccess` se prueban en `scripts/monthly-metrics.test.ts` con una transacción simulada, no en la base.

**Interfaz y cambio de cuenta.** «Mensual» y «Mi desempeño» piden por una sola cola (`lib/request-lane.ts`, `scripts/request-lane.test.ts`). Una respuesta solo llega a la vista que la pidió. Al cambiar de cuenta, la vista se vuelve a montar y lo que estaba en curso se descarta: nunca se entrega a la vista de la otra cuenta.

**E2E** (`e2e/tests/desk.spec.ts`, «an agent sees «Mi desempeño» with only their own row»). Un agente con cuenta propia y actividad sembrada (una respuesta y una resolución) ve solo su fila. Al pedir por la API la fila del owner recibe la suya, con exactamente lo sembrado, y `metrics/agents` le responde 403. Al terminar se borra la actividad sembrada. El agente queda revocado, no borrado: la activación crea una identidad global (`authUser`) y otras filas que apuntan al miembro sin borrado en cascada.

## Áreas, cargo y categoría de los usuarios (F1)

La migración 0023 agrega a `members` la categoría (`userTier`: low, normal o high; Normal por defecto), el cargo (`jobTitle`, texto libre de hasta 160) y el área (`areaId`), y la tabla `memberAreas` (catálogo por espacio, con `ownerId`). Solo un admin u owner los fija, y solo en cuentas `client`.

- **Base.** La FK compuesta `members_area_owner` (`members(areaId, ownerId)` → `memberAreas(id, ownerId)`) rechaza en la propia base un área de otro espacio. Es `NOT VALID`, pero se aplica a toda escritura nueva.
- **API.** `areas` y `areas/[id]` son `workspace(['member-areas'])`; `members` y `members/[id]` suman ese caso. El área se lee por `ownerId` con FOR SHARE antes de escribir (`lockMemberArea`, en `lib/member-areas.ts`): asignar un área de B o una desconocida es 400, y cambiar un área de B (PATCH de `areas/[id]`) es 404. La importación CSV busca solo entre las áreas activas del espacio y, al aplicar, las bloquea con FOR SHARE.
- **Caso `member-areas`.** El admin de A ve solo sus áreas; un cliente, solo la suya. El área de B da 404 al cambiarla y la FK la rechaza (23503). Un PATCH de B sobre una persona de A es 404, y un área de B o una archivada es 400. El personal con cargo es 400. Importar con un área de B o una archivada da una fila inválida. Como control positivo, el área de A se guarda. La auditoría registra la categoría y el área con su valor anterior y el nuevo, y del cargo solo `{ changed: true }`. B queda intacto.
- **Caso `member-attributes-audit` (revisión F1 r1, I-1).** `securityAudit` es inmutable (`security_audit_immutable`) y el borrado de una persona limpia su cargo, así que el cargo nunca se guarda en `detailJson`: ni el texto ni un hash. Después de cambiar el cargo por la API y de importar personas con cargo, ninguna fila de auditoría de A lo contiene en ninguna columna. `recordSecurityEvent` rechaza un detalle con el texto de un cargo, y la prueba unitaria limita quién escribe un detalle a `lib/members.ts` y `lib/member-areas.ts`.
- **Caso `member-attributes-import-and-requests` (m-9).** Se importan 20 usuarios con cargo, área y categoría, y la lista real de `/api/workspace` se filtra como el directorio: por área, «sin área», categoría y la combinación de ambas, y también por consulta propia. Las solicitudes de acceso aprobadas, por correo escrito o por formulario, precargan el cargo sin los espacios de los extremos.
- **Canario.** `listWorkspaceMembers` y `listMemberAreas` se comparan por valor exacto. Para cada cliente y para el agente (m-5), ninguna de las lecturas del canario contiene la clave `userTier` en ningún nivel (`hasKeyDeep`).
- **Confidencialidad de la categoría.** `publicMember` (el viewer, el contexto de acceso y toda respuesta que pueda llegar a un cliente o a un agente) nunca la lleva. `staffMember` la agrega solo en respuestas a la administración, owner o admin: `listWorkspaceMembers`, la invitación y el PATCH de members. Un agente recibe las personas sin la categoría, y su consulta ni siquiera la lee. El alta de ticket responde con `ticketResponse`, una lista permitida de `ticketColumns`. `scripts/mobile-member-confidentiality.test.ts` recorre las claves de esas respuestas.
  - **Riesgo residual aceptado por el dueño el 25-dic (revisión F2 r1, I-1).** La clave `userTier` o `requesterTier`
    no llega a un agente ni a un cliente, pero la categoría se puede **deducir** de lo que sí ven. Con F2, la prioridad
    derivada sigue un mapa uno a uno: Baja, Normal o Alta.
    - **Agente:** ve el origen junto a la prioridad. «Por categoría» con «Alta» equivale a que el solicitante tenga
      categoría Alta.
    - **Cliente:** ve la prioridad de sus tickets nuevos y su plazo. Si nace «Alta» sin que nadie la eligiera, eso
      equivale a ver su propia categoría.
    - **Decisión:** el dueño la aceptó el 25-dic. El cliente sigue viendo la prioridad de su ticket y el agente sigue
      viendo el origen («Por categoría» o «Manual»). No se cambia el código.
    - **Qué protege la regla:** la categoría no se nombra ni se entrega como dato a un agente ni a un cliente. No
      promete que no se pueda deducir.
    - **Si se quiere cerrar después:** quitar el origen de la vista del agente, con una decisión nueva. En el portal no
      tiene arreglo mientras el cliente vea la prioridad.
- **Hueco cerrado en F2.** El PATCH de tickets (`lib/ticket-mutations.ts`) respondía al personal con la fila de `RETURNING *`. Desde F2, `tickets` lleva una copia de la categoría (`requesterTier`), así que toda respuesta de ticket pasa por la lista permitida por rol (ver la sección F2).

### Volver al código anterior después de F1 (plan de reversión, m-3)

La 0023 es aditiva y no se revierte: si hay que volver al código anterior a F1 (el SHA de `main` previo al merge), la base se queda migrada. Ese código tolera las columnas nuevas: `publicMember` es una lista permitida, los INSERT nombran sus columnas y el respaldo lee las columnas desde `information_schema`. Así que la app sigue operando. Pero tiene estos límites, y el operador los anota en la ventana de reversión:

1. **El borrado de personas no limpia el cargo ni el área.** El código anterior pone en NULL el nombre, el correo y el celular, y limpia `accessRequests."jobTitle"`, pero no toca `members."jobTitle"`, `"areaId"` ni `"userTier"`. Una persona borrada durante la reversión conserva su cargo, su área y su categoría.
   - **Qué hacer:** evitar borrados mientras dure la reversión. Si hubo alguno, al volver a F1 limpiar esas tres columnas en las personas borradas: `name='Persona eliminada'` y el correo anonimizado `eliminada-<id>@eliminada.invalid` de `erasedEmail`, siempre dentro del `ownerId` de cada espacio. Ese paso lo revisa el operador antes de ejecutarlo.
   - **La auditoría no necesita limpieza:** ni el código anterior ni F1 guardan el texto del cargo en `securityAudit` (I-1).
2. **Los respaldos del código anterior no se restauran si hay personas con área.**
   - **Por qué falla:** esos respaldos no conocen `memberAreas`, pero sí copian `members."areaId"`, porque leen las columnas de `information_schema`. Al restaurar, la FK `members_area_owner` rechaza las filas con área (23503).
   - **Qué hacer:** restaurar desde un respaldo hecho con el código F1, que guarda `memberAreas` antes que `members`, o desde uno anterior a la 0023, que se restaura con los valores por defecto. No editar el respaldo a mano.
3. **Sin reglas de F1 en las escrituras.** El código anterior no fija ni muestra la categoría, el cargo ni el área, y no audita sus cambios. Si convierte una cuenta de usuario en cuenta del equipo, esa persona conserva el cargo, el área y la categoría que tenía, porque solo F1 los vuelve a los valores por defecto.
   - **Qué hacer:** al volver a F1, revisar en el directorio a las personas del equipo que tengan cargo o área.
4. **Respuestas a la administración.** El PATCH de personas del código anterior responde con `RETURNING *`. Sobre la base migrada, esa respuesta incluye `userTier`, `jobTitle` y `areaId`, pero solo al admin u owner que hizo el cambio (`requireAdmin`). Ningún cliente ni agente los recibe por ahí.

La reversión no necesita una migración inversa ni borrar columnas, y no conviene hacerlo: la tabla `memberAreas` y las columnas vacías no estorban al código anterior.

## Prioridad derivada de la categoría (F2)

La migración 0024 agrega a `tickets` el origen de la prioridad (`prioritySource`: default, tier o manual) y una instantánea del solicitante al crear el ticket: `requesterTier`, `requesterJobTitle`, `requesterAreaId` y `requesterAreaName`. A `ticketSlaOutcomes` le agrega `initialPriority` y `finalPriority`. No agrega tablas ni claves foráneas.

- **Lectura del solicitante.** `lockRequesterSnapshot` (`lib/ticket-requester.ts`) lee la fila del solicitante por id y por el `ownerId` del espacio, con FOR SHARE, dentro de la transacción del ticket y después del bloqueo de trabajo. El área se une también por `ownerId`. Un id de otro espacio se lee como «sin solicitante»: prioridad normal, origen default y ninguna instantánea. La usan el correo entrante y el cambio de solicitante en el PATCH. El alta (`app/api/tickets/route.ts`) usa `lockTicketRequester`, la misma consulta, y lee al solicitante una sola vez (F2 r2, m-7): de esa lectura salen la cuenta que valida (cliente de este espacio, no revocado) y la instantánea.
- **Proyección por rol.** Toda respuesta de ticket es una lista permitida según el rol releído en la transacción: `ticketKeysFor` y `ticketResponseFor` (`lib/server.ts`).
  - **Cliente:** ninguna de las columnas nuevas.
  - **Agente:** `prioritySource`, `requesterJobTitle`, `requesterAreaId` y `requesterAreaName`, pero nunca `requesterTier`.
  - **Admin y owner:** todas.
  - **Rutas cubiertas:** el alta (`presentTicketResult`, también al repetir una operación con un rol que cambió), el PATCH, la lista, «Prioridad alta» y `getConversationPage`. `getTicket` sin opciones sigue dando las columnas del cliente (lo usa Bita).
- **Copias en `operations` (F2 r2, I-2; F2 r4, I-2b).** `operations.resultJson` no se purga y entra en los respaldos. Por eso ningún resultado guardado lleva una fila de ticket o de miembro con la instantánea o los atributos de una persona: `requesterTier`, `requesterJobTitle`, `requesterAreaId`, `requesterAreaName`, `userTier`, `jobTitle` ni `areaId` (`PERSONAL_SNAPSHOT_KEYS`, en `lib/ticket-mutations.ts`).
  - **Alta de ticket:** guarda la fila ya proyectada (`storedTicketResult`): las columnas base, `prioritySource` y `slaStartedAt`, sin la instantánea ni columnas internas.
  - **Encuesta de satisfacción (`kind='satisfaction'`):** guarda solo `{ ticket: { id }, satisfaction }` (`storedSatisfactionResult`). Hasta F2 r3 guardaba la fila completa del ticket.
  - **Mensaje:** guarda el mensaje que responde la ruta (`storedMessageResult`): columnas explícitas, la cita y las menciones como id y nombre.
  - **Regla:** cada llamado a `runOperation` declara su `store`. Además, `runOperation` quita esas siete claves, en cualquier nivel, de lo que guarda. `scripts/operations-personal-data.test.ts` fija la lista de rutas con su `store` y la lista cerrada de los demás escritores de `operations` (relaciones y plantillas de tareas, conocimiento, contexto de servicio, reintento de correo). Ninguno de ellos guarda filas de `members`, `tickets` ni `accessRequests`, las únicas tablas con esas columnas.
  - **Repetición:** con el id, `runOperation` vuelve a bloquear el ticket y comprueba el ACL actual. `presentTicketResult` toma de esa fila la instantánea, el nombre y el correo del solicitante, nunca de la copia (F2 r4, m-1). Así la respuesta repetida no trae nada de una persona borrada después.
- **Borrado de una persona (F2 r2, spec §3 L72).** `lib/member-erasure.ts` deja en NULL toda la instantánea de sus tickets: cargo, área y categoría. La prioridad y su origen se conservan. Además limpia dos tipos de filas viejas de `operations`, guardadas cuando aún traían la fila completa:
  - **Creaciones de sus tickets (`kind='ticket'`):** les quita las cuatro claves de la instantánea. Las busca por clave primaria (`operationId` = `creationKey` del ticket) dentro del espacio.
  - **Sus encuestas (`kind='satisfaction'`, F2 r4):** las reduce a `{ ticket: { id }, satisfaction }`, igual que las nuevas. Solo el solicitante responde la encuesta, así que son operaciones de esa persona: las busca por `ownerId`, `memberId` y `kind`, con el índice `operations_scope`. Solo reescribe filas con un id numérico y algo más que el id.
  - **Costo:** ninguna de las dos recorre la tabla. El check del borrado lo confirma con un EXPLAIN (F2 r4, m-3).
  - **Riesgo residual:** las creaciones viejas y nuevas guardan todavía el nombre y el correo del solicitante, y los mensajes guardan el nombre del autor (`author`, también en la cita). Ya pasaba antes de F2 y el borrado no los reescribe. La repetición de un ticket ya no los responde desde la copia. La de un mensaje sí responde su copia: solo la puede repetir quien lo escribió, pero la cita puede nombrar a otra persona borrada después. Cerrarlo del todo requiere una decisión del dueño.
- **Canario.** Para el agente y cada cliente, ninguna lectura contiene la clave `requesterTier` en ningún nivel (`hasKeyDeep`). Para los clientes, tampoco `prioritySource`, `requesterJobTitle`, `requesterAreaId` ni `requesterAreaName`. El ticket `own1` de cada espacio lleva su marcador y su área en esas columnas. `getConversationPage` se compara por valor exacto por rol. Desde F2 r2 (m-1), la lista (`getTicketPage`, también con «Prioridad alta»), `getElevatedTickets` (sus dos listas) y el feed (`getTicketFeed`) también comparan, ticket por ticket, el valor de esas columnas según el rol contra SQL propio. `lockRequesterSnapshot` entra como lectura nueva, también por valor exacto: el solicitante de A, y vacía para el de B. La huella de B incluye la prioridad, el origen, la instantánea y las prioridades de los outcomes.
- **Casos de base** (`check-ticket-priority-database.mjs`, solo en el CI):
  - **Alta.** La cadena de creación de la ruta, con sus funciones y su orden: Alta nace high con el plazo de high bajo la política de su empresa; urgent enviado por un cliente no cambia nada; un cliente de B nombrado desde A no es nadie.
  - **Empresas A1 y A2 (spec L179, F2 r2 m-5).** Cada empresa de A tiene su propia política. Un solicitante de A1 trae las horas de A1 y uno de A2, las de A2, también cuando el personal crea por ellos. La empresa sale de la fila del solicitante. Bajar un ticket de A1 no mueve el de A2, y ninguna alta ni bajada escribe en `servicePolicies`.
  - **PATCH y categoría.** El PATCH de un cliente es 403. La bajada de un agente deja «manual», el plazo de normal y el evento con el actor, y no toca la instantánea. Un cambio de categoría no toca tickets ni outcomes.
  - **Resolver.** Resolver después de bajar guarda `initialPriority` high y `finalPriority` normal.
  - **Aislamiento.** Un solicitante de B en un ticket de A es 400, un ticket de B es 404 y B queda intacto.
  - **Otros checks.** El correo entrante y el borrado se prueban en sus propios checks.
- **Regla de datos: `ticketEvents` no se purga: `initialPriority` depende de él (F2 r2, m-4).** Al resolver, `initialPriority` se toma del `beforeValue` del primer evento `priority` del ticket (`lib/ticket-mutations.ts`, `initialPriorityOf`). No hay columna aparte. Si se borraran esos eventos mientras el ticket existe, una prioridad bajada pasaría a contar como la inicial y desaparecería de «Prioridad bajada». Ningún código de `app/`, `lib/` ni `db/` borra ni trunca `ticketEvents`: el borrado de una persona solo cambia `actorName`, y el respaldo lo copia y lo restaura con sus tickets. `scripts/ticket-priority-lifecycle.test.ts` lo comprueba. Una purga futura (por retención, por ejemplo) debe guardar antes la prioridad inicial en el ticket, con una migración revisada.
- **Métrica.** `loweredPriority` («Prioridad bajada») es una columna más de los totales del balance mensual. Solo llega al alcance de equipo (admin y owner) y es null para una persona. El canario la compara por valor exacto: A siembra una bajada y B otra, atribuida al agente y a la empresa de A.
- **Lo que no se prueba en la base.** El POST de tickets necesita una sesión firmada y el `after()` de Next, así que el check no puede llamarlo. `createLikeTheRoute` recorre su cadena por `runOperation`, con `presentTicketResult` y `storedTicketResult`. `scripts/ticket-priority-lifecycle.test.ts` compara sus importaciones, sus llamadas y su orden con el texto de la ruta (F2 r2, I-4). La respuesta 201 real se cubre en la e2e «F2:»: el portal; el owner, que crea para la usuaria Alta con «Según el solicitante» y sí recibe `requesterTier`; y un agente, que hace lo mismo y en cuya respuesta no aparece `requesterTier` en ningún nivel. También la cubre `scripts/mobile-ticket-priority-confidentiality.test.ts`.

## Cómo agregar un caso al manifiesto

1. Crea la ruta y regístrala si es por workspace. La prueba unitaria fallará: «Ruta sin clasificar».
2. En `check-tenant-isolation-database.mjs`, agrega un caso `await isolationCase('mi-caso', async () => { … })` que llame a la función de `lib` que usa la ruta con un actor de A e ids de B (y, si aplica, con clientes `own`/`manager` de otra customerCompany). Debe esperar 404/400 y que B quede intacto (el caso `other-workspace-unchanged` compara su huella al final).
3. En el manifiesto, agrega la entrada: `'mi/ruta': workspace(['mi-caso'])`. Solo usa `pending('motivo')` si de verdad no puedes cubrirla todavía, y deja el motivo concreto.
4. Corre `npm run test:unit`. La prueba de base la ejecuta el coordinador con `scripts/ci-local.sh`.

Si una prueba revela una fuga real, no la tapes en la misma entrega: déjala marcada como conocida, descríbela (archivo:línea y escenario) y corrígela en un PR propio.

## F0c (pendiente)

**Responsable:** Jarvis (coordinador). Lo que F0b no entrega, según las revisiones de seguridad F0b r1 (I-6 y menores) y r2 (menores). Ninguno de estos puntos es una fuga conocida; son huecos de la red de pruebas. Un punto sale de esta lista solo cuando su prueba existe y está en verde.

**Pruebas de aislamiento que faltan**

- **Arnés HTTP:** el POST de tickets, el POST de mensajes y `/api/workspace` con un cliente (miembros vacíos), llamados por HTTP con la sesión de A e ids de B en el cuerpo. Hoy la prueba de base ejercita las funciones de `lib`, no las rutas.
- **Formulario de registro:** `findIntakeByKeyHash` (clase `tenant-key`): la clave del formulario de A solo devuelve cuentas e invitaciones de A. Hoy está en `CANARY_EXCLUDED`.
- **Cursor de A usado en B:** lista y búsqueda de tickets, conversación y contactos, con un cursor emitido en A.
- **Respaldo `daybook` con `authUser`:** `getAutomaticBackupStatus` y `downloadAutomaticBackup` solo para el workspace `daybook` con `assertPlatformBackupAccess`, con una identidad real (`authUser`).
- **Identidad compartida entre A y B:** la misma persona (`userId`) es miembro de los dos workspaces; cada sesión solo ve el workspace de su URL.
- **Documentos de contrato:** `listContractDocuments` (`service-context/contracts/[id]/documents`), con adjuntos de contrato en almacenamiento privado. Hoy está en `CANARY_EXCLUDED`.

**Canario (prueba 7)**

- `inboundMailHealth` está en `CANARY_EXCLUDED` como no cubierta: la prueba no siembra trabajos de correo entrante. Falta sembrar `inboundMailJobs` en A y en B.
- 9 lecturas sin control positivo (`WITHOUT_POSITIVE_CONTROL` en `scripts/tenant-isolation.test.ts`): `readTicketPresence`, `readPublicTicketProgress`, `getTicketSatisfaction`, `ticketMailDelivery`, `readSuggestions`, `readRecap`, `notificationRecipients`, `portalNotices` y `listControlJobs` (m-8). Solo comprueban que no aparezca B.
- Las lecturas de una sola fila por `ownerId` detectan la falta del filtro solo si la primera fila que devuelve la tabla sin filtro no es la de A. Va antes la de B (sembrada antes que A en `seedConfig` y `plant`) o la de un workspace señuelo sin acceso, sembrado antes de `seed(A)` (`organizations` y `notificationSettings`, I-7 de la ronda 2). Depende del orden físico de la tabla o del plan, que Postgres no garantiza.

**Chequeo estático de SQL**

- Filtro propio en las 4 escrituras acotadas solo a través de otra tabla o de una subconsulta: 3 `UPDATE "pushDeliveries" d … FROM "pushSubscriptions" s` y el `DELETE FROM "ticketPresence" WHERE ctid IN (…)`.
- CODEOWNERS sobre `scripts/tenant-*` (m-3): el tope y la lista «solo bajan» por convención; nadie verificó si `.github/CODEOWNERS` existe.

**Menores de la revisión F0b r1**

- **m-1.** El escáner comprueba que el filtro exista, no de dónde sale el valor ni cómo se combina. Pasan `"ownerId"=$n` con un valor del cuerpo, `… OR "ownerId"=$2`, `"ownerId"=$1 OR TRUE` (solo lo detecta la base) y los filtros tautológicos (`lib/workspaces.ts:236,317`, `lib/invitations.ts:83`, `lib/push.ts:316`, inocuos hoy). El escáner no es una garantía.
- **m-2.** Pasan los nombres con esquema (`FROM public.tickets`, `UPDATE ONLY tickets`) y las sentencias que no empiezan por `SELECT`, `WITH`, `UPDATE`, `DELETE` o `INSERT` (comentario inicial, `MERGE`, `${base} WHERE …`).
- **m-4.** Las excepciones se reconocen por prefijo y cantidad: si en el mismo PR se corrige una sentencia y se agrega otra sin filtro con el mismo prefijo, el cambio pasa. Se ve en el diff.
- **m-5.** El canario no está cerrado sobre las lecturas de `lib`: una función de lectura nueva no necesita figurar en `CANARY_READS` ni en `CANARY_EXCLUDED`.
- **m-7.** `getEffectiveServicePolicy` está excluida porque «devuelve horas, sin textos»; justo por eso necesita comparar el valor exacto (B con otra política).

**Menores de la revisión F0b r2**

- **m-8.** `listControlJobs` tiene SQL propio (`lib/control-jobs.ts:51-86`, `143-151`: salud, configuración, conteo de correo, recordatorios pendientes y subconsultas). Quitar uno de esos filtros no lo detecta otra lectura. Su motivo en `WITHOUT_POSITIVE_CONTROL` se corrigió y figura entre las 9 lecturas sin control positivo.
- **m-9.** Los conteos de `getAutomationSettings` (`lib/automation.ts:265`) no ven nada: los eventos de A y de B están en `done`, así que `queued`/`failed` dan 0 con o sin filtro. Falta sembrar eventos pendientes o fallidos en B.
- **m-10.** `getEvolutionFeatures` se compara solo por `version` (A=1, B=2). Una fila de un tercer workspace con versión 1 que quedara antes en la tabla haría pasar una fuga. Un valor improbable en A lo cerraría (ya se hace así en `serviceContextNotificationSettings`).
- **m-11.** Con los `.tsx` en el escáner, `stringLiterals` (`scripts/tenant-sql-scan.ts`) no distingue el texto JSX: un apóstrofo en JSX (`<p>Don't</p>`) abre un literal e invierte la paridad del resto del archivo, lo que puede ocultar SQL real. Hoy no hay ninguno en `app/` ni en `lib/`.
- **m-12.** La prueba de control positivo (`scripts/tenant-isolation.test.ts`, `WITHOUT_POSITIVE_CONTROL`) es textual: busca `sees:` o `exact:` en cualquier parte del tramo hasta la siguiente llamada, comentarios incluidos.
