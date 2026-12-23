# API de control para el Centro de control

El **Daybook Centro de control** (repositorio privado `Domarchi/daybook-control`) es una app aparte, solo para el
propietario, que no se conecta a esta base: llama a `/api/control/*` con una firma HMAC. Esta app sigue siendo dueña
de sus datos, permisos, cuotas, correos y auditoría.

## Encender

En Vercel (proyecto daybook-ticket, Production):

- `DAYBOOK_CONTROL_KEY`: la clave compartida (32+ caracteres), la misma que `DAYBOOK_TICKET_CONTROL_KEY` en
  daybook-control.
- `DAYBOOK_CONTROL_MEMBER_ID`: el id del miembro administrador con cuya autoridad actúa el Centro (activo, rol
  propietario o administrador, con cuenta). Las acciones quedan en la auditoría de seguridad con su nombre y
  «(Centro de control)».

Sin cualquiera de las dos, todas las rutas responden 404.

## Seguridad

- Firma `daybook-control-v1` (`lib/control-signature.ts`, igual al de daybook-control, con vector de prueba común):
  método, ruta con consulta, sello de tiempo, nonce y hash del cuerpo.
- Reloj: ±5 minutos. Nonce: de un solo uso (guardado en `authRateLimit`, sin migración). Cuerpo: máx. 64 KB.
- Reenvíos y correcciones usan el freno `memberImport` y los mismos pasos que «Renovar invitación» del panel de
  equipo, bajo el candado de trabajo, re-leyendo a cada persona.
- La auditoría guarda `configuration_changed` con destino `control:<acción>:<detalle>` hasta que la migración 0022
  agregue acciones propias (la lista de acciones tiene una restricción CHECK, migración 0018).

## Rutas (E1)

| Ruta | Cuerpo | Respuesta |
| --- | --- | --- |
| `GET /api/control/ping` | — | `{app, version, workspace:{name}, features}` |
| `GET /api/control/accounts` | — | `{accounts:[{id,name,email,role,companyName,isTest,state,expiresAt,remindersSent,lastEmailAt,bouncedAt}], counts}` |
| `POST /api/control/accounts/resend` | `{preview:true, ids?}` | `{recipients, excluded}` |
| `POST /api/control/accounts/resend` | `{preview:false, ids}` (máx. 50) | `{queued, skipped}` |
| `POST /api/control/accounts/email` | `{memberId, email}` | `{ok:true}` |

Estados: `active`, `invited`, `expired`, `bounced`, `revoked` (los mismos de la planilla «Cuentas Daybook»).
Quedan fuera del reenvío: propietario, cuentas de prueba, activas, revocadas, rebotadas, correos no válidos, quien
ya recibió una invitación hace menos de 10 minutos y, si el administrador a cargo no es el propietario, las
invitaciones de administrador (la misma regla que el panel de equipo). La corrección de correo solo vale para una
invitación cuyo último correo rebotó y nunca para cuentas de prueba.

## Rutas (E2)

| Ruta | Cuerpo | Respuesta |
| --- | --- | --- |
| `GET /api/control/jobs` | — | `{jobs:[{id,name,description,schedule,enabled,switchable,lastStartedAt,lastSucceededAt,lastFailedAt,lastErrorCode,activity,dueNow?,withinSendingHours?}]}` |
| `POST /api/control/jobs` | `{id:'invitation_reminders', enabled}` | `{id, enabled}` |

Solo el interruptor de recordatorios de activación (la misma casilla de Configuración › Notificaciones) se cambia
desde el Centro; las demás tareas se muestran y siguen cambiándose en Ticket, con sus propias reglas. `dueNow` cuenta
a cuántas personas escribiría la próxima vuelta en horario de envío, con las mismas reglas, sin enviar nada.

## Rutas (E3, migración 0022)

| Ruta | Cuerpo | Respuesta |
| --- | --- | --- |
| `GET /api/control/campaigns` | — | `{available, sendingEnabled, campaigns:[{id,kind,subject,shortText,audience,channels,status,failureCode,scheduledAt,portalUntil,recipientCount,tracking}]}`; `status` es `scheduled`, `sent`, `cancelled` o `failed` (con `failureCode`: `workspace_quota_exceeded`, `workspace_paused`, `too_many_recipients`) |
| `POST /api/control/campaigns` | `{preview:true, kind, audience, channels}` | `{audience, mail, portal, excluded, sample, sendingEnabled, tooMany, companies}` |
| `POST /api/control/campaigns` | `{kind, subject, body, shortText, audience, channels, scheduledAt?, portalUntil?}` | `{id}` (201) |
| `POST /api/control/campaigns/cancel` | `{id}` | `{id, status:'cancelled'}` |

