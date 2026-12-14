# Publicar Daybook Ticket en Google Play

Guía y textos para la primera publicación de la app Android. Las decisiones del responsable (14 dic 2026):
responsable visible **Daybook**, cuenta de desarrollador **personal**, identificador **`cl.daybook.ticket`**.

Nada de esto se hace solo: la cuenta, los pagos, las respuestas de los formularios y cada publicación los confirma la
persona responsable en Play Console.

## 1. Antes de empezar

| Qué | Estado |
| --- | --- |
| Cuenta de desarrollador personal (US$25, una vez) | La crea el responsable con su cuenta de Google y verifica su identidad. |
| Llave de subida | Creada (14 dic) y bajo custodia del responsable, fuera del repositorio. Certificado SHA-256 `25:38:BF:4C:78:E1:4E:E9:7E:09:26:1B:7A:EF:6D:3B:F1:C7:2F:91:25:FC:86:B6:CC:67:53:D4:7B:83:52:0E`. |
| Firma de apps de Google Play | Aceptarla al crear la app: Google guarda la llave de firma final; la nuestra es solo la de subida (si se pierde, se puede cambiar con Google). |
| Paquete | `.aab` firmado con la llave de subida (`./gradlew :app:bundleRelease`). |
| Política de privacidad | `https://daybook-ticket.vercel.app/privacidad` (cuando se cambie al dominio propio, actualizar la ficha). |
| Eliminación de cuenta | En la app (Cuenta → Eliminar mi cuenta) y en `https://daybook-ticket.vercel.app/eliminar-cuenta`. |
| Correo de contacto público | **Pendiente**: el responsable eligió «otro correo» y falta escribirlo (`lib/legal.ts`). |

## 2. Prueba cerrada obligatoria (cuenta personal)

Las cuentas personales creadas después de nov. 2023 deben hacer una **prueba cerrada con al menos 12 personas
inscritas durante 14 días seguidos** antes de pedir el acceso a producción.

1. En Play Console → *Prueba* → *Prueba cerrada* → crear un canal (por ejemplo «Equipo Daybook»).
2. Testers: una **lista de correos de Google** (cuentas Gmail o Google Workspace) de 12 o más personas del equipo y de
   clientes que ya usan Daybook. Cada una debe **aceptar la invitación desde el enlace de inscripción** y tener la app
   instalada durante los 14 días (no basta con agregarlas).
3. Subir el `.aab` al canal, completar la ficha (secciones 3 a 6) y enviar a revisión.
4. Pasados los 14 días con 12+ inscritos, responder el cuestionario de acceso a producción (qué se probó, cómo se
   reclutó a los testers, qué cambió con sus comentarios).

Recomendación: inscribir 15–20 personas para no quedar bajo 12 si alguien se sale.

## 3. Ficha de la tienda

**Nombre** (máx. 30): `Daybook Ticket`

**Descripción breve** (máx. 80):
`Pide soporte TI, sigue tus tickets y requerimientos, y atiende desde el teléfono.`

**Descripción completa** (máx. 4000):

```
Daybook Ticket es el portal de soporte TI de tu empresa en el teléfono. Las cuentas son por invitación: tu empresa te
da acceso.

Si necesitas ayuda
• Reporta una falla o pide un equipo, una cuenta o un permiso en pocos pasos.
• Agrega fotos de la pantalla, del mensaje de error o del equipo.
• Sigue cada ticket en una línea de avance: recibido, en revisión, solucionado.
• Mira tus requerimientos como un envío: solicitado, en gestión, listo, entregado, con su fecha comprometida.
• Conversa con el equipo de soporte y recibe avisos de cada respuesta.
• Revisa tus equipos asignados y evalúa la atención.

Si eres parte del equipo de soporte
• Bandeja con lo que espera responsable, tus tickets y los vencidos; filtros por empresa, prioridad y clasificación.
• Crea tickets a nombre de un cliente, asigna, cambia prioridad, estado y clasificación.
• Responde con fotos o con respuestas guardadas, o deja notas internas.
• Sigue los requerimientos por etapa, informa retrasos y registra entregas.
• Personas, empresas e inventario de equipos; resumen y métricas del equipo.

Seguridad
• Verificación en dos pasos con tu aplicación autenticadora.
• Sesiones abiertas a la vista y cierre a distancia.
• Sin publicidad ni rastreadores.
```

