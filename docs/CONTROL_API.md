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
