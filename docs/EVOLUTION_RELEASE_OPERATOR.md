# Operador de publicación y reversión de la evolución

El operador `scripts/migrate-evolution-production.mjs` migra únicamente un prefijo explícito, contiguo y revisado de 0007 a 0024. No publica una aplicación, activa funciones, crea pilotos, exige MFA, cambia planes ni envía correo o push. No carga archivos de entorno. Las credenciales deben existir previamente como `DATABASE_URL` y `DIRECT_DATABASE_URL` en el entorno privado del proceso autorizado; nunca se pasan como argumentos ni se muestran en los informes.

## Estado revisado de esta entrega

`REVIEWED_EVOLUTION_MIGRATIONS` contiene las migraciones `0007_collaboration` a `0024_ticket_priority_source`, con sus fechas de diario (`1793912000000` para 0007, +1000 por índice hasta `1793912017000` para 0024) y sus SHA-256 fijados en `scripts/migrate-evolution-production.mjs`. Los archivos 0000 hasta el prefijo solicitado con `--through` se comprueban contra esas constantes antes de consultar la base. Los hashes y fechas 0000–0006 reutilizan el operador de fiabilidad ya revisado, que sigue siendo el único que aplica 0006: este operador exige 0000–0006 ya aplicadas.

Un objetivo superior falla con `evolution_prefix_not_reviewed` antes de crear una conexión. Cada entrega posterior debe añadir su propia constante revisada a continuación de la anterior, después de integrar y probar su SQL en QA. No se calculan constantes nuevas automáticamente a partir de los archivos locales. La fecha de 0007 es `1793912000000`; las siguientes aumentan exactamente 1000 por índice. Una migración registrada en la base es inmutable: no se corrige su archivo ni su fecha. Una corrección necesita otra migración y revisión.

El diario completo disponible debe tener índices y nombres contiguos, fechas estrictamente ascendentes, versión 7 y dialecto PostgreSQL. El objetivo utiliza solo los archivos de su prefijo; un archivo futuro no se ejecuta por existir en el repositorio. No se puede omitir una migración intermedia ni usar este operador para retroceder una base que ya tiene un prefijo superior.

## Preparación y comandos

Antes de una publicación autorizada: comprobar CI y QA del mismo commit, vista previa protegida, respaldo verificable y punto de restauración dentro de la retención disponible. Registrar el despliegue compatible al que se puede volver. Ejecutar desde el checkout revisado, con Node 24 y las dependencias existentes. No usar el migrador genérico ni instalar o actualizar dependencias durante la publicación.

Los hosts de producción aceptados son exactamente:

- Pooled: `ep-dawn-moon-bbwpjcrp-pooler.c-15.us-east-1.aws.neon.tech`.
- Directo: `ep-dawn-moon-bbwpjcrp.c-15.us-east-1.aws.neon.tech`.
- Base: `daybook_ticket`; puerto omitido o `5432`.

Se exige TLS. El proceso normaliza la conexión directa a `sslmode=verify-full`, con verificación de certificado y nombre, y rechaza `NODE_TLS_REJECT_UNAUTHORIZED=0`. Solo se aceptan `sslmode=require|verify-full` y, opcionalmente, `channel_binding=require`, sin parámetros duplicados, fragmentos, opciones de servidor ni cambios de host/base por query string. El identificador real de la base vuelve a comprobarse después de conectar.

Auditoría de solo lectura, sin confirmación de escritura:

```sh
node scripts/migrate-evolution-production.mjs --audit --through=0007
```

Simulación completa con bloqueos y DDL, que termina con `ROLLBACK`:

```sh
DAYBOOK_PRODUCTION_MIGRATION_CONFIRM_TARGET='daybook-ticket:ep-dawn-moon-bbwpjcrp.c-15.us-east-1.aws.neon.tech/daybook_ticket:through-0007' \
node scripts/migrate-evolution-production.mjs --dry-run --through=0007
```

Aplicación, únicamente después de la autorización de publicación y las comprobaciones del mismo artefacto:

```sh
DAYBOOK_PRODUCTION_MIGRATION_CONFIRM_TARGET='daybook-ticket:ep-dawn-moon-bbwpjcrp.c-15.us-east-1.aws.neon.tech/daybook_ticket:through-0007' \
DAYBOOK_PRODUCTION_MIGRATION_ALLOW_APPLY='evolution-through-0007' \
node scripts/migrate-evolution-production.mjs --apply --through=0007
```

Cada prefijo requiere cambiar tanto `--through` como las dos confirmaciones exactas. Una confirmación de 0007 no autoriza 0008. No existe selección implícita de «la última migración». Guardar los informes agregados en un lugar privado, con permisos restringidos; no publicar capturas del entorno ni URLs con credenciales.

## Qué comprueba

`audit` utiliza una única transacción `REPEATABLE READ READ ONLY`, consulta el diario, catálogo y huellas agregadas y termina con `ROLLBACK`. No adquiere bloqueos de migración, genera snapshots temporales, ejecuta DDL ni modifica filas.

`dry-run` y `apply` usan un solo `pg.Client` directo y una transacción exterior. Adquieren un bloqueo consultivo de evolución y bloquean el diario de Drizzle y todas las tablas públicas existentes en orden determinista. El plazo de espera de bloqueos es tres segundos; las consultas están acotadas y PostgreSQL 17 o superior recibe un límite de transacción de 180 segundos. Una aplicación activa puede esperar brevemente o recibir un conflicto; no se prolonga automáticamente la ventana de bloqueo.

Antes y después se comprueban:

- El diario completo aplicado debe coincidir con el prefijo de hashes y fechas revisados, partiendo de 0000–0006 ya aplicadas.
- Todas las definiciones originales de columnas, incluidos tipos, posiciones, nulabilidad, valores por defecto, identidad, generación y colación.
- Huellas SHA-256 y número de filas de **todas** las tablas públicas, incluso tablas ajenas a la lista de funciones conocidas, proyectando exactamente las columnas originales. Los datos permanecen en PostgreSQL; solo salen agregados y huellas.
- Tablas y columnas nuevas exactamente previstas, sus tipos y valores por defecto. Las tablas nuevas deben quedar vacías; las columnas añadidas a filas existentes solo reciben su valor literal revisado o `NULL`.
- Índices y restricciones anteriores sin cambios no autorizados. Se rechazan esquemas parciales, nuevas columnas inesperadas, reescrituras de datos y alteraciones del diario.
- Los nuevos controles de funciones, automatizaciones, recordatorios de contexto, MFA y espacios nacen desactivados o en borrador. Los controles existentes se conservan con sus datos, incluso si ya estaban activos; el operador nunca los reinicia.

