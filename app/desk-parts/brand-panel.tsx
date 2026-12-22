'use client';
import {
  BRAND_SURFACES,
  brandColorNote,
  brandPalette,
  CORPORATE_NEUTRAL,
  normalizeBrand,
  parseBrandColor,
  type BrandTones,
} from '@/lib/brand-theme';
import { Check, ImageUp, LayoutPanelTop, Palette, Trash2, Upload } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useId, useRef, useState } from 'react';
import { LogoError } from '@/lib/brand-logo';
import { workspaceIdFromPath } from '@/lib/workspace-model';
import { companyLogo } from '../company-bar';
import { prepareLogo, type PreparedLogo } from './brand-logo-file';
import { type BrandSettings, type Settings } from '../../lib/types';
import { BrandStyle } from '../brand-style';
import '../brand-panel.css';

/** Daybook's own tones, shown in the samples when the workspace has no colour of its own. */
const DAYBOOK_TONES: { light: BrandTones; dark: BrandTones } = {
  light: { brand: '#805a0e', soft: '#faf3e3', focus: '#a46d09', rail: '#efc56e' },
  dark: { brand: '#edc879', soft: '#292315', focus: '#edc879', rail: '#edc879' },
};
const DEFAULT_PICK = '#1d4ed8';

/** What the form sends: the brand's choices and, only when it changed, the new logo (or null to remove it). */
export type BrandSave = Pick<BrandSettings, 'color' | 'style' | 'bar' | 'credit' | 'showName' | 'login'> & {
  logoUpload?: string | null;
};

/**
 * Ajustes del espacio → Marca (admins only; the server checks again). The person picks any colour and this
 * shows how it will read in light and dark before saving; while the form is open the whole page previews it.
 */
