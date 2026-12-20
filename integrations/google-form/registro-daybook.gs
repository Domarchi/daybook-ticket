/**
 * Registro por formulario → Daybook Ticket.
 *
 * Va en el editor de Apps Script del formulario de Google (menú ⋮ → Apps Script).
 * 1. Cada respuesta nueva se manda a Daybook, que la deja en «Registro por formulario» esperando tu decisión.
 * 2. Cada hora (de 8 a 20 h), el script pregunta a Daybook por las personas que aprobaste para Ticket. Daybook crea su
 *    invitación en ese momento y devuelve el enlace; el script le escribe a cada una desde tu Gmail, como borrador
 *    (MODO_CORREO = borrador) o enviado (MODO_CORREO = enviar). Para no esperar la hora, ejecuta enviarAprobadasAhora.
 * 3. En la misma revisión, actualiza la pestaña «Cuentas Daybook» de la planilla de respuestas: «Estado» y «Enlace vence»
 *    de cada correo que ya está en la pestaña, según Daybook (activa, invitación enviada, enlace vencido, correo rebotó).
 *    Las notas y las demás columnas no se tocan, y no se agregan filas. Para no esperar la hora, ejecuta actualizarCuentas.
 * 4. La pregunta «¿Qué apps vas a usar?» (créala una vez con agregarPreguntaApps) reparte a cada persona en la pestaña de
 *    cada app que marcó: «Cuentas Daybook» (Ticket), «Cuentas Parte Diario» y «Cuentas Travel». Solo quien marca Ticket
 *    se manda a Daybook Ticket. Las respuestas antiguas, sin esa pregunta, siguen yendo a Ticket como antes.
 *
 * Propiedades del script (Configuración del proyecto → Propiedades del script):
 *   DAYBOOK_URL   https://tu-dominio-de-daybook   (sin barra final)
 *   DAYBOOK_KEY   la clave que muestra Daybook en «Generar clave». No la compartas.
 *   MODO_CORREO   borrador | enviar   (si falta, borrador)
 *
 * El RUT y la fecha de nacimiento NO se mandan a Daybook: se quedan en el formulario.
 * El enlace de invitación no se escribe en ninguna planilla ni en el registro: solo va en el correo a esa persona.
 */

var PREGUNTAS = {
  name: 'Nombre completo',
  email: 'Gmail personal',
  phone: 'Celular',
  jobTitle: 'Cargo',
  workType: '¿Dónde trabajas?',
  company: 'Empresa u obra',
};
var POR_TANDA = 25;
/** Nombre con el que llegan las invitaciones (el correo sigue siendo el tuyo). */
var NOMBRE_REMITENTE = 'Soporte TI · Daybook';

/** Ejecuta una vez a mano: crea el aviso al enviar el formulario y la revisión de cada hora. */
function instalar() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    ScriptApp.deleteTrigger(t);
  });
  var form = FormApp.getActiveForm();
  ScriptApp.newTrigger('alEnviar').forForm(form).onFormSubmit().create();
  ScriptApp.newTrigger('revisarCadaHora').timeBased().everyHours(1).create();
  probarConexion();
}

/** Comprueba la URL y la clave sin crear nada. */
function probarConexion() {
  var r = llamarDaybook({ ping: true });
  Logger.log('Daybook respondió %s: %s', r.code, JSON.stringify(r.body));
}

function alEnviar(e) {
  mandarRespuesta(e.response);
  try {
    repartirEnPestanas(e.response);
  } catch (err) {
    Logger.log('No se pudo repartir la respuesta %s en las pestañas: %s', e.response.getId(), String(err));
  }
}

/** Cada hora, de 8 a 20 h: reintenta las respuestas que no llegaron y escribe a las personas aprobadas. */
function revisarCadaHora() {
  var hora = Number(Utilities.formatDate(new Date(), 'America/Santiago', 'H'));
  if (hora < 8 || hora >= 20) return;
  mandarPendientes();
  enviarAprobadasAhora();
  try {
    actualizarCuentas();
  } catch (err) {
    Logger.log('No se pudo actualizar «Cuentas Daybook»: %s', String(err));
  }
}

/** Reintenta las respuestas que Daybook todavía no recibió (por ejemplo, si estaba apagado o sin red). */
function mandarPendientes() {
  var props = PropertiesService.getScriptProperties();
  FormApp.getActiveForm()
    .getResponses()
    .forEach(function (respuesta) {
      var estado = props.getProperty('r_' + respuesta.getId());
      if (estado !== 'recibida' && estado !== 'sin_ticket') mandarRespuesta(respuesta);
    });
}