Los bytes verificados se copian antes de la migración a una carpeta temporal privada `0700`, con archivos `0600`. El migrador estándar solo ve esa copia con su diario recortado al objetivo. Editar SQL o el diario del checkout concurrentemente no cambia lo que se ejecuta. La copia se elimina al terminar.

Se utiliza el adaptador de transacción revisado: el `BEGIN/COMMIT` interno del migrador instalado se convierte en un único `SAVEPOINT/RELEASE SAVEPOINT` sobre la misma conexión. Nunca puede confirmar antes de las comprobaciones exteriores. Un fallo revierte las tablas, columnas y el diario; los incrementos de secuencias PostgreSQL no son transaccionales, por lo que una simulación puede dejar un hueco inocuo en el ID serial del diario.

La gramática adicional rechaza escrituras de datos en la migración, `DO`, consultas ejecutables, reemplazos de objetos, `DROP`, `TRUNCATE` y cambios o eliminación de columnas originales. Los cuerpos de las funciones de seguridad/cuotas de 0012/0013 solo se admiten bajo nombres y formas revisados y hash de archivo fijado; no se ejecutan ni se crean filas que activen esas funciones durante la migración.

0014 solo crea dos índices sobre `tickets` (sin extensiones, datos, columnas ni restricciones); la gramática sigue rechazando `CREATE EXTENSION` y todo lo que no sea un índice.

0015 solo añade cinco columnas `text` nulas, sin valor por defecto ni restricción, a `tickets` (`faultGroup`, `faultElement`, `requirement`, `categorySource`, `categoryConfidence`). El operador verifica que ninguna fila existente quede con valor (sin relleno) y que las columnas originales no cambien. Los respaldos anteriores a 0015 siguen restaurándose porque esas columnas figuran en `ADDED_BACKUP_COLUMNS`.

0016 (Fase 6) es aditiva:
- `customerAssets.assetTag` (`text` nula) con el índice único `customer_assets_owner_tag` sobre `("ownerId","assetTag")`. Los NULL no chocan, así que las filas existentes no necesitan valor y no hay relleno.
- La tabla nueva y vacía `ticketFulfillment` con su índice `ticket_fulfillment_owner_stage`. La única restricción es el formato de `expectedOn`; las etapas y los motivos se validan en `lib/fulfillment-model.ts`.
- Los respaldos anteriores siguen restaurándose porque `assetTag` figura en `ADDED_BACKUP_COLUMNS`. `ticketFulfillment` entra en el formato de respaldo con F6-B2, el primer código que la escribe; hasta entonces está vacía.

0017 (Fase 7, L6) solo crea el índice único `customer_assets_owner_serial`, sin datos, columnas ni restricciones:
- **Qué indexa:** `customerAssets` por `("ownerId", upper(regexp_replace(btrim(serial),'\s+',' ','g')))`, con `WHERE btrim(serial)<>''`. Es la misma comparación que hace `assertSerialAvailable` en `lib/client-equipment.ts`.
- **Equipos sin serie:** no se indexan, así que puede haber varios.
- **Alcance:** una misma serie se acepta en espacios distintos.
- **Si ya hay una serie repetida en un espacio:** la creación falla con `23505` y la migración completa se revierte. El ensayo en seco lo muestra antes de la ventana.
- **Comprobación previa de solo lectura**, en la consola de Neon:
  ```sql
  SELECT "ownerId", upper(regexp_replace(btrim(serial),'\s+',' ','g')) AS serie, count(*)
    FROM "customerAssets" WHERE btrim(serial)<>'' GROUP BY 1,2 HAVING count(*)>1;
  ```
  Si devuelve filas, primero hay que corregir esas series desde Equipos.
- **Compatibilidad del código:** desde el PR de L6, la app responde 409 «Esa serie ya está registrada en otro equipo» si el índice rechaza una escritura (`isSerialConflict` en `lib/server.ts`). El código anterior también funciona con el índice, porque ya comprueba la serie antes de escribir; volver a un despliegue anterior no exige quitarlo.
- **Ensayo local** (19 nov 2026, PostgreSQL 17 desechable en 0016, 2.010 equipos en dos espacios, operador real):
  - la auditoría, el ensayo en seco y la aplicación dieron `PASS`, y el ensayo en seco no dejó el índice;
  - la auditoría posterior dio `PASS`;
  - con el índice creado, `" cn-0007 "` se rechazó contra `CN-0007` del mismo espacio, mientras que la misma serie en otro espacio y otro equipo sin serie se aceptaron;
  - con una serie repetida en los datos, el ensayo en seco falló con `23505` y el diario quedó en 17 filas.
- **En la ventana:** el envoltorio privado `prod-run.sh` del coordinador debe admitir `--through=0017` (su lista de prefijos válidos). Esa copia no está en Git.

0018 amplía la lista cerrada de acciones de la auditoría de seguridad (`security_audit_action`, creada en 0012), sin datos, columnas ni índices:
- **Qué cambia:** se reemplaza la restricción por otra con el mismo nombre, las 14 acciones anteriores en el mismo orden y dos nuevas: `password_reset_link_created` (un administrador creó un enlace para nueva contraseña) y `password_reset_completed` (la persona usó el enlace).
- **Qué no cambia:** las filas existentes, que siguen cumpliendo la restricción nueva, y el disparador `security_audit_immutable`, que mantiene la tabla en modo de solo agregar.
- **Comprobaciones del operador:** antes de aplicar, la restricción de la base debe ser exactamente la de 0012; después, exactamente la nueva. Si alguien la cambió a mano, se detiene con `unexpected_audit_constraint_replacement` sin aplicar nada.
- **Compatibilidad del código:** hasta 0018, la app registraba estos hechos como «Acceso de una cuenta modificado» y «Otras sesiones cerradas». El código que escribe las acciones nuevas se fusiona **después** de aplicar 0018: antes de eso, escribirlas fallaría con `23514`. Volver a un despliegue anterior no exige revertir 0018, porque la lista nueva incluye todas las acciones anteriores.
- **Ensayo local** (20 nov 2026, PostgreSQL 17 desechable en 0017, 3.000 filas de auditoría, operador real):
  - antes de 0018, la acción nueva se rechazó con `23514`;
  - la auditoría, el ensayo en seco y la aplicación dieron `PASS`, y el ensayo en seco dejó la restricción igual;
  - la auditoría posterior dio `PASS` (`already_applied_no_changes`);
  - después de aplicar, se aceptaron las dos acciones nuevas y una anterior, una acción inventada se rechazó con `23514`, y modificar o borrar filas siguió bloqueado;
  - con la restricción alterada a mano, el ensayo en seco falló con `unexpected_audit_constraint_replacement` y el diario quedó en 18 filas.