export function BrandPanel({
  settings,
  busy,
  onSave,
}: {
  settings: Settings;
  busy: boolean;
  onSave: (settings: { brand: BrandSave }) => Promise<boolean>;
}) {
  const stored = normalizeBrand(settings.brand),
    saved = stored.color;
  const [text, setText] = useState(saved ?? '');
  const [style, setStyle] = useState(stored.style);
  const [bar, setBar] = useState(stored.bar);
  const [credit, setCredit] = useState(stored.credit);
  const [showName, setShowName] = useState(stored.showName);
  const [login, setLogin] = useState(stored.login);
  // The logo being chosen: a new one prepared in this browser, or the stored one marked to be removed.
  const [picked, setPicked] = useState<PreparedLogo | null>(null);
  const [removed, setRemoved] = useState(false);
  const [logoError, setLogoError] = useState('');
  const [reading, setReading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  // From the address, the same on the server and in the browser, so hydration matches.
  const workspaceId = workspaceIdFromPath(usePathname() ?? '/');
  const storedLogo = companyLogo(stored, workspaceId);
  // The first workspace shares its address («/») with the common entrance: only a workspace with an address of
  // its own («/w/…») has a sign-in page to put its name on.
  const ownAddress = workspaceId !== 'daybook';
  const shownLogo = picked
    ? { src: `data:image/png;base64,${picked.base64}`, width: picked.width, height: picked.height }
    : removed
      ? null
      : storedLogo;
  const logoChanged = Boolean(picked) || (removed && Boolean(stored.logo));
  const corporate = style === 'corporate';
  const noteId = useId();
  const color = text.trim() ? parseBrandColor(text) : null;
  const invalid = Boolean(text.trim()) && !color;
  // A corporate workspace without a colour of its own gets the neutral slate, never Daybook's gold.
  const palette = brandPalette(color ?? (corporate ? CORPORATE_NEUTRAL : ''));
  const tones = palette ?? DAYBOOK_TONES;
  const changed =
    !invalid &&
    (color !== saved ||
      style !== stored.style ||
      bar !== stored.bar ||
      credit !== stored.credit ||
      showName !== stored.showName ||
      login !== stored.login ||
      logoChanged);
  const suggestion = picked?.suggestion;
  const chooseFile = async (file: File | undefined) => {
    if (!file) return;
    setLogoError('');
    setReading(true);
    try {
      setPicked(await prepareLogo(file));
      setRemoved(false);
    } catch (failure) {
      setLogoError(
        failure instanceof LogoError ? failure.message : 'No pudimos leer ese archivo. Prueba con un PNG, JPG o SVG.',
      );
    } finally {
      setReading(false);
      // The same file can be chosen again after an error or a removal.
      if (fileInput.current) fileInput.current.value = '';
    }
  };
  return (
    <form
      className="settings-form"
      onSubmit={event => {
        event.preventDefault();
        if (invalid) return;
        void onSave({
          brand: {
            color,
            style,
            bar,
            credit,
            showName,
            login,
            ...(picked ? { logoUpload: picked.base64 } : removed && stored.logo ? { logoUpload: null } : {}),
          },
        }).then(saved => {
          // Saved: the logo on screen is now the stored one.
          if (!saved) return;
          setPicked(null);
          setRemoved(false);
        });
      }}
    >
      {/* Vista previa en vivo: the page takes the colour and the look being chosen; nothing is stored until Guardar. */}
      <BrandStyle color={color} style={style} bar={bar} />
      <section className="panel settings-section">
        <div>
          <span className="setting-icon">
            <ImageUp size={22} />
          </span>
          <h2>Logo</h2>
          <p>
            Sube el logo de tu empresa. Leemos sus colores y te sugerimos la marca completa; tú decides si aplicarla.
          </p>
        </div>
        <div className="form">
          <div className="brand-logo">
            <div className="brand-logo-preview" data-empty={shownLogo ? undefined : ''}>
              {shownLogo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={shownLogo.src} alt="Logo de la empresa" width={shownLogo.width} height={shownLogo.height} />
              ) : (
                <span>Sin logo</span>
              )}
            </div>
            <div className="brand-logo-actions">
              <label className="brand-logo-upload">
                <Upload size={15} aria-hidden="true" />
                {reading ? 'Leyendo…' : shownLogo ? 'Cambiar logo' : 'Subir logo'}
                <input
                  ref={fileInput}
                  className="sr-only"
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  disabled={busy || reading}
                  onChange={event => void chooseFile(event.target.files?.[0])}
                />
              </label>
              {shownLogo && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    setPicked(null);
                    setRemoved(true);
                    setLogoError('');
                  }}
                >
                  <Trash2 size={15} aria-hidden="true" />
                  Quitar logo
                </button>
              )}
            </div>
          </div>
          <p className="brand-color-note" role={logoError ? 'alert' : undefined}>
            {logoError ||
              (logoChanged
                ? 'El cambio de logo se guarda con «Guardar marca».'
                : 'PNG, JPG, WebP o SVG de hasta 5 MB. Se muestra en la barra superior del estilo corporativo.')}
          </p>
          {suggestion && (
            <div className="brand-suggestion">
              <strong>Sugerencia a partir del logo</strong>
              {suggestion.colors.length > 0 && (
                <span className="brand-suggestion-colors" aria-hidden="true">
                  {suggestion.colors.map(found => (
                    <i key={found} style={{ background: found }} />
                  ))}
                </span>
              )}
              <ul>
                <li>
                  {suggestion.colors.length > 0
                    ? `Color de la marca: ${suggestion.color}`
                    : 'Tu logo no tiene un color definido: un tono neutro.'}
                </li>
                <li>Estilo: corporativo, con el logo en la barra superior.</li>
                <li>Barra superior: {suggestion.bar === 'brand' ? 'con el color de la empresa' : 'blanca'}.</li>
                <li>
                  Nombre de la empresa: {suggestion.showName ? 'junto al logo' : 'oculto, porque el logo ya lo dice'}.
                </li>
              </ul>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setText(suggestion.colors.length > 0 ? suggestion.color : '');
                  setStyle('corporate');
                  setBar(suggestion.bar);
                  setShowName(suggestion.showName);
                }}
              >
                Aplicar sugerencia
              </button>
            </div>
          )}
        </div>
      </section>
      <section className="panel settings-section">
        <div>
          <span className="setting-icon">
            <Palette size={22} />
          </span>
          <h2>Color de la marca</h2>
          <p>Elige el color de tu empresa. Lo usan los enlaces, las etiquetas, el foco y el marcador del menú.</p>
        </div>
        <div className="form">
          <div className="brand-color">
            <label className="brand-color-pick">
              <span className="sr-only">Elegir color</span>
              <input
                type="color"
                value={color ?? saved ?? DEFAULT_PICK}
                onChange={event => setText(event.target.value.toLowerCase())}
              />
            </label>
            <label className="brand-color-code">
              Código del color
              <input
                value={text}
                maxLength={7}
                placeholder="#1d4ed8"
                spellCheck={false}
                autoComplete="off"
                aria-invalid={invalid || undefined}
                aria-describedby={noteId}
                onChange={event => setText(event.target.value)}
              />
            </label>
            {Boolean(text.trim()) && (
              <button type="button" className="secondary" onClick={() => setText('')}>
                {corporate ? 'Quitar el color' : 'Usar el color de Daybook'}
              </button>
            )}
          </div>
          <p className="brand-color-note" id={noteId} role={invalid ? 'alert' : undefined}>
            {invalid
              ? 'Escribe el color con seis dígitos, por ejemplo #1d4ed8.'
              : color
                ? brandColorNote(color)
                : corporate
                  ? 'Sin color propio se usa un tono neutro.'
                  : 'Sin color propio se usa el de Daybook.'}
          </p>
          <div className="brand-samples" aria-label="Vista previa del color">
            <BrandSample title="Tema claro" tones={tones.light} theme="light" corporate={corporate} />
            <BrandSample title="Tema oscuro" tones={tones.dark} theme="dark" corporate={corporate} />
          </div>
        </div>
      </section>
      <section className="panel settings-section">
        <div>
          <span className="setting-icon">
            <LayoutPanelTop size={22} />
          </span>
          <h2>Estilo</h2>
          <p>Cómo se presenta la mesa de ayuda a tu equipo y a tus clientes.</p>
        </div>
        <div className="form">
          <fieldset className="brand-choice">
            <legend>Estilo de la interfaz</legend>
            <BrandChoice
              name="brand-style"
              checked={!corporate}
              onChange={() => setStyle('daybook')}
              title="Daybook"
              text="El menú oscuro y el logo de Daybook Ticket, con tu color en enlaces y etiquetas."
            />
            <BrandChoice
              name="brand-style"
              checked={corporate}
              onChange={() => setStyle('corporate')}
              title="Corporativo"
              text="Una barra superior con el nombre de tu empresa, menú claro, formas rectas y el botón principal en tu color. Sin el logo de Daybook."
            />
          </fieldset>
          {corporate && (
            <>
              <fieldset className="brand-choice">
                <legend>Barra superior</legend>
                <BrandChoice
                  name="brand-bar"
                  checked={bar === 'neutral'}
                  onChange={() => setBar('neutral')}
                  title="Blanca"
                  text="Neutra, con el nombre de tu empresa."
                />
                <BrandChoice
                  name="brand-bar"
                  checked={bar === 'brand'}
                  onChange={() => setBar('brand')}
                  title="Con el color de la empresa"
                  text="La barra completa en tu color."
                />
              </fieldset>
              {shownLogo && (
                <label className="notification-recipient">
                  <input type="checkbox" checked={showName} onChange={event => setShowName(event.target.checked)} />
                  <span>
                    <strong>Mostrar el nombre de la empresa junto al logo</strong>
                    <small>Apágalo si tu logo ya incluye el nombre.</small>
                  </span>
                </label>
              )}
              <label className="notification-recipient">
                <input type="checkbox" checked={credit} onChange={event => setCredit(event.target.checked)} />
                <span>
                  <strong>Mostrar «Con tecnología de Daybook Ticket»</strong>
                  <small>Una línea al pie de la página. Apagado, Daybook no aparece en ninguna parte.</small>
                </span>
              </label>
              {ownAddress && (
                <label className="notification-recipient">
                  <input type="checkbox" checked={login} onChange={event => setLogin(event.target.checked)} />
                  <span>
                    <strong>Mostrar la marca en la página de ingreso</strong>
                    <small>
                      Quien abra la dirección de este espacio sin haber iniciado sesión verá el nombre, el color y el
                      logo de tu empresa. Apagado, esa página es la de Daybook. Los enlaces de invitación siempre
                      muestran tu marca.
                    </small>
                  </span>
                </label>
              )}
              <p className="brand-color-note">
                El menú, las formas y los botones cambian al elegir. La barra con el nombre de tu empresa aparece al
                guardar.
              </p>
              <p className="brand-color-note">
                Los correos de este espacio también llevan tu marca. El logo va en ellos si pesa hasta 64 KB; si pesa
                más, se escribe el nombre.
              </p>
            </>
          )}
        </div>
      </section>
      <div className="form-footer">
        <button className="primary" disabled={busy || !changed}>
          <Check size={17} />
          Guardar marca
        </button>
      </div>
    </form>
  );
}

