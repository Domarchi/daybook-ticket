/**
 * The Daybook family invitation email: one mould for Daybook Ticket and Parte Diario.
 *
 * Pure and dependency-free on purpose (no Node APIs, no imports), so the same file can
 * move unchanged into @daybook/design and serve every app. Built for Gmail and Outlook:
 * tables, inline styles, a bulletproof button, the symbol as an inline (cid) image and a
 * plain-text twin with the same content.
 */

export type InvitationProduct = 'ticket' | 'parte-diario';

interface ProductCopy {
  /** The gold word under DAYBOOK in the lockup. */
  lockup: string;
  /** Full product name in sentences. */
  name: string;
  /** What the product is for, after «el portal…» (e.g. «de soporte TI donde…», «donde se registra…»). */
  purpose: string;
  steps: [string, string][];
  footer: string;
}

export const INVITATION_PRODUCTS: Record<InvitationProduct, ProductCopy> = {
  ticket: {
    lockup: 'TICKET',
    name: 'Daybook Ticket',
    purpose: 'de soporte TI donde reportas fallas, gestionas accesos y permisos, y también solicitas equipos',
    steps: [
      ['Activa tu cuenta.', 'Toca «Activar mi cuenta» y elige una contraseña.'],
      [
        'Confirma tus datos.',
        'La primera vez te pediremos tu celular y el número de serie de tu equipo. La serie está en la etiqueta del fabricante, debajo o detrás del equipo.',
      ],
      ['Pide ayuda.', 'Toca «Nuevo ticket». Cada solicitud queda con un número y ves en qué va.'],
    ],
    // The header already says DAYBOOK TICKET: the footer only says what it is.
    footer: 'Portal de soporte TI',
  },
  'parte-diario': {
    lockup: 'PARTE DIARIO',
    name: 'Daybook Parte Diario',
    purpose: 'donde se registra el parte diario de cada obra: trabajos, personal y avance del día',
    steps: [
      ['Activa tu cuenta.', 'Toca «Activar mi cuenta» y elige una contraseña.'],
      ['Confirma tus datos.', 'La primera vez que entres, revisa tu nombre, tu cargo y tu obra.'],
      ['Registra tu parte.', 'Desde el celular o el computador, completa el parte del día de tu obra.'],
    ],
    footer: 'Registro diario de obra',
  },
};

export interface InvitationEmailInput {
  product: InvitationProduct;
  /** Full name as registered; only the first word is used in the greeting. Empty → «Hola:». */
  name?: string | null;
  /** The address the account is created with; shown so the person knows their user name. */
  email: string;
  /** Personal activation link (single use, expires). */
  url: string;
  /** ISO timestamp when the link stops working. */
  expiresAt: string;
  /** Where the person signs in afterwards. */
  siteUrl: string;
  /** Who gives the access, e.g. the workspace name. Omitted → neutral wording. */
  organization?: string | null;
  /** Sign-off name. */
  signature?: string;
  /** False when replies to this email reach no person (e.g. a no-reply sender). */
  replyable?: boolean;
  /** A reminder for someone who has not activated yet: same link mould, reminder wording. */
  reminder?: boolean;
  /** The inviting company's own look, instead of Daybook's. Absent → the family email, unchanged. */
  brand?: InvitationBrand | null;
}

/**
 * A company's look for this email: its name, its colours and, when it has one, its logo. The colours must already
 * be safe values (six hex digits); the name is escaped here. With it the email never says «Daybook» unless
 * `credit` asks for the closing line.
 */
export interface InvitationBrand {
  name: string;
  headerBg: string;
  headerText: string;
  /** The line under the header. */
  headerRule: string;
  /** Small headings and links on white. */
  accent: string;
  buttonBg: string;
  buttonText: string;
  credit: boolean;
  /** The logo, attached by the sender under `cid`, at its display size. */
  logo: { cid: string; width: number; height: number } | null;
  /** Write the name in the header (always true without a logo). */
  showName: boolean;
}

export interface InvitationEmail {
  subject: string;
  preheader: string;
  html: string;
  text: string;
}

/** Content-ID of the symbol; the sender attaches DAYBOOK_MARK_PNG_BASE64 under this id. */
export const DAYBOOK_MARK_CID = 'daybook-mark';
/** The Daybook symbol on graphite (#11120f), 96×96 PNG, shown at 40 px. */
export const DAYBOOK_MARK_PNG_BASE64 =
  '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';

export function invitationExpiryText(expiresAt: string): string {
  return new Intl.DateTimeFormat('es-CL', {
    timeZone: 'America/Santiago',
    dateStyle: 'long',
    timeStyle: 'short',
    hourCycle: 'h23',
  }).format(new Date(expiresAt));
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!,
  );
}

