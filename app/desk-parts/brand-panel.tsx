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
import { Check, LayoutPanelTop, Palette } from 'lucide-react';
import { useId, useState } from 'react';
import { type BrandSettings, type Settings } from '../../lib/types';
import { BrandStyle } from '../brand-style';
import '../brand-panel.css';

/** Daybook's own tones, shown in the samples when the workspace has no colour of its own. */
const DAYBOOK_TONES: { light: BrandTones; dark: BrandTones } = {
  light: { brand: '#805a0e', soft: '#faf3e3', focus: '#a46d09', rail: '#efc56e' },
  dark: { brand: '#edc879', soft: '#292315', focus: '#edc879', rail: '#edc879' },
};
const DEFAULT_PICK = '#1d4ed8';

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
  onSave: (settings: { brand: BrandSettings }) => Promise<boolean>;
}) {
  const stored = normalizeBrand(settings.brand),
    saved = stored.color;
  const [text, setText] = useState(saved ?? '');
  const [style, setStyle] = useState(stored.style);
  const [bar, setBar] = useState(stored.bar);
  const [credit, setCredit] = useState(stored.credit);
  const corporate = style === 'corporate';
  const noteId = useId();
  const color = text.trim() ? parseBrandColor(text) : null;
  const invalid = Boolean(text.trim()) && !color;
  // A corporate workspace without a colour of its own gets the neutral slate, never Daybook's gold.
  const palette = brandPalette(color ?? (corporate ? CORPORATE_NEUTRAL : ''));
  const tones = palette ?? DAYBOOK_TONES;
  const changed =
    !invalid && (color !== saved || style !== stored.style || bar !== stored.bar || credit !== stored.credit);
  return (
    <form
      className="settings-form"
      onSubmit={event => {
        event.preventDefault();
        if (!invalid) void onSave({ brand: { color, style, bar, credit } });
      }}
    >
      {/* Vista previa en vivo: the page takes the colour and the look being chosen; nothing is stored until Guardar. */}
      <BrandStyle color={color} style={style} bar={bar} />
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
              <label className="notification-recipient">
                <input type="checkbox" checked={credit} onChange={event => setCredit(event.target.checked)} />
                <span>
                  <strong>Mostrar «Con tecnología de Daybook Ticket»</strong>
                  <small>Una línea al pie de la página. Apagado, Daybook no aparece en ninguna parte.</small>
                </span>
              </label>
              <p className="brand-color-note">
                El menú, las formas y los botones cambian al elegir. La barra con el nombre de tu empresa aparece al
                guardar.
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