function BrandChoice({
  name,
  checked,
  onChange,
  title,
  text,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  title: string;
  text: string;
}) {
  return (
    <label className="brand-choice-option">
      <input type="radio" name={name} checked={checked} onChange={onChange} />
      <span>
        <strong>{title}</strong>
        <small>{text}</small>
      </span>
    </label>
  );
}

function BrandSample({
  title,
  tones,
  theme,
  corporate,
}: {
  title: string;
  tones: BrandTones;
  theme: 'light' | 'dark';
  /** The corporate menu sits on the page's own surface, with the theme's tone as its marker. */
  corporate: boolean;
}) {
  const surface = BRAND_SURFACES[theme].surface,
    ink = theme === 'light' ? BRAND_SURFACES.graphite : '#ededed';
  return (
    <div className="brand-sample" style={{ background: surface, color: ink }}>
      <span
        className="brand-sample-rail"
        style={
          corporate
            ? { background: surface, borderRight: `1px solid ${theme === 'light' ? '#d9dbdc' : '#303030'}` }
            : { background: BRAND_SURFACES.rail[theme] }
        }
        aria-hidden="true"
      >
        <i style={{ background: corporate ? tones.brand : tones.rail }} />
      </span>
      <div>
        <small>{title}</small>
        <strong style={{ color: tones.brand }}>Un enlace de ejemplo</strong>
        <span className="brand-sample-tag" style={{ background: tones.soft, color: tones.brand }}>
          Etiqueta
        </span>
        <span className="brand-sample-focus" style={{ outlineColor: tones.focus }}>
          Campo con foco
        </span>
      </div>
    </div>
  );
}
