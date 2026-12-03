# Kit de lanzamiento: cómo llega Daybook a cada persona

Decisiones del 30 de noviembre de 2026:

- **Canal:** cada enlace personal se envía por **correo corporativo**, con combinación de correspondencia. El correo de Daybook sigue apagado.
- **Dirección:** **dominio propio** ([DOMINIO_PROPIO.md](DOMINIO_PROPIO.md)).
- **Ritmo:** **piloto** con un área y después el resto por grupos.
- **Anuncio:** lo hace **cada empresa cliente** antes de que llegue el enlace, para que nadie lo tome por un correo falso.

Los textos usan marcadores entre corchetes: `[Empresa]`, `[dominio]`, `[remitente]`, `[fecha]`. Reemplázalos antes de enviar.

## Orden de la semana

| Paso | Qué | Quién | Listo cuando |
| --- | --- | --- | --- |
| 1 | Ventana de migraciones 0017–0020 ([VENTANA_0017_0020.md](VENTANA_0017_0020.md)); después, fusionar #95, #103 y #111 | Responsable, con orden expresa | Auditoría posterior en `PASS` y salud con el SHA nuevo |
| 2 | Dominio propio ([DOMINIO_PROPIO.md](DOMINIO_PROPIO.md)) | Responsable o quien administra el DNS | Las comprobaciones de ese documento pasan |
| 3 | Empresas creadas y planilla del piloto con celular y serie | Administrador | «Revisar archivo» sin problemas |
| 4 | Anuncio de la empresa del piloto (texto 1) | Jefatura o RR.HH. del cliente | Enviado al menos un día antes |
| 5 | Importar el piloto y enviar los enlaces (texto 2) | Administrador | Todos los correos enviados |
| 6 | Piloto: 3 a 5 días hábiles | Equipo de soporte | Criterios de salida cumplidos |
| 7 | Resto de las empresas, un grupo por día (textos 1 y 2) | Administrador | «Invitaciones pendientes» cerca de cero |

**El dominio cambia antes del paso 5.** Los enlaces se generan con la dirección vigente en ese momento.

## Piloto

- **Quiénes:** un área de 10 a 30 personas de una empresa, con alguien de esa área que reporte lo que vea.
- **Qué mirar cada día:**
  - cuántas personas activaron su cuenta (filtro «Invitaciones pendientes»);
  - cuántas confirmaron su celular («sin confirmar» en el directorio);
  - equipos «Sin serie» en Equipos;
  - errores en los registros de Vercel.
- **Salir del piloto cuando:**
  - al menos el 80 % activó su cuenta;
  - nadie quedó bloqueado más de un día;
  - no hubo errores nuevos en Vercel;
  - las dudas repetidas ya están en la guía o en el centro de ayuda.

## Texto 1: anuncio de la empresa cliente

Lo envía la jefatura o RR.HH. de `[Empresa]` a su gente, **antes** del enlace.

> **Asunto:** Desde el `[fecha]`, pide soporte TI en Daybook
>
> Hola:
>
> Desde el `[fecha]` las solicitudes de soporte TI (fallas, accesos, equipos y permisos) se piden en **Daybook**, el portal de soporte de `[Empresa]`.
>
> En los próximos días recibirás un correo de `[remitente]` con un **enlace personal** para activar tu cuenta. El enlace es solo tuyo, no lo reenvíes, y vence en 72 horas.
>
> Al entrar por primera vez te pediremos confirmar tu **celular** y el **número de serie** de tu equipo. La serie está en la etiqueta del fabricante, debajo o detrás del equipo. Tenlo a mano.
>
> La dirección es **https://`[dominio]`**. Daybook nunca te pedirá tu contraseña por correo.
>
> Gracias.

## Texto 2: invitación con el enlace personal

Lo envía el administrador por combinación de correspondencia, una persona por correo. Los campos salen del CSV «Descargar enlaces (CSV)» que da Daybook al importar o renovar: «Nombre», «Correo», «Empresa», «ID del equipo», «Enlace de invitación» y «Vence».