- **En la ventana:** puede aplicarse junto con 0017 y 0019 con `--through=0019`. El envoltorio privado `prod-run.sh` debe admitir ese prefijo.

0019 (lanzamiento, Fase 7) añade a `members` dos columnas `text` nulas, sin valor por defecto, restricción ni índice:
- **Qué guarda:** `phone`, el número de contacto en formato `+56 9 XXXX XXXX`, y `phoneConfirmedAt`, cuándo la persona lo confirmó al entrar. El formato se valida en el código, no en la base.
- **Datos existentes:** ninguna fila recibe valor (sin relleno). Las personas ya creadas confirman su número la próxima vez que entran.
- **Respaldos:** ambas columnas figuran en `ADDED_BACKUP_COLUMNS`, así que los respaldos anteriores a 0019 siguen restaurándose.
- **Compatibilidad del código:** el código que lee y escribe estas columnas va en un PR aparte, que se fusiona **después** de aplicar 0019: antes, sus consultas fallarían con `42703` (columna inexistente). Volver a un despliegue anterior no exige revertir 0019, porque el código anterior no menciona esas columnas.
- **Ensayo local** (30 nov 2026, PostgreSQL 17 desechable, operador real):
  - desde 0018 con 2.010 personas en dos espacios: la auditoría, el ensayo en seco y la aplicación dieron `PASS`; el ensayo en seco no dejó las columnas; después de aplicar, las filas originales quedaron idénticas y ninguna con valor; la auditoría posterior dio `PASS` (`already_applied_no_changes`);
  - desde 0016, con `--through=0019` (la ventana real): las tres migraciones pendientes se aplicaron en una sola transacción con `PASS`, el diario quedó en 20 filas, con el índice de serie y la lista de auditoría ampliada;
  - con una columna `phone` añadida a mano antes, el ensayo en seco y la aplicación fallaron con `partial_evolution_schema_without_journal` y el diario quedó en 19 filas.
- **En la ventana:** se aplica junto con 0017 y 0018 con `--through=0019`. El envoltorio privado `prod-run.sh` debe admitir ese prefijo.

0020 (registro por formulario, [REGISTRO_POR_FORMULARIO.md](REGISTRO_POR_FORMULARIO.md)) crea dos tablas nuevas y vacías, sin tocar ninguna existente:

- **`accessRequestIntake`:** una fila por espacio con el SHA-256 de la clave del formulario y si recibe respuestas (`off` por defecto, `on`). Índice único sobre el hash.
- **`accessRequests`:** cada respuesta recibida y la decisión del administrador (`pending`, `approved`, `invited`, `not_ticket`, `already_member`), con índice único `("ownerId", source, "externalId")` para que una respuesta repetida nunca cree una segunda invitación.
- **Respaldos:** ninguna de las dos entra en `BACKUP_TABLES` ni en la exportación de negocio (una es cola de entrada y la otra guarda el hash de una credencial); `scripts/access-requests.test.ts` lo comprueba. Tras una recuperación, el registro queda sin conectar, como las demás integraciones.
- **Compatibilidad del código:** el código que las usa se fusiona **después** de aplicar 0020; antes, sus consultas fallarían con `42P01`. Volver a un despliegue anterior no exige revertir 0020.
- **Ensayo local** (3 dic 2026, PostgreSQL 17 desechable, operador real):
  - desde 0016 con 1.510 personas, 400 equipos y dos espacios, con `--through=0020` (la ventana real): la auditoría mostró 0017–0020 pendientes; la auditoría, el ensayo en seco y la aplicación dieron `PASS`; el ensayo en seco no dejó nada; después de aplicar, el diario quedó en 21 filas con el índice de serie, la auditoría ampliada, las columnas de contacto y las dos tablas vacías con sus tres índices; personas y equipos quedaron idénticos; la auditoría posterior dio `PASS` (`already_applied_no_changes`);
  - en las tablas nuevas, una respuesta repetida se rechazó con `23505`, un estado o modo inventado con `23514`, y el modo por defecto es `off`;
  - desde 0019, solo 0020: auditoría, ensayo en seco, aplicación y auditoría posterior en `PASS`;
  - con `accessRequests` creada a mano antes, el ensayo en seco y la aplicación fallaron con `partial_evolution_schema_without_journal` y el diario quedó en 20 filas;
  - con una serie repetida en un espacio, 0017 falló con `23505` y la ventana entera se revirtió: el diario quedó en 17 filas y no se creó ninguna tabla de 0020.
- **En la ventana:** se aplica junto con 0017–0019 con `--through=0020` ([VENTANA_0017_0020.md](VENTANA_0017_0020.md)). El envoltorio privado `prod-run.sh` debe admitir ese prefijo.

0021 (logo de la empresa, marca por empresa) crea una tabla nueva y vacía, sin tocar ninguna existente:

