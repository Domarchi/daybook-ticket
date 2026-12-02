# Lista del lanzamiento a toda la empresa (Fase 7)

## Qué ya está en producción

| Entrega | Qué hace | PR |
| --- | --- | --- |
| L1 | N° de serie obligatorio y «Marca y modelo» al invitar, registrar y entregar equipos | #82 |
| L2 | Importar clientes y sus equipos desde una planilla CSV, con revisión previa y enlaces descargables | #83 |
| L3 | Estado de cada enlace de invitación y renovación en grupo | #84 |
| L4 | «Confirma tu equipo» en el portal: el empleado completa la serie o registra su equipo | #85 |
| — | Límite de inicio de sesión por IP pensado para oficinas que comparten una IP pública | #86 |
| — | «Enlace para nueva contraseña» que crea el administrador, porque el correo está apagado | #88 |

Guías: [administrador](GUIA_ADMINISTRADOR.md) y [empleado](GUIA_EMPLEADO.md). Incidentes: [runbook](RUNBOOK_INCIDENTES.md). Capacidad: [prueba de carga](LOAD_TEST.md).

## Preparado, sin aplicar

- **L6, serie única en la base (migración 0017):** el código y el ensayo están listos. Aplicarla en producción necesita una ventana y la orden expresa de la persona responsable. Antes hay que correr la comprobación de series repetidas de [EVOLUTION_RELEASE_OPERATOR.md](EVOLUTION_RELEASE_OPERATOR.md). Mientras tanto, el código ya impide series repetidas. Los pasos de la ventana de 0017, 0018 y 0019 están en [VENTANA_0017_0019.md](VENTANA_0017_0019.md).
- **Auditoría del enlace para nueva contraseña (migración 0018):** suma «Enlace para nueva contraseña creado» y «Contraseña restablecida» a la lista cerrada de acciones de la auditoría. Hoy esos hechos se registran como «Acceso de una cuenta modificado» y «Otras sesiones cerradas». Se puede aplicar en la misma ventana que 0017; el código que usa las acciones nuevas se fusiona después.
- **Número de contacto (migración 0019):** añade a cada persona su teléfono y la fecha en que lo confirmó. Se aplica en la misma ventana que 0017 y 0018; el código que lo pide al invitar, en el CSV y al entrar se fusiona después.
- **Registro por formulario (migración 0020):** las respuestas del formulario de Google llegan a Daybook y el administrador decide quién entra a Ticket ([REGISTRO_POR_FORMULARIO.md](REGISTRO_POR_FORMULARIO.md)). Se aplica en la misma ventana con `--through=0020`; el código se fusiona después y el registro empieza Apagado.

## Decisiones pendientes de la persona responsable

- [x] **Recuperar contraseñas:** se eligió el enlace que crea el administrador ([guía](GUIA_ADMINISTRADOR.md#olvidó-su-contraseña)). El correo sigue apagado.
- [ ] **Capacidad de Neon:** comparar el ritmo de horas activas con el cómputo mensual del plan y decidir si se permite autoescalar sobre 0,25 CU ([LOAD_TEST.md](LOAD_TEST.md)).
- [ ] **Uso de empresa en Vercel:** revisar que el plan de Vercel permita uso comercial y el volumen de despliegues.
- [x] **Cómo llega a cada persona** (30 nov): enlace personal por correo corporativo con combinación de correspondencia, anuncio previo de cada empresa cliente, dominio propio y piloto antes del resto. Textos y orden en [KIT_LANZAMIENTO.md](KIT_LANZAMIENTO.md).
- [ ] **Grupo piloto:** elegir el área (10 a 30 personas) y la empresa.
- [ ] **Dominio propio:** elegir la dirección y configurarla antes del piloto ([DOMINIO_PROPIO.md](DOMINIO_PROPIO.md)).

## Antes del día del lanzamiento

- [ ] **Repositorio:** volver a privado.
- [ ] **Credenciales:** rotar la contraseña del rol de Neon y actualizarla en Vercel.
- [ ] **Respaldos:** hacer un respaldo nuevo y copiarlo **fuera** de este computador.
- [ ] **Empresas:** crearlas con el nombre que aparecerá en los informes.
- [ ] **Planillas por grupo:** con ID, tipo y serie de cada equipo. Revisarlas con «Revisar archivo» antes de crear las invitaciones.
- [ ] **Anuncio de cada empresa:** enviado al menos un día antes de los enlaces (texto 1 del [kit](KIT_LANZAMIENTO.md)).
- [ ] **Guía del empleado:** enviarla junto con el anuncio.
- [ ] **Equipo de soporte:** confirmar quiénes atienden la bandeja la primera semana y que tienen su cuenta activa.

## El día del lanzamiento

1. **Comprobar producción:** `curl https://[dominio]/api/health` (y `?deep=1`), con el dominio propio ya activo.
2. **Importar** el grupo del día y descargar los enlaces.
3. **Enviar los enlaces** por correo corporativo, uno por persona (texto 2 del [kit](KIT_LANZAMIENTO.md)).
4. **Durante el día,** revisar «Invitaciones pendientes» y el filtro «Sin serie» en Equipos.
5. **Al final del día,** renovar los enlaces vencidos de quienes no alcanzaron a entrar.

## Primera semana

- **Revisar cada día** los errores en los registros de Vercel y el consumo en Neon.
- **Seguimiento de equipos:** la lista «Sin serie» debe llegar a cero; avisar a quienes falten.
- **Ajustar:** reunir las dudas de los empleados para actualizar la guía y los artículos del centro de ayuda.