> **Asunto:** Activa tu cuenta de Daybook (soporte TI de `[Empresa]`)
>
> Hola «Nombre»:
>
> Este es tu enlace personal para activar tu cuenta en Daybook:
>
> «Enlace de invitación»
>
> Vence el «Vence». No lo reenvíes: quien lo abra puede crear tu cuenta.
>
> 1. Abre el enlace y elige una contraseña.
> 2. Confirma tu celular y, si te lo pide, el número de serie de tu equipo («ID del equipo»), que está en la etiqueta del fabricante.
> 3. Para pedir ayuda, toca **Nuevo ticket**.
>
> Después entra siempre por https://`[dominio]` con tu correo y tu contraseña.
>
> ¿El enlace venció o no funciona? Responde este correo y te enviamos uno nuevo.

## Texto 3: recordatorio a quien no activó

Para quienes siguen en «Invitaciones pendientes». Primero usa **Renovar vencidos** y descarga el CSV nuevo: los enlaces anteriores dejan de servir.

> **Asunto:** Tu enlace nuevo para Daybook
>
> Hola «Nombre»:
>
> Tu enlace anterior venció. Este es el nuevo, válido hasta el «Vence»:
>
> «Enlace de invitación»
>
> Toma 3 minutos: eliges una contraseña, confirmas tu celular y tu equipo, y listo.

## Cómo enviar con combinación de correspondencia

El CSV de Daybook usa «;» como separador y acentos en UTF-8, como lo abre Excel en español. Para evitar problemas, ábrelo en Excel y **guárdalo como .xlsx** antes de usarlo.

- **Outlook + Word (Microsoft 365):**
  1. Escribe el texto 2 en Word.
  2. En **Correspondencia → Iniciar combinación de correspondencia → Mensajes de correo electrónico**, elige la lista: **Usar una lista existente** y el .xlsx.
  3. Inserta los campos con **Insertar campo combinado**.
  4. Termina con **Finalizar y combinar → Enviar mensajes de correo electrónico**, con «Para» en la columna «Correo».
- **Gmail (Google Workspace):** si tu plan incluye la combinación de correspondencia de Gmail, sube el .xlsx a Hojas de cálculo, escribe el texto 2 y usa los campos «@Nombre», «@Enlace de invitación» y «@Vence». Si no la incluye, usa Outlook + Word o envía a mano a los grupos chicos.
- **Antes de enviar a todos,** combina una sola fila hacia tu propio correo y revisa que el enlace y la fecha se vean completos. No abras ni actives los enlaces de otras personas: el enlace crea la cuenta de quien lo use.

## En la oficina: tarjetas con QR y guía impresa

Para quien no lea el correo corporativo, o si prefieres entregar en mano:

- **Tarjeta personal:** «Imprimir tarjetas con QR» al importar o renovar. Cada tarjeta lleva el QR con el enlace de esa persona, así que se entrega en mano, como una llave ([GUIA_ADMINISTRADOR.md](GUIA_ADMINISTRADOR.md#en-papel-tarjetas-con-qr)).
- **Guía de uso** (A4, dos caras): `node scripts/print-guide.mjs` genera `outputs/impresos/guia-daybook.pdf`. Su QR general solo abre el inicio de sesión: sirve para el mural o la sala de reuniones, pero no crea cuentas.

No hay un QR único para que cualquiera cree su cuenta. Daybook solo crea cuentas con una invitación a nombre de cada persona.

## Cuidados con los enlaces

- **Un correo por persona.** Nunca envíes la lista completa ni pongas varios destinatarios en «Para» o «CC».
- **No adjuntes el CSV** ni lo dejes en carpetas compartidas. Bórralo cuando termines de enviar.
- **Si un enlace llegó a otra persona,** renuévalo de inmediato («Renovar enlace» en la fila de esa persona). El anterior deja de servir.
- **Contraseña olvidada:** «Enlace para nueva contraseña» en el directorio de accesos ([GUIA_ADMINISTRADOR.md](GUIA_ADMINISTRADOR.md#olvidó-su-contraseña)).

## Material para entregar

- **A la jefatura del cliente:** el texto 1 y la [guía del empleado](GUIA_EMPLEADO.md), de una página, o la guía impresa (`docs/impresos/guia-usuario.html`).
- **Al administrador:** este kit y la [guía del administrador](GUIA_ADMINISTRADOR.md).
- **Al equipo de soporte:** el [runbook de incidentes](RUNBOOK_INCIDENTES.md). En cada ticket, el celular del solicitante aparece bajo su correo.