- **`workspaceLogos`:** una fila por espacio que subió un logo: el PNG ya revisado por el servidor (`lib/brand-logo.ts`: firma, cabecera, peso y dimensiones) como texto base64, con su peso, tamaño, SHA-256 y quién lo cambió. Sin índices ni valores por defecto. La marca del espacio (`settings.brand.logo`) guarda solo el hash y el tamaño.
- **Respaldos:** no entra en `BACKUP_TABLES` ni en la exportación de negocio. Tras una recuperación, el espacio conserva su color y su estilo pero el logo hay que subirlo de nuevo (la barra muestra la inicial mientras tanto).
- **Compatibilidad del código:** el código funciona con o sin la tabla. Sin ella, leer el logo responde «sin logo» y subirlo responde 503 «Los logos todavía no están disponibles», sin afectar el resto de los ajustes. Volver a un despliegue anterior no exige revertir 0021.
- **Ensayo local** (19 dic 2026, PostgreSQL 17 desechable y vacío, operador real, desde 0020): la auditoría mostró 0021 como única pendiente; el ensayo en seco dio `PASS` y no dejó la tabla; la aplicación dio `PASS` con el diario en 22 filas y 82 tablas preservadas; la auditoría posterior dio `already_applied_no_changes`.
- **En la ventana:** se aplica sola con `--through=0021` ([VENTANA_0021.md](VENTANA_0021.md)). El envoltorio privado `prod-run.sh` debe admitir ese prefijo.
- **Aplicada en producción** el 20 de diciembre de 2026 (19:40 UTC), con respaldo previo y auditoría posterior `already_applied_no_changes`.
- **Quién lee el logo además del escritorio:** los correos del espacio y su página de ingreso (`lib/brand-identity.ts`), solo con el estilo corporativo. Ninguno falla si la tabla falta: escriben el nombre de la empresa.

Las tres excepciones estructurales estrechas son:

1. 0009 puede sustituir exactamente `attachments_kind`, conservando los valores actuales y ampliando el conjunto a `request`, `reply`, `note`, `contract`. Se exige la eliminación y reposición revisada juntas, y se verifica la restricción anterior y posterior.
2. 0013 puede sustituir exactamente `push_subscription_endpoint`, desde el índice único de `endpoint` al índice único de `(ownerId, memberId, endpoint)`. Se verifica la forma anterior y posterior y la conservación completa de las filas. No se permite eliminar suscripciones ni mensajes para hacer encajar una estructura antigua.
3. 0018 puede sustituir exactamente `security_audit_action`, conservando las 14 acciones de 0012 y sumando `password_reset_link_created` y `password_reset_completed`. Igual que en 0009, se exigen la eliminación y la reposición revisadas juntas, y se verifica la restricción anterior y posterior.

Fuera de esos reemplazos, `ALTER TABLE … ADD CONSTRAINT` solo se admite en dos casos: en 0009, `attachment_contract_scope` sobre `attachments`; en 0023, exactamente las tres restricciones `NOT VALID` revisadas sobre `members`, una vez cada una (ver su sección).

Una versión ya aplicada se comprueba sin volver a ejecutar DDL ni confirmar otra transacción de escritura.

## Fallos e incertidumbre de confirmación

Los errores públicos contienen únicamente un código propio permitido o un SQLSTATE, sin mensajes del proveedor, consultas, datos, tokens ni credenciales. Una falta de bloqueo o un cambio inesperado exige revisar su causa; no se reintenta automáticamente.

Si se pierde la respuesta de `COMMIT`, el resultado es `commit_outcome_unknown`, `committed: "unknown"` y `nextAction: "audit_before_any_retry"`. Un `ROLLBACK` posterior no demuestra que el servidor no haya confirmado. Detener la publicación y ejecutar una auditoría explícita del **mismo prefijo**, con una conexión nueva, antes de decidir cualquier acción. Revisar diario, esquema y salud; nunca volver a aplicar a ciegas ni alterar el diario para forzar un reintento.

## Ensayo en QA y pruebas locales

`runEvolutionMigrationOperator(client, { mode, through, artifacts? })` es la entrada de biblioteca. Un coordinador puede usarla con un cliente ya conectado a QA, después de comprobar separadamente el host QA exacto, base, TLS y ausencia de proveedores reales. El código de transacción, migrador, preservación y confirmación es el mismo. La CLI de producción no admite saltarse sus hosts ni cargar una política de hashes alternativa. No envolver esta entrada en otra transacción: el operador administra su transacción exterior y puede confirmar únicamente en modo `apply`.

La prueba local se ejecuta sin credenciales, bases ni red:

```sh
node --test scripts/check-evolution-production-migration.test.mjs
npx eslint scripts/migrate-evolution-production.mjs scripts/check-evolution-production-migration.test.mjs
```

Las 17 pruebas nuevas usan el migrador Drizzle realmente instalado sobre un cliente transaccional ficticio. Cubren prefijos, hashes y fechas, objetivos/TLS, snapshots privados, bloqueo, preservación de datos y catálogo, rollback, valores iniciales, controles existentes, respuesta perdida de `COMMIT` y ausencia de divulgación. También pasaron las regresiones de los operadores de notificaciones y fiabilidad: 36 pruebas en total, junto con lint y comprobación de sintaxis. No sustituyen ejecutar el SQL real en PostgreSQL de QA; ese ensayo es una comprobación adicional obligatoria del coordinador antes de publicar. Durante esta implementación no se ejecutó el operador contra QA ni producción.

## Reversión de la aplicación, conservando datos

Revertir significa pausar las funciones afectadas mediante sus interruptores y trabajos independientes, y promover un despliegue **compatible y revisado**. Conservar tablas, columnas, versiones, historial, archivos y claves de idempotencia. No ejecutar migraciones inversas destructivas, no borrar vínculos y no reescribir mediciones antiguas. La restauración de un respaldo es un procedimiento distinto, con su propia autorización y verificación; nunca se activa como respuesta automática a un fallo de despliegue.

Las protecciones ya utilizadas no se desactivan para volver atrás: conservar MFA enrolado, códigos de recuperación, políticas de seguridad, comprobación de sesiones, permisos por espacio, aceptación de la invitación concreta y el índice de push por membresía. No restablecer MFA ni bajar su exigencia automáticamente durante la reversión o restauración.

**Frontera de compatibilidad E7:** después de aceptar membresías o invitaciones de espacios independientes, no volver a un build anterior a E7. Su antiguo enlace de invitaciones por correo puede aceptar invitaciones distintas de la presentada y omite el contexto comercial. Pausar pilotos o funciones manteniendo identidad y ACL de E7 y el índice de push por espacio/membresía. Nunca eliminar membresías, invitaciones o suscripciones para recuperar el índice global anterior.

