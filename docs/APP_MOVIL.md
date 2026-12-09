# App móvil de Daybook Ticket

La app nativa vive en [`mobile/`](../mobile), dentro de este mismo repositorio. Es un proyecto [Expo](https://docs.expo.dev) (React Native, TypeScript) con su propio `package.json`, su propio lockfile y sus propias pruebas. La web no la compila, no la revisa y no la sube a Vercel.

## Decisiones

- **Para quién:** clientes y equipo de soporte, en una sola app. El servidor decide qué ve cada persona.
- **Plataforma:** primero Android. El mismo código sirve para iPhone, que se compila más adelante (este computador es Linux).
- **Tiendas:** todavía no. Las pruebas internas se hacen con un archivo instalable.
- **Sin proveedores nuevos por ahora:** no hay cuenta de Expo (EAS), de Firebase, de Apple ni de Google Play. Cada una se decide aparte.
- **Identificador de Android:** `cl.daybook.ticket`. Es provisional: se puede cambiar hasta el día en que la app se publique en una tienda, y después no.

## Qué trae la base (M1)

- **Tema de la familia:** los colores de `@daybook/design`, en claro y oscuro según el teléfono. `scripts/mobile-tokens.test.ts` falla si un color de la app deja de ser igual al del paquete de diseño.
- **Tipografía e íconos:** Geist y Lucide, los mismos de la web.
- **Componentes base** (`mobile/src/ui`): texto, botón, campo, insignia de estado, tarjeta, tarjeta de ticket con talón perforado, botón de ícono, pantalla y marca.
- **Cliente de la API** (`mobile/src/api/client.ts`): rutas siempre relativas al sitio configurado, validación de cada respuesta, ETag, y errores distintos para «sin conexión» y «el servidor rechazó».
- **Íconos de la app:** se dibujan desde el símbolo de la familia con `node scripts/build-mobile-icons.mjs`.

## Inicio de sesión (M2)

La app usa el mismo servidor que la web, sin cambios en él.

- **Sesión:** el servidor entrega la sesión en cookies. La app las guarda en el almacén seguro del teléfono (Keystore en Android) y las manda ella misma en cada petición; no usa las cookies del sistema.
- **`Origin`:** el servidor usa esa cabecera para distinguir sus propias páginas de las de otro sitio. La app no es un navegador, así que declara el único origen con el que habla: el sitio configurado. Las rutas son siempre relativas a ese sitio, de modo que la sesión nunca viaja a otra dirección.
- **Doble factor:** si la cuenta lo tiene, la app pide el código de la aplicación autenticadora o un código de recuperación.
- **Espacios:** después de entrar, la app pregunta al servidor a qué espacios pertenece la persona y con qué rol. Lo que cada rol puede ver lo decide siempre el servidor.
- **Ver la contraseña:** el campo tiene un botón para mostrar lo escrito antes de entrar. En el teclado del teléfono una contraseña oculta se equivoca con facilidad, y el servidor solo responde que el correo o la contraseña no coinciden.
- **Activar la cuenta y cambiar la contraseña** siguen en la web: el enlace de invitación abre el navegador y, una vez creada la contraseña, la persona entra en la app.

## Pantallas del cliente (M3)

- **Inicio:** saludo, «Nuevo ticket», la confirmación del celular la primera vez, los tickets en curso y los requerimientos con su línea de seguimiento.
- **Mis tickets:** todos los tickets de la persona, filtrados por estado, con «Ver más antiguos».
- **Ticket:** estado, equipo, seguimiento del requerimiento (con «Confirmar recepción»), la conversación y la respuesta. En un ticket cerrado no se responde: se ofrece crear uno nuevo.
- **Nuevo ticket:** una falla o consulta (sobre un equipo o no) o un requerimiento.
- **Equipos:** los equipos asignados, completar el número de serie que falte y registrar el propio.
- **Avisos y cuenta.**

La app pregunta por novedades cada 15 segundos mientras está abierta (el servidor responde 304 si no cambió nada) y deja de preguntar en segundo plano.

**Modelo compartido con la web:** los estados, el número de ticket y las reglas del celular se importan directo de `lib/` (archivos sin dependencias, vía `@shared/*`). Lo que no se puede importar se copia en `mobile/src/data/labels.ts`, y `scripts/mobile-labels.test.ts` falla si deja de coincidir.

**Pendiente en estas pantallas:** adjuntar fotos (M3b), el formato de los mensajes escritos con Markdown (hoy se ven como texto) y descargar adjuntos.

## Pantallas del equipo de soporte (M4)

- **Bandeja:** colas con su cuenta (Sin asignar, En proceso, Míos, Vencidos, Solucionados, Todos) y búsqueda por asunto, persona o número. Cada ticket muestra quién pide, su empresa, la prioridad y cuándo vence.
- **Ticket:** quién pide y su empresa, su celular (un toque llama), su equipo, el responsable, la conversación con las notas internas y el redactor con la elección siempre a la vista: **respuesta al cliente** o **nota interna**.
- **Acciones:** «Tomar este ticket», cambiar el responsable, la prioridad y el estado (solucionado, cerrado, reabrir), con las mismas reglas del servidor.
- **Avisos** con su cuenta en la pestaña, y **cuenta.**

Si otra persona cambió el ticket primero, el servidor rechaza el cambio y la app muestra su mensaje y vuelve a cargar.

**Pendiente en estas pantallas:** el seguimiento de requerimientos (etapas, retrasos y entrega), crear tickets a nombre de un cliente, respuestas guardadas y las acciones que el servidor protege con una nueva verificación de identidad.

## Calidad (M5)

- **Tema oscuro y letra grande:** `mobile/.maestro/capturas/` recorre las pantallas sin cambiar datos y saca capturas. Se revisaron en oscuro y con la letra del sistema al 150 %; de ahí salieron los ajustes de la línea de seguimiento, las tarjetas y las pestañas.
- **Accesibilidad:** `python3 mobile/scripts/auditar-accesibilidad.py "<pantalla>"` revisa la pantalla que muestra el emulador: cada control que se toca debe tener un nombre para el lector de pantalla y medir al menos 48 dp. Todas las pantallas pasaron.
- **Sin conexión:** la app avisa que lo que se ve puede no estar al día, un ticket que no cargó ofrece «Reintentar» y, al volver la conexión, lo que mostraba un error se vuelve a pedir solo. Lo que la persona escribió en una respuesta que no salió se conserva.
- **Formato de los mensajes:** negrita, énfasis, código, listas, títulos y citas. Un enlace siempre muestra su dirección y no se abre desde la app.

**No comprobado todavía:** TalkBack con una persona usándolo, un teléfono real, la letra al 200 % y el registro de caídas (necesita un proyecto de Sentry).

## El instalable de Android (M6)

**Permisos:** la app pide solo internet (y saber si hay red). La plantilla de Expo traía cuatro más que no se usan (archivos, superposición de pantalla, vibración y huella): están bloqueados en `mobile/app.json`. Las copias de seguridad de Android están apagadas para la app, de modo que la sesión no sale del teléfono.

**Firma:** Android solo instala una actualización si viene firmada con la misma llave que la versión instalada. Esa llave es de la persona responsable y **no vive en este repositorio**.

- Sin llave, la versión instalable se firma con la llave pública de pruebas de Android. Sirve para ensayar en un emulador o en un teléfono propio. No se reparte: cualquiera puede firmar con esa llave.
- Con llave, `mobile/plugins/with-release-signing.js` la toma de cuatro propiedades de Gradle, que se guardan en `~/.gradle/gradle.properties` del computador que compila:

```properties
DAYBOOK_RELEASE_STORE_FILE=/ruta/privada/daybook-ticket.jks
DAYBOOK_RELEASE_STORE_PASSWORD=…
DAYBOOK_RELEASE_KEY_ALIAS=daybook-ticket
DAYBOOK_RELEASE_KEY_PASSWORD=…
```

La llave se crea una sola vez, con una contraseña que elige y guarda la persona responsable:

```sh
keytool -genkeypair -v -keystore daybook-ticket.jks -alias daybook-ticket -keyalg RSA -keysize 4096 -validity 10000
```

Si la llave o su contraseña se pierden, la app instalada no se puede actualizar: habría que desinstalarla y repartir otra. Conviene guardar una copia fuera de este computador, junto con los respaldos.

**Compilar** (la dirección de Daybook queda dentro de la app):

```sh
cd mobile && npx expo prebuild --platform android
cd android && EXPO_PUBLIC_DAYBOOK_URL=https://[dominio] ./gradlew :app:assembleRelease
# → app/build/outputs/apk/release/app-release.apk
```

**Antes de repartirla** falta decidir la dirección definitiva (el dominio propio), el identificador `cl.daybook.ticket` y subir `version` y `android.versionCode` en `mobile/app.json` en cada entrega.

## Probar en Android

Hace falta Java 17 y el SDK de Android con un emulador. Con la web compilada (`npm run build` en la raíz):

```sh
# 1. Un Daybook local desechable, con datos ficticios (borra la base que se le indique: solo daybook_e2e*)
DAYBOOK_E2E_DATABASE_URL=postgresql://…/daybook_e2e_mobile node scripts/mobile-dev-backend.mjs
# 2. La app, apuntando a ese servidor a través de `adb reverse tcp:5181 tcp:5181`
cd mobile && EXPO_PUBLIC_DAYBOOK_URL=http://127.0.0.1:5181 npx expo run:android
# 3. Los recorridos: inicio de sesión (cuenta del equipo) y cliente (cuenta de la clienta ficticia)
maestro test -e EMAIL=… -e PASSWORD=… .maestro/entrar.yaml
maestro test -e EMAIL=… -e PASSWORD=… .maestro/cliente.yaml
maestro test -e EMAIL=… -e PASSWORD=… .maestro/soporte.yaml   # sobre datos recién creados
```

Los accesos ficticios (dos cuentas del equipo y una clienta con su equipo y tres solicitudes) quedan en `mobile/.dev-backend.json`, que Git ignora y que deja de servir cuando se borra la base.

## Cómo se trabaja

Dentro de `mobile/`:

```sh
npm ci
npm run check        # lint, tipos y pruebas
npm run web          # vista previa en el navegador, a tamaño de teléfono
```

Para instalar un paquete se usa `npx expo install <paquete>`, que elige la versión compatible con la versión de Expo. Antes de usar una API de Expo se lee la documentación de la versión instalada: cambia en cada versión (ver `mobile/AGENTS.md`).

`EXPO_PUBLIC_DAYBOOK_URL` es la dirección de Daybook Ticket a la que se conecta la app. Es pública por diseño (queda dentro de la app): es una dirección, nunca un secreto. Solo se acepta `https`, salvo un servidor local mientras se desarrolla.

## La web y Vercel no ven la app

`mobile/` está en `.vercelignore`, fuera del `tsconfig.json` y del ESLint de la web. Las pruebas de la raíz que comparan la app con la web (`scripts/mobile-*.test.ts`) importan archivos de `mobile/`, así que también quedan fuera del `tsconfig.json` de la web: en Vercel esos archivos no existen y la compilación fallaría al revisar tipos. Esas pruebas igual corren en `npm run test:unit`.

## Qué revisa CI

El trabajo `mobile` instala con el lockfile, corre lint, tipos y pruebas, y arma el paquete de JavaScript para Android. No usa teléfono, emulador, llave de firma, credenciales de tiendas ni un servidor de Daybook.

Las pruebas incluyen el contraste de cada par de texto y fondo en los dos temas (WCAG AA, 4,5:1).

## Lo que nunca va al repositorio

El repositorio es público. No se suben la llave de firma de Android (`*.jks`, `*.keystore`), `google-services.json`, archivos `.env` ni ninguna clave. La llave de firma queda bajo custodia privada de la persona responsable: si se pierde, no se puede actualizar la app publicada.

## Entregas

| Entrega | Contenido | Estado |
| --- | --- | --- |
| M0 | Prototipo navegable de las pantallas | Publicado para revisión |
| M1 | Base: proyecto, tema, componentes, cliente de la API, CI | Hecha |
| M2 | Inicio de sesión y doble factor, sin cambios en el servidor | Hecha |
| M3 | Cliente: tickets, responder, ticket nuevo, equipos, requerimientos, avisos | Hecha |
| M3b | Fotos adjuntas en tickets y respuestas | Pendiente |
| M4 | Soporte: bandeja, responder, nota interna, asignar, estado y cierre | Hecha |
| M5 | Calidad: tema oscuro, letra grande, accesibilidad, sin conexión, formato de mensajes | Hecha (falta el registro de caídas) |
| M6 | Instalable: permisos mínimos y firma con la llave de la persona responsable | Preparado; falta la llave y la dirección definitiva |
| M7 | Avisos nativos (necesita Firebase y una migración: decisión aparte) | Pendiente |