function mandarRespuesta(respuesta) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return;
  try {
    var props = PropertiesService.getScriptProperties();
    var clave = 'r_' + respuesta.getId();
    if (props.getProperty(clave) === 'recibida' || props.getProperty(clave) === 'sin_ticket') return;
    var apps = appsElegidas(respuesta);
    // Quien no marcó Ticket no se manda a Daybook Ticket (la respuesta igual queda en su pestaña).
    if (apps && apps.indexOf('ticket') === -1) {
      props.setProperty(clave, 'sin_ticket');
      return;
    }
    var r = llamarDaybook(leerRespuesta(respuesta));
    if (r.code === 200 && r.body && r.body.status) {
      props.setProperty(clave, 'recibida');
    } else {
      // 429, 503 o 5xx: se reintenta en la próxima hora. 401 o 400: revisar la clave o los títulos de las preguntas.
      props.setProperty(clave, 'error_' + r.code);
      Logger.log('Respuesta %s sin recibir (%s): %s', respuesta.getId(), r.code, JSON.stringify(r.body));
    }
  } finally {
    lock.releaseLock();
  }
}

/** Pide a Daybook las personas aprobadas para Ticket y les escribe con su enlace. */
function enviarAprobadasAhora() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return;
  try {
    var enviar = modoCorreo() === 'enviar';
    for (var vuelta = 0; vuelta < 12; vuelta++) {
      // Gmail personal tiene un tope diario de destinatarios: no se piden más invitaciones de las que se pueden enviar.
      var max = enviar ? Math.min(POR_TANDA, MailApp.getRemainingDailyQuota()) : POR_TANDA;
      if (max < 1) {
        Logger.log('Se acabó la cuota diaria de Gmail. Se sigue mañana.');
        return;
      }
      var r = llamarDaybook({ pull: true, max: max });
      if (r.code !== 200 || !r.body || !r.body.invitations) {
        Logger.log('No se pudieron pedir las aprobadas (%s): %s', r.code, JSON.stringify(r.body));
        return;
      }
      r.body.invitations.forEach(function (invitacion) {
        try {
          escribirInvitacion(invitacion, r.body.siteUrl, r.body.mark);
        } catch (err) {
          // El enlace no se guarda en ningún lado: en Daybook, «Renovar enlace» en la fila de esa persona.
          Logger.log('No se pudo escribir a la respuesta %s: %s', invitacion.responseId, String(err));
        }
      });
      if (!r.body.remaining || !r.body.invitations.length) return;
    }
  } finally {
    lock.releaseLock();
  }
}

function modoCorreo() {
  return (PropertiesService.getScriptProperties().getProperty('MODO_CORREO') || 'borrador').toLowerCase();
}

function leerRespuesta(respuesta) {
  var datos = {
    source: 'google_form',
    responseId: respuesta.getId(),
    submittedAt: respuesta.getTimestamp().toISOString(),
  };
  respuesta.getItemResponses().forEach(function (item) {
    var titulo = item.getItem().getTitle().trim();
    Object.keys(PREGUNTAS).forEach(function (campo) {
      if (PREGUNTAS[campo] === titulo) datos[campo] = String(item.getResponse() || '').trim();
    });
  });
  if (!datos.email) datos.email = null;
  return datos;
}

function llamarDaybook(payload) {
  var props = PropertiesService.getScriptProperties();
  var url = (props.getProperty('DAYBOOK_URL') || '').replace(/\/+$/, '');
  var key = props.getProperty('DAYBOOK_KEY') || '';
  if (!url || !key) throw new Error('Faltan DAYBOOK_URL o DAYBOOK_KEY en las propiedades del script.');
  try {
    var res = UrlFetchApp.fetch(url + '/api/access-requests/intake', {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + key },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true,
      followRedirects: false,
    });
    var body = null;
    try {
      body = JSON.parse(res.getContentText());
    } catch (err) {
      body = null;
    }
    return { code: res.getResponseCode(), body: body };
  } catch (err) {
    return { code: 0, body: { error: String(err) } };
  }
}

