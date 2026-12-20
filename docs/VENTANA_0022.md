# Ventana de producción: migración 0022

Lista de pasos para aplicar la 0022 (comunicados del Centro de control). Preparada para revisión: **nada de esto se
ejecuta sin la orden expresa de la persona responsable.**

Detalle técnico de la migración y del operador: [EVOLUTION_RELEASE_OPERATOR.md](EVOLUTION_RELEASE_OPERATOR.md). No
usar el migrador genérico ni SQL manual de escritura sobre producción.

## Qué cambia y qué no

| | 0022 |
| --- | --- |
| Efecto | crea tres tablas vacías: `controlCampaigns`, `controlCampaignRecipients` y `communicationOptOuts`, con dos índices |
| Datos | no toca tablas existentes |
| Riesgo propio | falla si alguien ya creó una de esas tablas a mano (`partial_evolution_schema_without_journal`) y se revierte entera |
| Sin la migración | la app funciona igual: las rutas de comunicados responden 503 «falta la migración 0022» y no se envía nada |
| Con la migración | tampoco se envía nada mientras `DAYBOOK_CAMPAIGNS_ENABLED` no sea `1` en Vercel |

Requiere 0021 aplicada antes (el operador migra un prefijo contiguo). Si 0021 todavía no está en producción, la
ventana aplica ambas con `--through=0022`.

## Antes de la ventana

- [ ] **Orden expresa** de la persona responsable, con fecha y hora. Fuera del horario de mayor uso.
- [ ] **Producción sana:** `https://daybook-ticket.vercel.app/api/health?deep=1` responde `status ok` y `database ok`.
- [ ] **Sin despliegues en curso** ni otra sesión migrando. Un solo proceso por vez.
- [ ] **Respaldo nuevo y verificado**, con copia fuera del computador ([AUTOMATIC_BACKUPS.md](AUTOMATIC_BACKUPS.md)), y
  la hora de Neon anotada como punto de restauración.
- [ ] **Despliegue de reversión anotado.** Volver no exige revertir 0022.
- [ ] **Entorno privado:** `DATABASE_URL` y `DIRECT_DATABASE_URL` existen solo en el entorno del proceso autorizado.
  Node 24, checkout limpio en `main` al SHA vigente; sin instalar ni actualizar dependencias.
- [ ] **`prod-run.sh` privado** admite `--through=0022`. Esa copia no está en Git y la edita la persona responsable.

## Durante la ventana

1. **Auditoría (solo lectura):**

   ```sh
   node scripts/migrate-evolution-production.mjs --audit --through=0022
   ```

   Debe terminar en `PASS`, con 0022 (y 0021 si faltaba) como pendientes.

2. **Simulación completa** (hace el cambio y termina con `ROLLBACK`):

   ```sh
   DAYBOOK_PRODUCTION_MIGRATION_CONFIRM_TARGET='daybook-ticket:ep-dawn-moon-bbwpjcrp.c-15.us-east-1.aws.neon.tech/daybook_ticket:through-0022' \
   node scripts/migrate-evolution-production.mjs --dry-run --through=0022
   ```

   Debe terminar en `PASS` y no dejar las tablas. **Si falla, no aplicar.**

3. **Aplicación** (solo con la orden vigente y los pasos 1 y 2 en `PASS`):

   ```sh
   DAYBOOK_PRODUCTION_MIGRATION_CONFIRM_TARGET='daybook-ticket:ep-dawn-moon-bbwpjcrp.c-15.us-east-1.aws.neon.tech/daybook_ticket:through-0022' \
   DAYBOOK_PRODUCTION_MIGRATION_ALLOW_APPLY='evolution-through-0022' \
   node scripts/migrate-evolution-production.mjs --apply --through=0022
   ```

   Si la respuesta del `COMMIT` se pierde (`commit_outcome_unknown`): **no reintentar**. Detener todo y auditar el
   mismo prefijo con una conexión nueva.

## Después de aplicar

- [ ] **Auditoría posterior** (`--audit --through=0022`): `PASS` con `already_applied_no_changes`.
- [ ] **Salud:** `/api/health?deep=1` con `status ok` y `database ok`; `/login` responde 200.
- [ ] **Registros de Vercel** sin errores nuevos.
- [ ] En el Centro de control › Comunicados aparece «Envíos apagados» (todavía sin `DAYBOOK_CAMPAIGNS_ENABLED`).
- [ ] **Encender los envíos** es una decisión aparte: crear `DAYBOOK_CAMPAIGNS_ENABLED=1` en Vercel (daybook-ticket,
  Production) y volver a desplegar. Primer envío recomendado: un aviso de servicio solo a «Solo equipo».

## Si algo sale mal

| Situación | Qué hacer |
| --- | --- |
| La auditoría o la simulación fallan | No aplicar. Nada cambió en producción. Revisar el código de error; no editar SQL ni el diario. |
| Falla la aplicación con error claro | Se revirtió entera (transacción única). Anotar el código y no reintentar a ciegas. |
| `commit_outcome_unknown` | Detener. Auditoría del mismo prefijo con conexión nueva antes de cualquier acción. |
| Problema después de aplicar | Volver al despliegue anterior de Vercel; **no** revertir 0022 (compatible hacia atrás). Para frenar envíos basta borrar `DAYBOOK_CAMPAIGNS_ENABLED`. |

## Respaldos

Como `workspaceLogos` (0021) y las tablas del formulario (0020), las tres tablas nuevas todavía no entran en el
formato de respaldo por espacio: un respaldo restaurado no trae comunicados ni bajas. Queda anotado como pendiente.
