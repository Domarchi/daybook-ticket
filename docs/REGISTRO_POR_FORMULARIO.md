# Registro por formulario

Decisiones del 2 de diciembre de 2026: las personas se registran escaneando el QR del formulario de Google «Registro de trabajadores para Daybook». El formulario sirve para Daybook Parte Diario y para Daybook Ticket, y **no todos usan ambos**: el administrador decide quién entra a Ticket. Nadie recibe acceso solo por responder.

Este documento prepara la función: **no la publica ni la activa.** Necesita la migración 0020 aplicada en una ventana, la fusión del PR y que un administrador conecte el formulario, cada paso con la orden expresa de la persona responsable. Las cuentas de Parte Diario quedan fuera de este flujo.

## Cómo funciona

1. Alguien responde el formulario.
2. El script del formulario (`integrations/google-form/registro-daybook.gs`) manda a Daybook nombre, Gmail, celular, cargo, oficina o terreno, y empresa u obra. **El RUT y la fecha de nacimiento no salen del formulario**: Daybook rechaza cualquier campo que no esté en esa lista.
3. La respuesta aparece en **Equipo y clientes → Registro por formulario → Por decidir**, con la empresa ya elegida si lo que escribió coincide con una empresa de Daybook.
4. Decides, de a una o marcando varias:
   - **Dar acceso a Ticket** (con Gmail): la respuesta pasa a «Aprobada». En la siguiente revisión del script (cada hora, de 8 a 20 h) Daybook crea la invitación y el script le escribe a la persona desde tu Gmail con su enlace. Para no esperar, en el editor de Apps Script ejecuta `enviarAprobadasAhora`.
   - **Invitar y copiar enlace** (sin Gmail): escribes un correo suyo, Daybook crea la invitación al instante y te muestra el enlace y un mensaje listo para WhatsApp. El enlace se muestra una sola vez.
   - **No usa Ticket:** la respuesta queda en «No usan Ticket». Puedes cambiar de opinión después.
5. Si el correo ya tenía cuenta en el espacio, la respuesta queda como «Ya tenía cuenta» y no se crea nada.

- La invitación es de cliente, **sin equipo**: la persona registra su equipo la primera vez que entra («Confirma tu equipo»).
- La cuenta guarda el celular del formulario cuando es un celular chileno válido. Igual que en cualquier invitación, la persona lo confirma o lo corrige la primera vez que entra.
- Vence a las 72 horas, como todas. Si vence, o si el correo no le llegó, renuévala en «Enlaces de invitación».
- Daybook no envía correos: los escribe tu Gmail. El correo de la app sigue apagado.
- El correo es el **molde de invitación de la familia Daybook** (`lib/invitation-email.ts`): cabecera con el símbolo y DAYBOOK TICKET, botón «Activar mi cuenta», usuario, vencimiento y dirección de entrada, tres pasos y el aviso de seguridad, con versión en texto plano. Daybook lo manda ya armado junto con el enlace; el script solo adjunta el símbolo y lo envía (o lo deja en Borradores) con el nombre «Soporte TI · Daybook». La invitación que envía la propia app usa el mismo molde, y Parte Diario tiene su variante (`product: 'parte-diario'`).
- Gmail personal limita cuántos correos puede enviar un script por día (alrededor de 100 destinatarios). El script no pide más invitaciones de las que puede enviar ese día y sigue al día siguiente.
- Las llamadas del script quedan a nombre del administrador que configuró el formulario. Si esa persona deja de administrar el espacio, el script recibe un error hasta que otro administrador lo vuelva a configurar.

## Conectar el formulario

1. **En Daybook,** Equipo y clientes → Registro por formulario → **Generar clave.** Pide verificar tu contraseña. Copia la clave: solo se muestra una vez.
2. **En el formulario de Google,** menú ⋮ → **Apps Script.** Pega el contenido de `integrations/google-form/registro-daybook.gs` y guarda.
3. **Configuración del proyecto → Propiedades del script,** agrega:
   - `DAYBOOK_URL`: la dirección de Daybook, por ejemplo `https://daybook-ticket.vercel.app`, sin barra final.
   - `DAYBOOK_KEY`: la clave del paso 1.
   - `MODO_CORREO`: `borrador` (deja los correos en Borradores de tu Gmail para que los revises y envíes) o `enviar`.
4. En el editor, elige la función **`instalar`** y ejecútala. Google pide permisos para leer el formulario, conectarse a Daybook y usar tu Gmail. Al final, el registro de ejecución muestra `Daybook respondió 200`.
5. En Daybook, cambia el estado a **Recibiendo respuestas.**
6. Ejecuta **`mandarPendientes`** una vez para enviar las respuestas que llegaron antes de instalar el script.

