# Aislamiento entre empresas

Daybook Ticket atiende a muchas empresas en una sola base de datos. Este documento fija la regla y la red de pruebas que la vigilan (fase F0). Hoy el aislamiento depende de que cada consulta filtre a mano; la base no lo impone (sin RLS ni claves foráneas compuestas).

## Modelo de inquilino

- **Workspace** (`organizations.id`, con su `ownerId` único) es el **límite de inquilino**: la empresa que compra el producto. Toda tabla de datos lleva `ownerId`, y `organizations_owner` garantiza que un `ownerId` corresponde a un solo workspace.
- **customerCompany** (`customerCompanies`, `members.customerCompanyId`) es una empresa cliente **dentro** de un workspace. Solo restringe a las cuentas `client`: `own` ve sus propios tickets; `manager` ve además todos los de su empresa. `owner`, `admin` y `agent` ven todo su workspace.
- El ámbito sale de la **URL** (`/api/workspaces/<id>/…`, o `daybook` por omisión) y la identidad de la **sesión** (`resolveWorkspaceAccess`, `lib/access.ts`). Nunca del cuerpo, de parámetros ni de cabeceras.
- El operador de plataforma no es un rol de workspace: sin membresía activa no lee contenido.

## Regla para rutas y consultas nuevas

1. Obtén el contexto con `requireAccess` (y el guard de rol que corresponda); usa su `ownerId`, jamás uno recibido.
2. Toda consulta a una tabla con `ownerId` filtra por él, **también** los `UPDATE`/`DELETE` por id, aunque antes haya un `SELECT … FOR UPDATE` acotado (el código actual aún tiene excepciones heredadas, hallazgo M-1 de la auditoría; no las copies).
3. Toda lectura de tickets (y de lo que cuelga de ellos: mensajes, adjuntos, eventos, agregados) pasa por `ticketAccessSql`/`ticketReadScope`, `getTicket` o `lockTicket`. No inventes filtros de cliente sueltos: la regla está en un solo lugar (`canAccessTicket` ≡ `ticketAccessSql`).
4. Un id del otro workspace responde igual que uno inexistente (404, o 400 si viene dentro de un cuerpo), sin decir «es de otro».
5. Los ids que llegan en un cuerpo (empresa, miembro, regla) se validan contra el `ownerId` y el `organizationId` del contexto dentro de la misma transacción.
6. Si la ruta debe atenderse por workspace, agrégala a `lib/workspace-route-registry.ts`.

## La red de pruebas

- `scripts/tenant-isolation-manifest.ts` clasifica **cada** `app/api/**/route.ts`: `workspace` (con casos, con motivo `pending` o **parcial**: con casos y además un motivo `pending` para la lógica escrita dentro de la ruta que ningún caso ejecuta), `public`, `tenant-key` (credencial de un solo workspace, como la clave del formulario de registro: no es pública, su clave fija el `ownerId`), `platform-operator`, `control-signed` u `other` (con justificación).
- `scripts/tenant-isolation.test.ts` (en `npm run test:unit`, sin base) falla si una ruta queda sin clasificar, sobra una entrada, una ruta registrada no es `workspace`, un patrón del registro no despacha su propia ruta o un caso nombrado no existe.
- La misma prueba **congela** la lista exacta de rutas `pending` y de rutas fuera de `workspace` (con su clase). Una ruta nueva no puede entrar como `pending`, `public`, `other` ni con una clase nueva sin editar esa lista en el mismo PR. El tope `pendingCeiling` debe ser igual al largo de la lista y **solo puede bajar**: al cubrir una ruta se quita de la lista y se baja el tope. Subirlo exige aprobación explícita del revisor de seguridad.
- `scripts/check-tenant-isolation-database.mjs` (en `DATABASE_CHECKS`; corre **solo** en la base desechable del CI, `assert.ok(databaseCi)`, sin rama QA) siembra dos workspaces con dos customerCompanies cada uno y ejecuta las funciones reales de `lib` con ids cruzados.

## Cómo agregar un caso al manifiesto

1. Crea la ruta y regístrala si es por workspace. La prueba unitaria fallará: «Ruta sin clasificar».
2. En `check-tenant-isolation-database.mjs`, agrega un caso `await isolationCase('mi-caso', async () => { … })` que llame a la función de `lib` que usa la ruta con un actor de A e ids de B (y, si aplica, con clientes `own`/`manager` de otra customerCompany). Debe esperar 404/400 y que B quede intacto (el caso `other-workspace-unchanged` compara su huella al final).
3. En el manifiesto, agrega la entrada: `'mi/ruta': workspace(['mi-caso'])`. Solo usa `pending('motivo')` si de verdad no puedes cubrirla todavía, y deja el motivo concreto.
4. Corre `npm run test:unit`. La prueba de base la ejecuta el coordinador con `scripts/ci-local.sh`.

Si una prueba revela una fuga real, no la tapes en la misma entrega: déjala marcada como conocida, descríbela (archivo:línea y escenario) y corrígela en un PR propio.