function escribirInvitacion(invitacion, siteUrl, marca) {
  // Daybook manda el correo ya armado (el mismo molde de las invitaciones de la app):
  // aquí solo se adjunta el símbolo y se envía o se deja en borradores.
  if (invitacion.html && invitacion.subject && invitacion.text) {
    var opciones = { htmlBody: invitacion.html, name: NOMBRE_REMITENTE };
    if (marca && marca.cid && marca.pngBase64) {
      opciones.inlineImages = {};
      opciones.inlineImages[marca.cid] = Utilities.newBlob(
        Utilities.base64Decode(marca.pngBase64),
        'image/png',
        'daybook.png',
      );
    }
    if (modoCorreo() === 'enviar') GmailApp.sendEmail(invitacion.email, invitacion.subject, invitacion.text, opciones);
    else GmailApp.createDraft(invitacion.email, invitacion.subject, invitacion.text, opciones);
    return;
  }
  // Respaldo para un Daybook anterior que solo manda el enlace.
  var nombre = invitacion.name.split(/\s+/)[0] || invitacion.name;
  var asunto = 'Activa tu cuenta de Daybook Ticket';
  var texto =
    'Hola ' +
    nombre +
    ':\n\n' +
    'Este es tu enlace personal para activar tu cuenta en Daybook Ticket, donde se piden las solicitudes de soporte TI:\n\n' +
    invitacion.inviteUrl +
    '\n\n' +
    'Vence el ' +
    invitacion.expiresAtText +
    '. No lo reenvíes: quien lo abra puede crear tu cuenta.\n\n' +
    'Después entra siempre por ' +
    siteUrl +
    ' con este correo y tu contraseña.\n\n' +
    '¿El enlace venció? Responde este correo y te enviamos uno nuevo.';
  if (modoCorreo() === 'enviar') GmailApp.sendEmail(invitacion.email, asunto, texto, { name: NOMBRE_REMITENTE });
  else GmailApp.createDraft(invitacion.email, asunto, texto, { name: NOMBRE_REMITENTE });
}

var HOJA_CUENTAS = 'Cuentas Daybook';
var ESTADOS = {
  active: 'Activa',
  invited: 'Invitación enviada',
  expired: 'Enlace vencido',
  bounced: 'Correo rebotó',
  revoked: 'Acceso revocado',
};

/**
 * Pide a Daybook el estado de cada cuenta (sin enlaces) y lo escribe en «Cuentas Daybook», buscando cada fila por
 * su «Correo de acceso». Solo cambia «Estado» y, mientras la invitación sigue pendiente, «Enlace vence».
 */
function actualizarCuentas() {
  var destino = FormApp.getActiveForm().getDestinationId();
  if (!destino) throw new Error('El formulario no guarda sus respuestas en una planilla.');
  var hoja = SpreadsheetApp.openById(destino).getSheetByName(HOJA_CUENTAS);
  if (!hoja) throw new Error('No existe la pestaña «' + HOJA_CUENTAS + '».');
  var r = llamarDaybook({ accounts: true });
  if (r.code !== 200 || !r.body || !r.body.accounts) {
    Logger.log('No se pudo leer el estado de las cuentas (%s): %s', r.code, JSON.stringify(r.body));
    return;
  }
  var porCorreo = {};
  r.body.accounts.forEach(function (cuenta) {
    porCorreo[String(cuenta.email).trim().toLowerCase()] = cuenta;
  });
  var datos = hoja.getDataRange().getValues();
  var filaTitulos = -1;
  for (var i = 0; i < Math.min(datos.length, 10); i++) {
    if (datos[i].indexOf('Correo de acceso') !== -1) {
      filaTitulos = i;
      break;
    }
  }
  if (filaTitulos === -1) throw new Error('No se encontró la columna «Correo de acceso».');
  var titulos = datos[filaTitulos];
  var colCorreo = titulos.indexOf('Correo de acceso');
  var colVence = titulos.indexOf('Enlace vence');
  var colEstado = titulos.indexOf('Estado');
  if (colEstado === -1) throw new Error('No se encontró la columna «Estado».');
  var cambios = 0;
  for (var fila = filaTitulos + 1; fila < datos.length; fila++) {
    var correo = String(datos[fila][colCorreo] || '')
      .trim()
      .toLowerCase();
    var cuenta = correo && porCorreo[correo];
    if (!cuenta || !ESTADOS[cuenta.state]) continue;
    var estado = ESTADOS[cuenta.state];
    if (datos[fila][colEstado] !== estado) {
      hoja.getRange(fila + 1, colEstado + 1).setValue(estado);
      cambios++;
    }
    if (colVence !== -1 && cuenta.expiresAt && (cuenta.state === 'invited' || cuenta.state === 'expired')) {
      var vence = new Date(cuenta.expiresAt);
      var actual = datos[fila][colVence];
      if (!(actual instanceof Date) || actual.getTime() !== vence.getTime()) {
        hoja.getRange(fila + 1, colVence + 1).setValue(vence);
        cambios++;
      }
    }
  }
  Logger.log('«Cuentas Daybook» actualizada: %s cambios.', cambios);
}

var PREGUNTA_APPS = '¿Qué apps vas a usar?';
var APPS = [
  { clave: 'ticket', opcion: 'Daybook Ticket (soporte TI)', hoja: 'Cuentas Daybook' },
  { clave: 'parte', opcion: 'Daybook Parte Diario', hoja: 'Cuentas Parte Diario' },
  { clave: 'travel', opcion: 'Daybook Travel', hoja: 'Cuentas Travel' },
];