Empieza con `MODO_CORREO = borrador`: revisa los primeros borradores en tu Gmail y envíalos. Cuando confíes en el flujo, cambia a `enviar`.

## Cuidados

- **Comparte el QR solo con tu gente.** Aunque nadie entra sin tu decisión, las respuestas traen datos personales.
- **La clave del formulario es una credencial.** Si alguien más la vio, usa «Cambiar clave» y pega la nueva en el script: la anterior deja de funcionar al instante.
- **Empresa u obra:** si en el formulario es una lista con los mismos nombres de Daybook, casi todas las respuestas llegan con la empresa elegida.
- Las solicitudes no forman parte de los respaldos ni de la exportación: son una cola de entrada. Las cuentas que crean sí se respaldan.
- Para detener todo, cambia a **Apagado**: el script reintenta cada hora y nada se pierde.

## Por qué cada hora

El script avisa a Daybook en el momento en que llega cada respuesta. La revisión de cada hora reintenta lo que falló y recoge las aprobadas; solo corre de 8 a 20 h, para que la base de datos no se despierte de noche.

## Recordatorios de activación y planilla «Cuentas Daybook» (17 dic 2026)

- **Recordatorios.** En Ajustes del espacio → General → Notificaciones, la casilla «Recordar a quienes no activan su cuenta» (apagada por defecto). Con ella, la revisión periódica de avisos (cada 30 min) busca a las personas invitadas cuyo enlace venció, crea un enlace nuevo y envía el correo «Recordatorio: activa tu cuenta» (evento `invitation_reminder`, mismo molde que la invitación). Como máximo 3 recordatorios, separados al menos 3, 4 y 7 días del correo anterior, solo de lunes a viernes de 9:00 a 19:00 (Santiago) y hasta 10 por revisión. No se envía a cuentas marcadas como prueba, a quien ya activó ni a un correo cuyo último envío rebotó. Renovar a mano un enlace cancela los recordatorios en cola.
- **Rebotes.** Si el proveedor informa que una invitación o un recordatorio rebotó, cada propietario y administrador activo recibe un correo «Invitación no entregada» con el correo afectado y un enlace a Equipo y clientes (evento `invitation_bounced`, uno por envío rebotado). Esa persona deja de recibir recordatorios hasta que se le envíe una invitación que sí llegue.
- **Planilla.** El script del formulario pide `{"accounts": true}` con la misma clave (solo lectura, sin enlaces; funciona también con el registro apagado) y, en cada revisión de 8 a 20 h, escribe en la pestaña «Cuentas Daybook» la columna «Estado» (Activa, Invitación enviada, Enlace vencido, Correo rebotó, Acceso revocado) y, mientras la invitación sigue pendiente, «Enlace vence». Busca cada fila por «Correo de acceso»; no agrega filas ni toca las notas. Para usarlo hay que pegar la versión nueva de `registro-daybook.gs` en el editor del formulario y autorizar el acceso a Hojas de cálculo la primera vez (ejecutando `actualizarCuentas`).

## Pregunta «¿Qué apps vas a usar?» (19 dic 2026)

- Casillas obligatorias después de «Empresa u obra»: Daybook Ticket (soporte TI), Daybook Parte Diario y Daybook Travel. Se creó con `agregarPreguntaApps()` (re-ejecutable: no la duplica).
- Al enviar, `repartirEnPestanas` agrega a la persona (nombre, correo, celular, empresa u obra y una nota con la fecha) en la pestaña de cada app marcada: «Cuentas Daybook», «Cuentas Parte Diario» y «Cuentas Travel». No la repite si su correo ya está; usa la primera fila libre del listado o inserta una antes del «Resumen», así los conteos y gráficos la incluyen.
- Solo quien marca Ticket se manda a Daybook Ticket; las demás quedan marcadas `sin_ticket` en las propiedades del script. Las respuestas anteriores a la pregunta siguen el camino de siempre (Ticket).

## CI local (19 dic 2026)

Mientras GitHub Actions no pueda correr (cuenta bloqueada por facturación), `scripts/ci-local.sh <PR>` corre en este computador los mismos trabajos del CI (check, audit, database, recuperación, e2e y mobile) sobre la cabeza del PR, en una copia aparte con contenedores `postgres:17` desechables, y publica cada resultado en el commit como estado `ci-local/<trabajo>`. Database y recuperación necesitan `127.0.0.1:5432` libre (lo exigen sus guardas); e2e usa 55491/5191/5198.