Antes del primer piloto, un despliegue anterior solo puede considerarse tras comprobar que no existen membresías múltiples, invitaciones comerciales nuevas ni datos que requieran la identidad de E7, y que conserva todas las protecciones ya activadas, incluida la publicación de artículos por empresa. No basta con que la migración haya añadido columnas nullable. Esta comprobación y la elección del despliegue compatible son pasos explícitos del responsable de publicación; el operador no los supone ni cambia los datos para satisfacerlos.

0022 (comunicados del Centro de control) crea tres tablas nuevas y vacías (`controlCampaigns`,
`controlCampaignRecipients`, `communicationOptOuts`) y dos índices, sin tocar ninguna existente:

- **Valores por defecto:** solo el contador `recipientCount` (0). Ningún canal ni envío queda encendido por defecto.
  Una campaña que no se puede enviar por un motivo que no cambia solo (cuota mensual, espacio pausado, más de 2000
  personas) termina en `failed` con su `failureCode`.
- **Compatibilidad del código:** funciona con o sin las tablas. Sin ellas, las rutas de comunicados responden 503 y
  el aviso del portal no aparece. Con ellas, nada se envía mientras `DAYBOOK_CAMPAIGNS_ENABLED` no sea `1`. Volver a
  un despliegue anterior no exige revertir 0022.
- **Respaldos:** igual que 0020 y 0021, las tablas nuevas aún no entran en el respaldo por espacio.
- **Ensayo local** (20 dic 2026, PostgreSQL 17 desechable, operador real, desde 0021): la auditoría mostró 0022 como
  única pendiente; el ensayo en seco dio `PASS` sin dejar tablas (diario en 22 filas); la aplicación dio `PASS` con
  el diario en 23 filas, 83 tablas preservadas y 86 en total; la auditoría posterior dio `already_applied_no_changes`.
- **En la ventana:** ver [VENTANA_0022.md](VENTANA_0022.md). Si 0021 aún no está aplicada, `--through=0022` aplica
  ambas en una transacción. El envoltorio privado `prod-run.sh` debe admitir ese prefijo.

## 0023: categoría, cargo y área del usuario (F1)

0023 (`0023_member_attributes`, fecha `1793912016000`, SHA-256
`c632734d597b2c4535e0c787453aa0f16185b11d62231c5154fcbfcb15ef189c`) es el archivo aprobado de la rama de F1 (commit
`fe31e29`), byte a byte. Llega a `main` en su propio PR de infraestructura, **antes** que el código de F1. Es aditiva:

- **Tabla nueva y vacía `memberAreas`:** el catálogo de áreas por espacio (`id`, `ownerId`, `name`, `archived`,
  `version`, `createdAt`, `updatedAt`), con su clave primaria, la FK a `organizations("ownerId")`, la clave
  `UNIQUE (id, "ownerId")` y dos CHECK (largo del nombre y versión). Tiene dos índices: `member_areas_active_name`, único
  y parcial por `("ownerId", lower(name))` en las áreas no archivadas, y `member_areas_owner`.
- **Tres columnas en `members`:**
  - `userTier`, `text NOT NULL DEFAULT 'normal'`;
  - `jobTitle` y `areaId`, `text` nulas.
- **Tres restricciones `NOT VALID` en `members`:**
  - `members_user_tier`: `low`, `normal` o `high`;
  - `members_job_title_length`: hasta 160 caracteres;
  - `members_area_owner`: la FK compuesta `("areaId", "ownerId")` → `"memberAreas"(id, "ownerId")`, `MATCH SIMPLE`.
    Una persona sin área no se comprueba. Una persona con área solo puede apuntar a un área de su propio espacio.
- **Columna nueva en `securityAudit`:** `detailJson`, `text` nula. El disparador de inmutabilidad no se activa con un
  `ADD COLUMN`.
- **Sin reescritura ni barrido:**
  - en PostgreSQL 11 o superior, `ADD COLUMN` con un valor por defecto constante solo cambia el catálogo;
  - `NOT VALID` evita leer las filas existentes, que cumplen por construcción (`'normal'` y NULL);
  - no se crea ningún índice sobre `members`.

  Aun así, el `ALTER TABLE` toma `ACCESS EXCLUSIVE` sobre `members` durante un instante. Con `lock_timeout` de 3 s,
  una lectura larga sobre `members` hace fallar la ventana entera (`55P03`), sin cambiar nada.

**Gramática, solo en el índice 23** (`analyzeEvolutionSql`):

- `CREATE TABLE` solo admite `memberAreas`. Otra tabla falla con `unsupported_evolution_ddl`.
- `CREATE INDEX` solo admite los dos índices revisados, con su texto exacto y una vez cada uno. Cualquier otro índice,
  incluido uno sobre `members`, falla con `unexpected_evolution_index`.
- `ALTER TABLE members ADD CONSTRAINT` solo admite las tres sentencias revisadas, una vez cada una. Falla con
  `unexpected_member_constraint` una FK hacia otra tabla u otras columnas, sin `NOT VALID`, con `ON DELETE`,
  `MATCH FULL` o `DEFERRABLE`, y también un CHECK con otra lista o con otro límite.
- `VALIDATE CONSTRAINT`, una restricción sobre otra tabla, `DROP` y escrituras de datos se rechazan.
- Un valor por defecto de `userTier` distinto de `'normal'` falla con `unsafe_evolution_activation_default`.
- El archivo completo debe crear exactamente la tabla, los dos índices y las tres restricciones del catálogo
  (`reviewed_catalog_mismatch`). Las mismas sentencias en otro índice se rechazan.

**Catálogo revisado** (`MEMBER_ATTRIBUTES_CATALOG` en el operador). Son las definiciones tal como las muestra
PostgreSQL (`pg_get_constraintdef(oid,true)` y `pg_indexes.indexdef`). Se comparan token por token: se ignoran los
espacios y el prefijo `public.`, y todo lo demás debe coincidir, incluidos los paréntesis, los `::text` y el
`NOT VALID`.

