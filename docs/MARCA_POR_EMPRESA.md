# Marca por empresa

Cada espacio puede presentarse con la identidad de su empresa. Todo se configura en **Ajustes del espacio → Marca**, solo por administradores y con la contraseña verificada hace poco.

## Qué se puede elegir

| Opción | Efecto |
| --- | --- |
| Color | Cualquier color de seis dígitos. El sistema deriva los tonos que se leen bien en claro y en oscuro (`lib/brand-theme.ts`). |
| Estilo | **Daybook** (el de la familia, con el color propio) o **Corporativo** (barra superior de la empresa, menú claro, formas rectas, sin el logo de Daybook). |
| Barra superior | Blanca o con el color de la empresa. Solo en corporativo. |
| Logo | PNG, JPG, WebP o SVG de hasta 5 MB. El navegador lo redibuja como un PNG pequeño y el servidor lo comprueba antes de guardarlo (`lib/brand-logo.ts`). Al subirlo, el formulario sugiere color, estilo y barra. |
| Nombre junto al logo | Apagarlo cuando el logo ya dice el nombre. |
| «Con tecnología de Daybook Ticket» | Una línea al pie. Apagada, Daybook no aparece. |
| Marca en la página de ingreso | Ver más abajo. Solo en espacios con dirección propia. |

## Dónde aparece

- **Escritorio y portal del cliente:** color, estilo, barra y logo.
- **Correos del espacio** (solo estilo corporativo): cabecera con el logo o el nombre, botón y enlaces en el color de la empresa y firma con su nombre. No dicen «Daybook» salvo la línea de crédito, si está encendida. Esto vale para los avisos de tickets y para la invitación y su recordatorio.
- **Página de ingreso** (solo estilo corporativo): barra de la empresa, botón en su color y su nombre en el título.

Con el estilo Daybook los correos siguen siendo los de la familia, y la página de ingreso solo toma el color cuando se abre desde una invitación.

## Lo que no cambia

- **El correo para restablecer la contraseña** es siempre el de Daybook: la cuenta de una persona es una sola aunque pertenezca a varios espacios.
- **La entrada común** (`/login`, sin dirección de espacio) es siempre la de Daybook.
- **El primer espacio** comparte su dirección (`/`) con la entrada común, así que no tiene una página de ingreso propia que marcar. Sus correos y sus invitaciones sí llevan su marca.
- **Los comunicados del Centro de control** (#154) conservan el aspecto Daybook: los envía Daybook a sus clientes, no la empresa a los suyos, así que no toman la marca del espacio aunque esté en estilo corporativo.
- **Los correos ya enviados** conservan el aspecto con que salieron; un reintento no los vuelve a redactar.
- **Las invitaciones que se envían desde el formulario de registro** (el borrador que arma el Apps Script) todavía usan el correo de la familia.

## La página de ingreso y la privacidad

Hay dos caminos hacia la página de ingreso de una empresa, y no son igual de privados:

1. **Un enlace de invitación.** Quien lo tiene fue invitado por esa empresa: la página muestra siempre su marca.
2. **La dirección del espacio** (`/w/<espacio>`). Cualquiera puede escribirla. Por eso la marca aparece ahí solo si un administrador enciende **«Mostrar la marca en la página de ingreso»**. Apagada (como viene), la página es la de Daybook, igual que para una dirección que no existe: no revela que el espacio existe ni de quién es.

Encendida, un visitante sin cuenta ve el nombre, el color y el logo de la empresa. Nada más: ni personas, ni tickets, ni si un correo tiene cuenta.

La página decide primero si muestra la marca y solo entonces lee el logo (hasta 200 KB). Apagada, un espacio con logo cuesta lo mismo que uno sin logo o que una dirección que no existe: el tiempo de respuesta no delata el logo y nadie puede forzar lecturas del logo sin sesión. Ver `loginCompany` en `lib/brand-identity.ts` y `scripts/marca-ingreso-logo.test.ts`.

## El logo en los correos

El logo viaja dentro del correo (no como enlace a una imagen), para que se vea aunque el programa de correo bloquee imágenes externas. Cada correo guarda una copia de lo que se envió, así que el logo va en los correos solo si pesa hasta 64 KB; si pesa más, se escribe el nombre de la empresa. Un logo de colores planos suele pesar menos de 20 KB.

## Respaldos

La tabla del logo (`workspaceLogos`, migración 0021) no entra en el respaldo propio de la app ni en la exportación del negocio. Tras una recuperación el espacio conserva color y estilo, y el logo hay que subirlo de nuevo.