**Categoría:** Empresa (Business). **Etiquetas:** soporte, productividad.

**Contacto:** correo de contacto (pendiente, ver sección 1); sitio web `https://daybook-ticket.vercel.app`.

**Gráficos** (en `outputs/app-movil/tienda/`, generados con datos ficticios):

| Elemento | Medida | Archivo |
| --- | --- | --- |
| Ícono | 512 × 512 PNG | `icono-512.png` |
| Gráfico de funciones | 1024 × 500 | `grafico-1024x500.png` |
| Capturas de teléfono | 1080 × 2160 (proporción 2:1) | `captura-01…08.png` |

## 4. Acceso para la revisión de Google

La app exige una cuenta (no hay registro abierto). En *Contenido de la app → Acceso a la app* hay que dar a Google
**una cuenta de prueba** con instrucciones. Pendiente de decidir: crear en producción un cliente de prueba (por
ejemplo `revision.google@…`, empresa de prueba, sin datos reales), con contraseña que el responsable guarda y escribe
directamente en Play Console. Si la cuenta tiene doble factor, Google no podrá entrar: dejarla sin doble factor.

## 5. Seguridad de los datos (formulario)

| Pregunta | Respuesta |
| --- | --- |
| ¿Recopila o comparte datos? | Recopila: **sí**. Comparte con terceros: **no** (Vercel, Neon y Resend procesan por encargo; Google no los cuenta como «compartir»). |
| ¿Cifrado en tránsito? | **Sí** (HTTPS). |
| ¿Se puede pedir la eliminación? | **Sí**: en la app y en `/eliminar-cuenta`. |
| Información personal | Nombre, correo, número de teléfono: recopilados, **obligatorios**, para *funcionalidad de la app* y *administración de la cuenta*. |
| Fotos y videos | Fotos: recopiladas, **opcionales** (las que la persona adjunta), para *funcionalidad de la app*. |
| Archivos y documentos | Recopilados, opcionales (adjuntos), funcionalidad de la app. |
| Mensajes | «Otros mensajes en la app»: recopilados (conversación de los tickets), funcionalidad de la app. |
| Actividad en la app | «Otro contenido generado por el usuario» (tickets, evaluaciones): recopilado, funcionalidad de la app. |
| Identificadores | No se recopilan identificadores de publicidad ni de dispositivo. |
| Ubicación, finanzas, salud, contactos, calendario | **No**. |
| Registros de fallos / diagnóstico | **No** por ahora (si se activa Sentry, actualizar esta respuesta antes de publicar esa versión). |

## 6. Otros formularios de *Contenido de la app*

- **Anuncios:** no contiene anuncios.
- **Clasificación de contenido:** categoría «Utilidad, productividad, comunicación u otra»; sin violencia, sexo,
  lenguaje, drogas ni apuestas; **los usuarios pueden comunicarse entre sí** (con el equipo de soporte) → sí; comparte
  ubicación → no; compras digitales → no.
- **Público objetivo:** 18 años o más. No está dirigida a menores.
- **App de noticias:** no. **App gubernamental:** no. **Funciones financieras:** no. **Salud:** no.
- **Permisos:** solo `CAMERA` (tomar fotos para un ticket, a pedido de la persona) e internet.

## 7. Versiones

- `version` (lo que ve la persona) en `mobile/app.json` y `versionCode` (entero que Google exige mayor en cada
  subida). Primera subida: **1.0.0 / versionCode 2** (la 0.1.0/1 fue solo de pruebas internas).
- Cada versión nueva: subir `versionCode`, compilar el `.aab` firmado y subirlo al canal.
- La versión instalada a mano en un teléfono se actualiza encima mientras esté firmada con la misma llave.