Dos cierres independientes: sin la migración 0022 las rutas responden 503 y no se lee nada; sin
`DAYBOOK_CAMPAIGNS_ENABLED=1` se puede previsualizar pero no crear, y la vuelta de 30 minutos no despacha nada.

- **Público:** `all`, `clients`, `team`, `pending` (invitaciones sin aceptar) o `company` (`companyId`). Nunca cuentas
  de prueba ni revocadas. «Informativo» (`info`) se salta a quien se dio de baja; «Aviso de servicio» (`service`) no.
- **Correo:** sale por el buzón (evento `campaign`), con el remitente, el ritmo, la cuota mensual y el seguimiento de
  entrega de siempre. El texto se arma al enviar; un comunicado cancelado ya no envía lo que quedaba en cola. El
  informativo lleva el enlace firmado `/baja?t=…` (no requiere sesión; solo agrega la baja).
- **Portal:** `GET /api/notices` (sesión de la persona) devuelve los avisos vigentes y los marca vistos;
  `POST /api/notices {id}` los cierra («Entendido»). Duran 7 días si no se indica otro fin.
- **Celular:** todavía no (el aviso al celular de Ticket está atado a los tickets); la ruta rechaza `push:true`.
- **Seguimiento:** en cola, aceptados por el proveedor, entregados, rebotados, fallidos, vistos y cerrados en el portal.
  Los «abiertos» no se registran (el proveedor no informa aperturas a esta app).


## Rutas (E4): invitar desde el Centro

`ping` anuncia `features: ['accounts','jobs','campaigns','companies','accounts.invite']`.

| Ruta | Cuerpo | Respuesta |
| --- | --- | --- |
| `GET /api/control/companies` | — | `{ok:true, companies:[{id,name,active}]}`: solo las empresas cliente del espacio de la clave |
| `POST /api/control/accounts/invite` | `{requestId, email, name, companyId, role:'requester', dryRun?}` | `{ok:true, outcome, accountId?, state?, expiresAt?, dryRun}` |

- `requestId`: UUID. `role` solo admite `'requester'` (la persona que abre tickets; Ticket la guarda como `client`
  con acceso `own` a su empresa). Agente, administrador y propietario nunca se crean desde el Centro. El cuerpo no
  admite otras claves.
- El correo se normaliza (minúsculas, sin espacios al borde). Un correo mal escrito o una empresa que no es del espacio
  son un resultado (`email_invalid`, `company_not_found`), no un error de la llamada.
- `outcome`: `invited` (creó la invitación y encoló el correo `invitation`, el mismo de «Invitar» y «Reenviar»),
  `would_invite` (solo `dryRun`), `already_active`, `already_invited` (no reenvía: para eso está
  `accounts/resend`; incluye invitaciones vencidas y cuentas revocadas, `state` dice cuál), `bounced` (el último
  correo rebotó: no invita; se corrige con `accounts/email`), `company_not_found`, `email_invalid` y
  `other_company` (la persona ya es de OTRA empresa del mismo espacio: no se mueve y no se dice cuál).
- Solo `invited`, `already_*` y `bounced` llevan `accountId` y `state`; `expiresAt` solo con `invited`/`expired`.
- La invitación es la de siempre (`createClientInvitation`, la misma del registro por formulario): misma fila de
  `members` e `invitations`, vencimiento de 72 horas, recordatorios y rebotes del buzón de Ticket sin lógica propia.
- Idempotencia: el mismo `requestId` dentro de 24 horas devuelve la misma invitación sin crear ni enviar otra (se
  reconoce por la fila de auditoría `control:invitation_created:center:owner:<requestId>:<cuenta>|<vencimiento>`, sin
  migración). Con otros datos responde 409. `dryRun` no escribe, no envía y no consume el `requestId`.
- Auditoría: `configuration_changed` con destino `control:invitation_created:center:owner:…` y el nombre del
  administrador «(Centro de control)».
- Límite: 30 invitaciones reales por minuto por clave (429) y 120 revisiones `dryRun` por minuto, en contadores
  separados.
- Aislamiento: el `ownerId` y la organización salen de la cuenta fija `DAYBOOK_CONTROL_MEMBER_ID`; empresa, correo y
  `requestId` se buscan solo dentro de ese espacio (caso `control-invite` de `check-tenant-isolation-database.mjs`).