function oneLine(value: string | null | undefined, max: number): string {
  return (value || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function firstName(name: string | null | undefined): string {
  return oneLine(name, 120).split(' ')[0] || '';
}

/** «daybook-ticket.vercel.app» from «https://daybook-ticket.vercel.app/». */
function displayHost(siteUrl: string): string {
  try {
    const url = new URL(siteUrl);
    return url.host + (url.pathname === '/' ? '' : url.pathname.replace(/\/+$/, ''));
  } catch {
    return siteUrl;
  }
}

function safeHttpUrl(value: string): string {
  const url = new URL(value);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('El enlace de invitación no es web.');
  if (url.username || url.password) throw new Error('El enlace de invitación no puede llevar credenciales.');
  return url.toString();
}

const COLORS = {
  page: '#f3f1ec',
  graphite: '#11120f',
  cream: '#f3efe4',
  gold: '#edc879',
  goldRule: '#d99b27',
  brand: '#805a0e',
  text: '#11120f',
  soft: '#45463f',
  muted: '#69675f',
  border: '#e4e1d8',
  subtle: '#f8f7f3',
  warningBg: '#f7efd6',
  warningBorder: '#8a6608',
  warningText: '#5c4405',
};

const FONT = 'Arial,Helvetica,sans-serif';

export function buildInvitationEmail(input: InvitationEmailInput): InvitationEmail {
  const product = INVITATION_PRODUCTS[input.product];
  if (!product) throw new Error('Producto de invitación desconocido.');
  const url = safeHttpUrl(input.url);
  const site = safeHttpUrl(input.siteUrl);
  if (!Number.isFinite(Date.parse(input.expiresAt))) throw new Error('La fecha de vencimiento no es válida.');
  const expires = invitationExpiryText(input.expiresAt);
  const first = firstName(input.name);
  const email = oneLine(input.email, 254);
  const organization = oneLine(input.organization, 120);
  const signature = oneLine(input.signature, 80) || 'Soporte TI';
  const host = displayHost(site);
  const renew =
    input.replyable === false
      ? '¿El enlace venció? Pide uno nuevo a quien te invitó.'
      : '¿El enlace venció? Responde este correo y te enviamos uno nuevo.';

  const greeting = first ? `Hola ${first}:` : 'Hola:';
  // «Daybook» is in the header, once here and in the signature: never in every sentence.
  const who = organization ? `${organization} te dio acceso a` : 'Ya tienes acceso a';
  const reminder = input.reminder === true;
  // A company's own email names the company and its portal; the product's name stays out of it.
  const brand = input.brand ?? null;
  const company = brand ? oneLine(brand.name, 120) : '';
  const intro = brand
    ? reminder
      ? `Todavía no activas tu cuenta en el portal de ${company}. Te enviamos un enlace nuevo: el anterior ya no sirve.`
      : `${company} te dio acceso a su portal ${product.purpose}.`
    : reminder
      ? `Todavía no activas tu cuenta de ${product.name}. Te enviamos un enlace nuevo: el anterior ya no sirve.`
      : `${who} ${product.name}, el portal ${product.purpose}.`;
  const account = brand ? `en ${company}` : `de ${product.name}`;
  const subject = reminder ? `Recordatorio: activa tu cuenta ${account}` : `Activa tu cuenta ${account}`;
  const footer = brand
    ? `${product.footer} de ${company}${brand.credit ? ' · Con tecnología de Daybook Ticket' : ''}`
    : product.footer;
  const preheader = reminder
    ? `Tu cuenta sigue pendiente. Nuevo enlace personal, vence el ${expires}.`
    : `Tu enlace personal para activar tu cuenta. Vence el ${expires}.`;
  const eyebrow = reminder ? 'RECORDATORIO' : 'INVITACIÓN PERSONAL';
  const heading = reminder ? 'Tu cuenta te está esperando' : 'Tu cuenta ya está lista';

  const e = escapeHtml;
  const C = COLORS;
  // The parts a company's look replaces. Without one they are the family's, byte for byte as before.
  const T = brand
    ? {
        headerBg: brand.headerBg,
        rule: brand.headerRule,
        accent: brand.accent,
        buttonBg: brand.buttonBg,
        buttonText: brand.buttonText,
        radius: 6,
        buttonRadius: 4,
        arc: '8%',
      }
    : {
        headerBg: C.graphite,
        rule: C.goldRule,
        accent: C.brand,
        buttonBg: C.graphite,
        buttonText: C.cream,
        radius: 12,
        buttonRadius: 8,
        arc: '17%',
      };
  const stepBg = brand ? brand.buttonBg : C.gold,
    stepText = brand ? brand.buttonText : C.graphite;
  const headerCells = brand
    ? `${
        brand.logo
          ? `<td valign="middle" style="padding-right:12px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#ffffff" style="background-color:#ffffff;border-radius:4px;padding:6px 10px;"><img src="cid:${e(brand.logo.cid)}" width="${brand.logo.width}" height="${brand.logo.height}" alt="${brand.showName ? '' : e(company)}" style="display:block;border:0;outline:none;width:${brand.logo.width}px;height:${brand.logo.height}px;"></td></tr></table></td>`
          : ''
      }${
        brand.showName || !brand.logo
          ? `<td valign="middle" style="font-family:${FONT};font-size:18px;line-height:24px;font-weight:bold;color:${brand.headerText};">${e(company)}</td>`
          : ''
      }`
    : `<td valign="middle" style="padding-right:12px;"><img src="cid:${DAYBOOK_MARK_CID}" width="40" height="40" alt="Daybook" style="display:block;border:0;outline:none;width:40px;height:40px;"></td>
<td valign="middle" style="font-family:${FONT};">
<div style="font-size:13px;line-height:16px;letter-spacing:4px;font-weight:bold;color:${C.cream};">DAYBOOK</div>
<div style="font-size:11px;line-height:14px;letter-spacing:3px;font-weight:bold;color:${C.gold};padding-top:3px;">${e(product.lockup)}</div>
</td>`;
  const stepRows = product.steps
    .map(([title, body], index) => {
      const last = index === product.steps.length - 1;
      const pad = last ? 0 : 16;
      return `<tr><td width="42" valign="top" style="padding:0 0 ${pad}px 0;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="28" height="28" align="center" valign="middle" bgcolor="${stepBg}" style="width:28px;height:28px;background-color:${stepBg};border-radius:14px;font-family:${FONT};font-size:14px;line-height:28px;font-weight:bold;color:${stepText};">${index + 1}</td></tr></table></td><td valign="top" style="padding:3px 0 ${pad}px 0;font-family:${FONT};font-size:15px;line-height:23px;color:${C.text};"><b>${e(title)}</b> ${e(body)}</td></tr>`;
    })
    .join('');
  const detail = (label: string, value: string, href?: string) =>
    `<tr><td class="db-label" valign="top" style="padding:5px 12px 5px 0;font-family:${FONT};font-size:13px;line-height:20px;color:${C.muted};white-space:nowrap;">${e(label)}</td><td class="db-value" valign="top" style="padding:5px 0;font-family:${FONT};font-size:14px;line-height:20px;color:${C.text};font-weight:bold;word-break:break-word;">${href ? `<a href="${e(href)}" style="color:${C.text};text-decoration:none;">${e(value)}</a>` : e(value)}</td></tr>`;

  const html = `<!doctype html>
<html lang="es" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${e(subject)}</title>
<style>
@media only screen and (max-width:480px){
.db-px{padding-left:20px!important;padding-right:20px!important}
.db-h1{font-size:23px!important;line-height:29px!important}
.db-label,.db-value{display:block!important;width:auto!important;padding:0!important}
.db-value{padding-bottom:10px!important}
.db-button-wrap{width:100%!important}
.db-button a{display:block!important}
}
</style>
</head>
<body style="margin:0;padding:0;background-color:${C.page};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:${C.page};">${e(preheader)}&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}" style="background-color:${C.page};">
<tr><td align="center" style="padding:28px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">

<tr><td class="db-px" bgcolor="${T.headerBg}" style="background-color:${T.headerBg};padding:22px 32px;border-radius:${T.radius}px ${T.radius}px 0 0;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
${headerCells}
</tr></table>
</td></tr>
<tr><td bgcolor="${T.rule}" height="4" style="background-color:${T.rule};height:4px;line-height:4px;font-size:4px;">&nbsp;</td></tr>

<tr><td class="db-px" bgcolor="#ffffff" style="background-color:#ffffff;padding:36px 32px 8px 32px;font-family:${FONT};">
<div style="font-size:12px;line-height:16px;letter-spacing:2px;font-weight:bold;color:${T.accent};padding-bottom:10px;">${e(eyebrow)}</div>
<h1 class="db-h1" style="margin:0 0 18px 0;font-family:${FONT};font-size:26px;line-height:32px;font-weight:bold;color:${C.text};">${e(heading)}</h1>
<p style="margin:0 0 12px 0;font-size:16px;line-height:25px;color:${C.text};">${e(greeting)}</p>
<p style="margin:0 0 26px 0;font-size:16px;line-height:25px;color:${C.soft};">${e(intro)}</p>
<table class="db-button-wrap" role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td class="db-button" align="center" bgcolor="${T.buttonBg}" style="background-color:${T.buttonBg};border-radius:${T.buttonRadius}px;">
<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" href="${e(url)}" style="height:48px;v-text-anchor:middle;width:240px;" arcsize="${T.arc}" fillcolor="${T.buttonBg}" stroke="f"><center style="color:${T.buttonText};font-family:Arial,sans-serif;font-size:16px;font-weight:bold;">Activar mi cuenta</center></v:roundrect><![endif]-->
<!--[if !mso]><!--><a href="${e(url)}" target="_blank" style="display:inline-block;padding:14px 32px;font-family:${FONT};font-size:16px;line-height:20px;font-weight:bold;color:${T.buttonText};text-decoration:none;border-radius:${T.buttonRadius}px;background-color:${T.buttonBg};">Activar mi cuenta&nbsp;&rarr;</a><!--<![endif]-->
</td>
</tr></table>
</td></tr>

<tr><td class="db-px" bgcolor="#ffffff" style="background-color:#ffffff;padding:24px 32px 8px 32px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.subtle}" style="background-color:${C.subtle};border:1px solid ${C.border};border-radius:10px;">
<tr><td style="padding:14px 18px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0">
${detail('Tu usuario', email)}
${detail('Vence', expires)}
${detail('Después entra en', host, site)}
</table>
</td></tr>
</table>
</td></tr>

<tr><td class="db-px" bgcolor="#ffffff" style="background-color:#ffffff;padding:28px 32px 8px 32px;">
<div style="font-family:${FONT};font-size:12px;line-height:16px;letter-spacing:2px;font-weight:bold;color:${T.accent};padding-bottom:14px;">CÓMO EMPEZAR</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${stepRows}</table>
</td></tr>

<tr><td class="db-px" bgcolor="#ffffff" style="background-color:#ffffff;padding:24px 32px 8px 32px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td bgcolor="${C.warningBg}" style="background-color:${C.warningBg};border-left:4px solid ${C.warningBorder};padding:12px 16px;font-family:${FONT};font-size:14px;line-height:21px;color:${C.warningText};"><b>Este enlace es solo para ti.</b> No lo reenvíes: quien lo abra puede crear tu cuenta. Nunca te pediremos tu contraseña por correo, chat ni teléfono.</td>
</tr></table>
</td></tr>

<tr><td class="db-px" bgcolor="#ffffff" style="background-color:#ffffff;padding:22px 32px 0 32px;font-family:${FONT};font-size:13px;line-height:20px;color:${C.muted};">
¿El botón no funciona? Copia este enlace en tu navegador:<br>
<a href="${e(url)}" style="color:${T.accent};word-break:break-all;">${e(url)}</a>
</td></tr>

<tr><td class="db-px" bgcolor="#ffffff" style="background-color:#ffffff;padding:24px 32px 32px 32px;font-family:${FONT};font-size:15px;line-height:23px;color:${C.text};border-radius:0 0 ${T.radius}px ${T.radius}px;">
<p style="margin:0 0 14px 0;">${e(renew)}</p>
<p style="margin:0;">Saludos,<br><b>${e(signature)}</b></p>
</td></tr>

<tr><td class="db-px" align="center" style="padding:18px 32px 0 32px;font-family:${FONT};font-size:12px;line-height:18px;color:${C.muted};">${e(footer)}<br>Si no esperabas esta invitación, ignora este correo: sin el enlace no se crea ninguna cuenta.</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

  const text = [
    greeting,
    '',
    intro,
    '',
    'Activa tu cuenta con tu enlace personal:',
    url,
    '',
    `Tu usuario: ${email}`,
    `Vence: ${expires}`,
    `Después entra en: ${site}`,
    '',
    'Cómo empezar',
    ...product.steps.map(([title, body], index) => `${index + 1}. ${title} ${body}`),
    '',
    'Este enlace es solo para ti. No lo reenvíes: quien lo abra puede crear tu cuenta. Nunca te pediremos tu contraseña por correo, chat ni teléfono.',
    '',
    renew,
    '',
    'Saludos,',
    signature,
    '',
    '--',
    footer,
    'Si no esperabas esta invitación, ignora este correo: sin el enlace no se crea ninguna cuenta.',
  ].join('\n');

  return { subject, preheader, html, text };
}
