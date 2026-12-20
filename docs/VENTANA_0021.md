# Ventana de producción: migración 0021

**Aplicada en producción el 20 de diciembre de 2026 a las 19:40 UTC**, con orden expresa de la persona responsable: respaldo previo verificado (19:39 UTC), auditoría y simulación en `PASS`, aplicación `PASS` confirmada (82 tablas y sus filas preservadas, `workspaceLogos` creada y vacía) y auditoría posterior `already_applied_no_changes`. Salud y `/login` correctos después. Lo que sigue queda como registro de los pasos; no hay que repetirlos.

Lista de pasos para aplicar la 0021 (logo de la empresa). **Nada de esto se ejecuta sin la orden expresa de la persona responsable.**

Detalle técnico de la migración y del operador: [EVOLUTION_RELEASE_OPERATOR.md](EVOLUTION_RELEASE_OPERATOR.md). No usar el migrador genérico ni SQL manual de escritura sobre producción.

## Qué cambia y qué no

| | 0021 |
| --- | --- |
| Efecto | crea la tabla vacía `workspaceLogos` (una fila por espacio que suba un logo) |
| Datos | no toca tablas existentes |
| Riesgo propio | falla si alguien ya creó esa tabla a mano (`partial_evolution_schema_without_journal`) y se revierte entero |
| Sin la migración | la app funciona igual; al subir un logo responde «Los logos todavía no están disponibles» |

Duración esperada: segundos. Mientras corre, las tablas públicas se bloquean con un plazo de espera de 3 segundos; una petición puede esperar un instante o recibir un conflicto.

## Orden de publicación

El código del logo se puede fusionar antes o después de la ventana: sin la tabla solo falta la subida del logo. El logo queda disponible cuando ambas cosas están en producción.

## Antes de la ventana

- [ ] **Orden expresa** de la persona responsable, con fecha y hora. Fuera del horario de mayor uso.
- [ ] **Producción sana:** `https://daybook-ticket.vercel.app/api/health?deep=1` responde `status ok` y `database ok`, con la versión esperada.
- [ ] **Sin despliegues en curso** ni otra sesión migrando. Un solo proceso por vez.
- [ ] **Respaldo nuevo y verificado**, con copia fuera del computador ([AUTOMATIC_BACKUPS.md](AUTOMATIC_BACKUPS.md)), y la hora de Neon anotada como punto de restauración.
- [ ] **Despliegue de reversión anotado.** Volver no exige revertir 0021.
- [ ] **Entorno privado:** `DATABASE_URL` y `DIRECT_DATABASE_URL` existen solo en el entorno del proceso autorizado. Node 24, desde un checkout limpio en `main` al SHA vigente; sin instalar ni actualizar dependencias.
- [ ] **`prod-run.sh` privado** admite `--through=0021`. Esa copia no está en Git y la edita la persona responsable.

## Durante la ventana

Los tres pasos usan el mismo prefijo (`0021`) y las mismas confirmaciones exactas. Guardar los informes en un lugar privado; no pegarlos en el repositorio, PR ni chats.

1. **Auditoría (solo lectura):**

   ```sh
   node scripts/migrate-evolution-production.mjs --audit --through=0021
   ```

   Debe terminar en `PASS`, con 0021 como única pendiente.

2. **Simulación completa** (hace el cambio y termina con `ROLLBACK`):

   ```sh
   DAYBOOK_PRODUCTION_MIGRATION_CONFIRM_TARGET='daybook-ticket:ep-dawn-moon-bbwpjcrp.c-15.us-east-1.aws.neon.tech/daybook_ticket:through-0021' \
   node scripts/migrate-evolution-production.mjs --dry-run --through=0021
   ```

   Debe terminar en `PASS` y no dejar la tabla. **Si falla, no aplicar.** Anotar el código de error.

3. **Aplicación** (solo con la orden vigente y los pasos 1 y 2 en `PASS`):

   ```sh
   DAYBOOK_PRODUCTION_MIGRATION_CONFIRM_TARGET='daybook-ticket:ep-dawn-moon-bbwpjcrp.c-15.us-east-1.aws.neon.tech/daybook_ticket:through-0021' \
   DAYBOOK_PRODUCTION_MIGRATION_ALLOW_APPLY='evolution-through-0021' \
   node scripts/migrate-evolution-production.mjs --apply --through=0021
   ```

   Si la respuesta del `COMMIT` se pierde, el resultado es `commit_outcome_unknown`: **no reintentar**. Detener todo y ejecutar la auditoría del mismo prefijo con una conexión nueva.

## Después de aplicar

- [ ] **Auditoría posterior** (`--audit --through=0021`): `PASS` con `already_applied_no_changes`.
- [ ] **Salud:** `/api/health?deep=1` con `status ok` y `database ok`; `/login` responde 200.
- [ ] **Registros de Vercel** sin errores nuevos en los minutos siguientes.
- [ ] Con el código del logo en producción: en Ajustes del espacio → Marca, subir un logo de prueba, guardarlo y quitarlo.

## Si algo sale mal

| Situación | Qué hacer |
| --- | --- |
| La auditoría o la simulación fallan | No aplicar. Nada cambió en producción. Revisar el código de error con la persona responsable; no editar SQL ni el diario. |
| Falla la aplicación con error claro | Se revirtió entera (transacción única). Producción queda como antes; anotar el código y no reintentar a ciegas. |
| `commit_outcome_unknown` | Detener. Auditoría del mismo prefijo con conexión nueva antes de cualquier acción. |
| Problema en la app después de aplicar | Volver al despliegue anterior de Vercel; **no** revertir 0021 (es compatible hacia atrás). |
