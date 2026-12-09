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
- **Pantalla inicial:** un catálogo de los componentes. La reemplaza el inicio de sesión en la entrega siguiente.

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
| M1 | Base: proyecto, tema, componentes, cliente de la API, CI | Esta entrega |
| M2 | Inicio de sesión, doble factor y activación por enlace (cambia el servidor) | Pendiente |
| M3 | Cliente: tickets, responder, ticket nuevo con fotos, equipos, requerimientos | Pendiente |
| M4 | Soporte: bandeja, responder, nota interna, asignar, estado y cierre | Pendiente |
| M5 | Calidad: pruebas de recorrido, accesibilidad, sin conexión, registro de caídas | Pendiente |
| M6 | Archivo instalable firmado y guía de instalación | Pendiente |
| M7 | Avisos nativos (necesita Firebase y una migración: decisión aparte) | Pendiente |