/** Ejecuta una vez: agrega al formulario la pregunta de casillas «¿Qué apps vas a usar?», después de «Empresa u obra». */
function agregarPreguntaApps() {
  var form = FormApp.getActiveForm();
  var items = form.getItems();
  for (var i = 0; i < items.length; i++) {
    if (items[i].getTitle().trim() === PREGUNTA_APPS) {
      Logger.log('La pregunta ya existe.');
      return;
    }
  }
  var pregunta = form
    .addCheckboxItem()
    .setTitle(PREGUNTA_APPS)
    .setHelpText('Marca todas las que correspondan. Si no sabes, pregúntale a tu jefatura.')
    .setChoiceValues(
      APPS.map(function (app) {
        return app.opcion;
      }),
    )
    .setRequired(true);
  var despues = -1;
  form.getItems().forEach(function (item, indice) {
    if (item.getTitle().trim() === PREGUNTAS.company) despues = indice;
  });
  if (despues !== -1) form.moveItem(pregunta.getIndex(), despues + 1);
  Logger.log('Pregunta «%s» agregada.', PREGUNTA_APPS);
}

/** Las apps que marcó la persona (ticket, parte, travel), o null si la respuesta es anterior a la pregunta. */
function appsElegidas(respuesta) {
  var elegidas = null;
  respuesta.getItemResponses().forEach(function (item) {
    if (item.getItem().getTitle().trim() !== PREGUNTA_APPS) return;
    var marcadas = item.getResponse() || [];
    elegidas = APPS.filter(function (app) {
      return marcadas.indexOf(app.opcion) !== -1;
    }).map(function (app) {
      return app.clave;
    });
  });
  return elegidas;
}

/** Agrega a la persona en la pestaña de cada app que marcó, si su correo no está ya ahí. Estado queda en blanco. */
function repartirEnPestanas(respuesta) {
  var apps = appsElegidas(respuesta);
  if (!apps || !apps.length) return;
  var destino = FormApp.getActiveForm().getDestinationId();
  if (!destino) return;
  var libro = SpreadsheetApp.openById(destino);
  var datos = leerRespuesta(respuesta);
  var correo = String(datos.email || '')
    .trim()
    .toLowerCase();
  APPS.forEach(function (app) {
    if (apps.indexOf(app.clave) === -1) return;
    var hoja = libro.getSheetByName(app.hoja);
    if (!hoja) return;
    agregarPersona(hoja, {
      Nombre: datos.name || '',
      'Correo de acceso': correo,
      Celular: celularChileno(datos.phone),
      'Empresa u obra (formulario)': datos.company || '',
      Notas: 'Registrado por formulario el ' + Utilities.formatDate(new Date(), 'America/Santiago', 'dd/MM/yyyy'),
    });
  });
}

function agregarPersona(hoja, valores) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var titulos = hoja.getRange(3, 1, 1, hoja.getLastColumn()).getValues()[0];
    var colCorreo = titulos.indexOf('Correo de acceso');
    var columnaA = hoja.getRange(1, 1, hoja.getMaxRows(), 1).getValues();
    var resumen = -1;
    for (var i = 3; i < columnaA.length; i++)
      if (columnaA[i][0] === 'Resumen') {
        resumen = i + 1;
        break;
      }
    // El listado termina dos filas antes de «Resumen» (o en la última fila si no hay resumen).
    var fin = resumen === -1 ? hoja.getMaxRows() : resumen - 2;
    var filas = hoja.getRange(4, 1, Math.max(1, fin - 3), titulos.length).getValues();
    var libre = -1;
    for (var f = 0; f < filas.length; f++) {
      if (colCorreo !== -1 && String(filas[f][colCorreo]).trim().toLowerCase() === valores['Correo de acceso']) return; // Ya está.
      if (libre === -1 && !String(filas[f][0]).trim() && !String(filas[f][colCorreo]).trim()) libre = f + 4;
    }
    if (libre === -1) {
      // Sin filas libres: se inserta una dentro del listado, así los conteos y gráficos la incluyen.
      hoja.insertRowBefore(fin);
      libre = fin;
    }
    var fila = titulos.map(function (titulo) {
      return Object.prototype.hasOwnProperty.call(valores, titulo) ? valores[titulo] : null;
    });
    fila.forEach(function (valor, c) {
      if (valor !== null && valor !== '') hoja.getRange(libre, c + 1).setValue(valor);
    });
  } finally {
    lock.releaseLock();
  }
}

/** «+56 9 1234 5678» como en Daybook; si no calza, el número tal como vino. */
function celularChileno(valor) {
  var digitos = String(valor || '').replace(/\D/g, '');
  var local = digitos.indexOf('56') === 0 && digitos.length === 11 ? digitos.slice(2) : digitos;
  if (/^9\d{8}$/.test(local)) return '+56 9 ' + local.slice(1, 5) + ' ' + local.slice(5);
  return String(valor || '').trim();
}
