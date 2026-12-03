# Pasar Daybook a un dominio propio

Decisión del 30 de noviembre de 2026: las personas entrarán por un dominio propio (por ejemplo `soporte.tuempresa.cl`) en vez de `daybook-ticket.vercel.app`. Este documento solo prepara el cambio. Los pasos en DNS, Vercel y Neon los hace la persona responsable o quien ella autorice, con su propio acceso.

## Por qué va antes del piloto

Daybook confía en **una sola** dirección pública: la variable `DAYBOOK_SITE_URL`. De ella salen:

- los enlaces de invitación y los de «nueva contraseña»;
- el origen que el inicio de sesión acepta (`trustedOrigins` de Better Auth);
- el origen que se exige a cada acción, como activar una cuenta, crear un ticket o confirmar el celular.

Al cambiarla:

- **Los enlaces ya generados llevan la dirección vieja.** Sin la redirección del paso 7, abren la página pero activar la cuenta se rechaza («La solicitud debe realizarse desde Daybook Ticket»). Con la redirección llegan al dominio nuevo y funcionan, pero mostraron la dirección vieja a quien los recibió.
- **Las sesiones abiertas no pasan al dominio nuevo.** Las cookies son de cada dirección, así que el equipo vuelve a iniciar sesión una vez.

Por eso el dominio cambia **antes** de generar los enlaces del piloto, cuando todavía no hay empleados invitados.

## Pasos

1. **Elegir la dirección.** Un subdominio de la empresa, por ejemplo `soporte.tuempresa.cl`. Quien administra el DNS de ese dominio tiene que poder crear un registro.
2. **Vercel → proyecto `daybook-ticket` → Settings → Domains → Add.** Escribir el subdominio. Vercel muestra el registro DNS que necesita, normalmente un `CNAME` hacia `cname.vercel-dns.com`.
3. **En el proveedor de DNS,** crear exactamente ese registro. No cambiar otros registros del dominio, porque el correo y la web de la empresa siguen igual.
4. **Esperar a que Vercel muestre el dominio como válido y con certificado.** Puede tardar desde minutos hasta algunas horas.
5. **Vercel → Settings → Environment Variables → Production:** cambiar `DAYBOOK_SITE_URL` a `https://soporte.tuempresa.cl`, sin barra final, sin ruta y sin espacios.
6. **Publicar un despliegue de producción** para que tome la variable: «Redeploy» del despliegue actual. Este paso necesita la orden expresa de la persona responsable.
7. **Redirigir la dirección vieja.** En Domains, configurar `daybook-ticket.vercel.app` para que redirija (308) al dominio nuevo. Así, quien guarde la dirección vieja llega igual.
8. **Avisos programados (Neon Function):** si el pinger está activo, cambiar `DAYBOOK_NOTIFICATION_TARGET_ORIGIN` al dominio nuevo ([NOTIFICATIONS_SCHEDULER.md](NOTIFICATIONS_SCHEDULER.md)). Si sigue apagado, anotarlo para cuando se encienda.

## Comprobar después del cambio

- [ ] `https://soporte.tuempresa.cl/api/health?deep=1` responde `status ok` y `database ok`, con la versión esperada.
- [ ] `https://daybook-ticket.vercel.app/login` redirige al dominio nuevo.
- [ ] La persona responsable inicia sesión en el dominio nuevo y crea un ticket de prueba (marcado como prueba).
- [ ] Una invitación nueva de una cuenta de prueba trae el dominio nuevo, y la activación funciona hasta el final.
- [ ] Un «Enlace para nueva contraseña» trae el dominio nuevo.
- [ ] En el teléfono, «Agregar a pantalla de inicio» usa el dominio nuevo.

## Si algo falla

- **El dominio no valida:** revisar el registro DNS que pidió Vercel. Mientras tanto, la dirección vieja sigue funcionando si `DAYBOOK_SITE_URL` todavía no se cambió.
- **Tras cambiar la variable no se puede iniciar sesión:** revisar que `DAYBOOK_SITE_URL` sea exactamente el origen (`https://…`, sin barra final) y que el despliegue nuevo esté activo. Para volver atrás, restaurar el valor anterior y volver a desplegar. No hay datos que migrar.
- **Enlaces generados antes del cambio:** renovarlos en «Enlaces de invitación» ([GUIA_ADMINISTRADOR.md](GUIA_ADMINISTRADOR.md)).