| Objeto | Definición | `convalidated` |
| --- | --- | --- |
| `members_user_tier` | `CHECK ("userTier" = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text])) NOT VALID` | `false` |
| `members_job_title_length` | `CHECK (char_length("jobTitle") <= 160) NOT VALID` | `false` |
| `members_area_owner` | `FOREIGN KEY ("areaId", "ownerId") REFERENCES "memberAreas"(id, "ownerId") NOT VALID` | `false` |
| `memberAreas_pkey` | `PRIMARY KEY (id)` | `true` |
| `memberAreas_ownerId_fkey` | `FOREIGN KEY ("ownerId") REFERENCES organizations("ownerId")` | `true` |
| `member_areas_id_owner` | `UNIQUE (id, "ownerId")` | `true` |
| `member_areas_name_length` | `CHECK (char_length(name) >= 1 AND char_length(name) <= 80)` | `true` |
| `member_areas_version` | `CHECK (version >= 0)` | `true` |
| índice `memberAreas_pkey` | `… USING btree (id)` (único) | |
| índice `member_areas_id_owner` | `… USING btree (id, "ownerId")` (único) | |
| índice `member_areas_active_name` | `… USING btree ("ownerId", lower(name)) WHERE (NOT archived)` (único) | |
| índice `member_areas_owner` | `… USING btree ("ownerId", archived, name, id)` | |

**Qué comprueba el operador:**

- **Al aplicar** (después del migrador y antes del `COMMIT`):
  - cada restricción y cada índice del catálogo existen (`evolution_constraint_missing`, `evolution_index_missing`);
  - tienen su `convalidated` (`unexpected_evolution_constraint_validation`);
  - tienen su definición exacta, sin `DEFERRABLE` (`evolution_constraint_definition_mismatch`,
    `evolution_index_definition_mismatch`);
  - `memberAreas` tiene exactamente las restricciones y los índices del catálogo;
  - en `members`, `memberAreas` y `securityAudit` no aparece nada fuera del catálogo (`unexpected_evolution_constraint`,
    `unexpected_evolution_index`).

  Además siguen las comprobaciones de siempre:
  - columnas con su tipo, nulabilidad y valor por defecto;
  - `memberAreas` vacía;
  - ninguna fila de `members` con una categoría distinta de `normal` ni con cargo o área;
  - `detailJson` en NULL en toda la auditoría;
  - huellas de todas las tablas.
- **En `--audit`, y en `--dry-run` y `--apply` sobre una base ya migrada:** las comprobaciones de las tres restricciones, de las columnas y de `memberAreas` completa. Una restricción o un índice
  agregado a mano después en `members` o `securityAudit` solo se detecta al aplicar (`verifyOnlyReviewedObjects`), no en
  `--audit`. Así, una FK borrada, un `VALIDATE` hecho a mano, un índice cambiado o un valor por defecto distinto impiden
  `already_applied_no_changes`.
- **Antes de aplicar:** ningún nombre del catálogo existe ya (`partial_evolution_schema_without_journal`). Esto se
  suma a la comprobación de que no existen la tabla ni las columnas.
- **PostgreSQL 18** también lista los NOT NULL como restricciones (`contype n`). El operador las ignora en estas
  comprobaciones, porque las columnas ya se comprueban como columnas.

**Validar después (m-1 de la revisión).** Un `VALIDATE CONSTRAINT` necesita su propia migración revisada y un cambio
en el catálogo del operador (`convalidated` pasa a `true`). Hasta entonces, la auditoría rechaza un `VALIDATE` hecho a
mano.

**Compatibilidad del código:**

- **`main` sin F1 tolera el esquema migrado:**
  - `publicMember` es una lista permitida;
  - los INSERT nombran sus columnas;
  - las rutas no leen las columnas nuevas.
- **El código de F1 no tolera la falta de las columnas:** `requireAccess` las lee en cada petición. Por eso el orden es
  obligatorio: primero la migración y después el merge de F1 ([VENTANA_0023.md](VENTANA_0023.md)).

**Respaldos entre la migración y el merge de F1:**

- **Respaldos de antes de la migración:** el código de `main` no puede restaurarlos en la base migrada, porque su
  `ADDED_BACKUP_COLUMNS` todavía no conoce las columnas nuevas. Falla con «Schema version mismatch: members» antes de
  escribir nada.
- **Respaldos hechos después de la migración:** traen las columnas nuevas, pero no `memberAreas`, que sigue vacía.
  `main` los restaura.
- **Con F1:** se aceptan los dos tipos.
- **Conviene que este intervalo sea corto.**

**Pruebas:**

- `scripts/check-evolution-production-migration.test.mjs` (sin base) cubre:
  - la gramática positiva y negativa;
  - el hash alterado;
  - 0023 desde 0022 y 0022 + 0023 desde 0021, con una falla en 0023 que también revierte 0022;
  - la auditoría posterior frente a una restricción ausente, cambiada, validada o de más;
  - un índice o una columna con otra definición;
  - el esquema parcial.
- `scripts/migration-0023-sql.test.ts` cubre el SQL, el diario y el hash.
- `scripts/check-evolution-0023-database.mjs` (trabajo de base del CI y ensayo local) corre el operador real contra
  PostgreSQL:
  - crea su propia base `daybook_ticket`, la migra a 0021 y carga 3.000 personas;
  - comprueba que la ventana falla con `55P03` ante una lectura larga y que la simulación no deja nada;
  - aplica 0022 y después 0023;
  - comprueba que `relfilenode` no cambia y que el catálogo tiene `convalidated=false`;
  - prueba las escrituras rechazadas (`23503`, `23514`, `23505`);
  - comprueba que la auditoría detecta un `VALIDATE`, una FK borrada o cambiada, un índice cambiado, una restricción
    de más y un valor por defecto cambiado.

  Si el catálogo real no coincide, imprime las definiciones de PostgreSQL para corregirlo.
- **Simulacro de recuperación:** clona vacía la tabla `memberAreas` mientras no esté en el formato de respaldo, para
  conservar la FK `members_area_owner` en el esquema aislado.

**En la ventana:** [VENTANA_0023.md](VENTANA_0023.md). El coordinador actualiza el envoltorio privado `prod-run.sh`
para que admita `--through=0023`. Esa copia no está en Git.

## 0024: origen de la prioridad y foto del solicitante (F2)

0024 (`0024_ticket_priority_source`, fecha `1793912017000`, SHA-256
`2f03d27c3f26fb0f815fec58e36eced462f3992d95a6265eb7b56eae1e155b4a`) es el archivo de la rama de F2 (commit `1f1619c`),
byte a byte, aprobado y congelado en la revisión de F2 (r1). Llega a `main` en su propio PR de infraestructura,
**antes** que el código de F2 (PR #165). Es aditiva:

- **Cinco columnas en `tickets`:**
  - `prioritySource`, `text NOT NULL DEFAULT 'default'`;
  - `requesterTier`, `requesterJobTitle`, `requesterAreaId` y `requesterAreaName`, `text` nulas (la foto del
    solicitante al crear el ticket).
- **Dos columnas en `ticketSlaOutcomes`:** `initialPriority` y `finalPriority`, `text` nulas.
- **Tres CHECK `NOT VALID`:**
  - `tickets_priority_source`: `default`, `tier` o `manual`;
  - `tickets_requester_tier`: `low`, `normal` o `high` (o NULL);
  - `ticket_sla_outcomes_priorities`: las dos prioridades en `low`, `normal`, `high` o `urgent`, con `AND`. Una NULL no
    deja pasar un valor inválido en la otra (`NULL AND false` es `false`).
- **Nada más:** ni tablas, ni índices, ni FK. `requesterAreaId` es una foto histórica; no bloquea ni lee `memberAreas`.
- **Sin reescritura ni barrido:** las columnas tienen un valor por defecto constante o son NULL, y `NOT VALID` no lee
  las filas existentes, que cumplen por construcción (`'default'` y NULL). El ensayo lo mide: el `relfilenode` de
  `tickets` y de `ticketSlaOutcomes` no cambia.

**Bloqueos.** No hay reescritura, pero la ventana sí pausa a la app:

- **Escrituras:** el operador bloquea todas las tablas públicas en `SHARE ROW EXCLUSIVE` desde el inicio hasta el
  `COMMIT`. Cualquier escritura espera ese tiempo. El ensayo lo mide como `blockedMs`, con un escritor concurrente
  sobre `tickets`.
- **Lecturas de `tickets` y `ticketSlaOutcomes`:** cada `ALTER TABLE` toma `ACCESS EXCLUSIVE` y lo conserva hasta el
  `COMMIT`, incluida la verificación posterior (huellas de todas las tablas). El ensayo lo mide como `readBlockedMs`,
  con un lector concurrente.
- **`lock_timeout` de 3 s:** una lectura larga sobre `tickets` o `ticketSlaOutcomes` (el balance mensual o un
  respaldo, por ejemplo) hace fallar la ventana entera con `55P03` y no cambia nada. Mientras espera, ese intento
  fallido también pausa las escrituras y las lecturas de la tabla en espera hasta 3 s (`failedAttempt` en el ensayo).

**`lock_timeout` en todos los caminos (confirmado).** `runEvolutionMigrationOperator` ejecuta, justo después del
`BEGIN` y antes de cualquier lectura de catálogo, bloqueo consultivo, `LOCK TABLE` o DDL:
`SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='45s'; SET LOCAL idle_in_transaction_session_timeout='60s'`,
y `transaction_timeout='180s'` en PostgreSQL 17. Vale para `--audit`, `--dry-run` y `--apply`. El migrador corre
dentro de esa misma transacción (su `BEGIN`/`COMMIT` se convierte en un savepoint), así que sus `ALTER TABLE` heredan
el límite. Ninguna sentencia posterior lo cambia ni lo restablece. No hizo falta cambiar el operador. Lo fijan:

- una prueba sin base, para los tres modos, con 0007 y con 0024;
- el ensayo real, con `55P03` tras unos 3 s en `--audit` (detrás de un `ACCESS EXCLUSIVE`), en `--apply` (detrás de
  un lector de `tickets`, y detrás de un lector de `ticketSlaOutcomes`) y en `--dry-run`.

**Gramática, solo en el índice 24** (`analyzeEvolutionSql`, catálogo `TICKET_PRIORITY_SOURCE_CATALOG`):

- Solo `ALTER TABLE` sobre `tickets` y `"ticketSlaOutcomes"`.
- `ADD COLUMN` solo admite las siete columnas revisadas, cada una con su texto exacto y una sola vez. Falla con
  `unexpected_evolution_column` otro tipo, otro valor por defecto, otra nulabilidad, un `REFERENCES` en línea, otra
  columna o una columna en otra tabla.
- `ADD CONSTRAINT` solo admite los tres CHECK revisados, cada uno en su tabla, con su texto exacto y una sola vez.
  Falla con `unexpected_ticket_constraint` un CHECK con otra lista, con `OR`, sin `NOT VALID`, con otro nombre o en
  otra tabla, y también una FK.
- `VALIDATE CONSTRAINT`, `ALTER COLUMN` y cualquier otra subcláusula fallan con `unsupported_evolution_ddl`. `CREATE
  INDEX` falla con `unexpected_evolution_index`; `CREATE TABLE`, escrituras de datos y `DROP` también se rechazan.
- El archivo completo debe crear exactamente las siete columnas y los tres CHECK (`reviewed_catalog_mismatch`,
  comprobado por `analyzeReviewedEvolutionFile`). Las mismas sentencias en otro índice se rechazan.

**Catálogo revisado.** Las definiciones son las de PostgreSQL 17 (`pg_get_constraintdef(oid,true)`). Se comparan
token por token, como en 0023:

| Objeto | Definición | `convalidated` |
| --- | --- | --- |
| `tickets_priority_source` | `CHECK ("prioritySource" = ANY (ARRAY['default'::text, 'tier'::text, 'manual'::text])) NOT VALID` | `false` |
| `tickets_requester_tier` | `CHECK ("requesterTier" = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text])) NOT VALID` | `false` |
| `ticket_sla_outcomes_priorities` | `CHECK (("initialPriority" = ANY (ARRAY['low'::text, …, 'urgent'::text])) AND ("finalPriority" = ANY (ARRAY['low'::text, …, 'urgent'::text]))) NOT VALID` | `false` |

| Columna | Tipo | NOT NULL | Valor por defecto |
| --- | --- | --- | --- |
| `tickets.prioritySource` | `text` | sí | `'default'::text` |
| `tickets.requesterTier`, `requesterJobTitle`, `requesterAreaId`, `requesterAreaName` | `text` | no | ninguno |
| `ticketSlaOutcomes.initialPriority`, `finalPriority` | `text` | no | ninguno |

La forma de la tercera definición (cada operando del `AND` entre paréntesis) sale de las reglas del deparser de
PostgreSQL. La confirman el trabajo de base del CI y el ensayo. Si no coincide, el ensayo imprime lo que muestra
PostgreSQL: **no aplicar en producción** hasta corregir el catálogo en un PR revisado.

**Qué comprueba el operador:**

- **Al aplicar** (después del migrador y antes del `COMMIT`):
  - los tres CHECK existen (`evolution_constraint_missing`);
  - siguen con `convalidated=false` (`unexpected_evolution_constraint_validation`);
  - tienen su definición exacta, no son `DEFERRABLE` y son de tipo `c` (`evolution_constraint_definition_mismatch`);
  - las siete columnas tienen el tipo, la nulabilidad y el valor por defecto del catálogo
    (`evolution_added_column_schema_mismatch`);
  - en `tickets` y `ticketSlaOutcomes` no aparece ninguna restricción (una FK, por ejemplo) ni ningún índice fuera del
    catálogo (`unexpected_evolution_constraint`, `unexpected_evolution_index`).

  Además siguen las comprobaciones de siempre: columnas originales intactas, ningún ticket con otro origen o con foto
  del solicitante, ningún resultado de SLA con prioridades (`unexpected_evolution_backfill`) y huellas de todas las
  tablas.
- **En `--audit`, y en `--dry-run` y `--apply` sobre una base ya migrada:** los tres CHECK (existencia, definición y
  `convalidated`) y las siete columnas. Así, un CHECK borrado, cambiado, validado o vuelto a crear sin `NOT VALID`, o
  una columna con otro tipo o valor por defecto, impiden `already_applied_no_changes`. Igual que en 0023, una FK o un
  índice agregados a mano después en `tickets` o `ticketSlaOutcomes` solo se detectan al aplicar, no en `--audit`.
- **Antes de aplicar:** no existe ninguna de las columnas ni ninguno de los nombres del catálogo
  (`partial_evolution_schema_without_journal`).
- **Un byte distinto en el archivo** (`migration_source_hash_mismatch`) detiene el operador antes de consultar la base,
  aunque el campo `hash` del artefacto se haya ajustado al archivo alterado.

**Compatibilidad del código:**

- **`main` sin F2 tolera el esquema migrado:**
  - los `INSERT` de tickets nombran sus columnas, así que los tickets nuevos nacen con `'default'` y sin foto;
  - las respuestas de tickets a clientes pasan por la lista permitida `ticketResponse` (`lib/server.ts:353-367`), que
    no incluye las columnas nuevas;
  - la respuesta del `PATCH` de tickets (solo personal) devuelve la fila de `RETURNING *` completa
    (`lib/ticket-mutations.ts:373,410`). En el intervalo trae las claves nuevas con `'default'` y NULL, sin datos,
    porque `main` nunca las escribe. F2 aplica la lista permitida también ahí;
  - la exportación de negocio (solo administración) incluye las columnas nuevas, vacías.
- **El código de F2 no tolera la falta de las columnas:** las escribe al crear tickets y las lee al calcular la
  prioridad y el SLA. El orden es obligatorio: primero la migración, después el merge de F2
  ([VENTANA_0024.md](VENTANA_0024.md)).
- **Volver a `main` después de F2 tiene un límite de confidencialidad:** el `PATCH` de `main` devolvería al personal,
  agentes incluidos, el `requesterTier` real que F2 ya escribió. Ver la reversión en la ventana.

**Respaldos entre la migración y el merge de F2:**

- **Respaldos de antes de la migración:** el código de `main` no puede restaurarlos en la base migrada, porque su
  `ADDED_BACKUP_COLUMNS` no conoce las columnas nuevas de `tickets` ni de `ticketSlaOutcomes`. Falla con «Schema version
  mismatch: tickets» antes de escribir nada.
- **Respaldos hechos después de la migración:** traen las columnas nuevas, y `main` los restaura.
- **Con F2:** se aceptan los dos tipos (el caso `pre-0024-backup-restores-with-defaults` de F2).
- **Simulacro de recuperación:** 0024 no agrega FK, así que no necesita el ajuste que hizo falta para 0023.
- **Conviene que este intervalo sea corto.**

**Pruebas:**

- `scripts/check-evolution-production-migration.test.mjs` (sin base) cubre:
  - el hash fijado y el archivo alterado;
  - la gramática positiva y negativa: CHECK con otra lista o sin `NOT VALID`, `VALIDATE`, FK, columna con otro tipo o
    valor por defecto, índice, tabla y archivo incompleto;
  - 0024 desde 0023, y 0023 + 0024 desde 0022, con un `55P03` en la última sentencia que no deja nada;
  - la auditoría posterior frente a un CHECK ausente, validado o cambiado y a una columna cambiada;
  - la aplicación frente a una FK, un índice, un `VALIDATE`, un CHECK o una columna cambiados y un relleno;
  - el esquema parcial;
  - `lock_timeout` en los tres modos.
- `scripts/migration-0024-sql.test.ts` cubre el SQL, el diario y el hash (adaptada de la rama de F2).
- `scripts/check-evolution-0024-database.mjs` (trabajo de base del CI con 3.000 tickets, y ensayo local con 40.000)
  corre el operador real contra PostgreSQL:
  - crea su propia base `daybook_ticket`, la migra a 0023 y carga tickets, dos mensajes por ticket y resultados de SLA;
  - prueba el hash alterado y el `55P03` en los cuatro caminos, sin dejar nada;
  - con un disparador de eventos, inyecta durante la aplicación una FK, un `VALIDATE`, otro valor por defecto, otro
    tipo de columna y un índice, y comprueba que cada uno aborta antes del `COMMIT`;
  - aplica con un escritor y un lector concurrentes y mide `blockedMs`, `readBlockedMs` y `applyMs`;
  - comprueba el `relfilenode`, `convalidated=false`, la ausencia de relleno y las escrituras rechazadas (`23514`,
    `23502`);
  - comprueba que la auditoría detecta un `VALIDATE`, un CHECK ausente, con otra lista o sin `NOT VALID`, otro valor
    por defecto, otro tipo y el archivo alterado.

**En la ventana:** [VENTANA_0024.md](VENTANA_0024.md). El coordinador actualiza el envoltorio privado `prod-run.sh`
para que admita `--through=0024`. Esa copia no está en Git.

