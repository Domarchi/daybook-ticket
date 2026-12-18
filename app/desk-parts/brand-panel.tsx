'use client';
import { BRAND_SURFACES, brandColorNote, brandPalette, parseBrandColor, type BrandTones } from '@/lib/brand-theme';
import { Check, Palette } from 'lucide-react';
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
  const saved = parseBrandColor(settings.brand?.color);
  const [text, setText] = useState(saved ?? '');
  const noteId = useId();
  const color = text.trim() ? parseBrandColor(text) : null;
  const invalid = Boolean(text.trim()) && !color;
  const palette = color ? brandPalette(color) : null;
  const tones = palette ?? DAYBOOK_TONES;
  const changed = !invalid && color !== saved;
  return (
    <form
      className="settings-form"
      onSubmit={event => {
        event.preventDefault();
        if (!invalid) void onSave({ brand: { color } });
      }}
    >
      {/* Vista previa en vivo: the page takes the colour being chosen; nothing is stored until Guardar. */}
      <BrandStyle color={color} />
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
                Usar el color de Daybook
              </button>
            )}
          </div>
          <p className="brand-color-note" id={noteId} role={invalid ? 'alert' : undefined}>
            {invalid
              ? 'Escribe el color con seis dígitos, por ejemplo #1d4ed8.'
              : color
                ? brandColorNote(color)
                : 'Sin color propio se usa el de Daybook.'}
          </p>
          <div className="brand-samples" aria-label="Vista previa del color">
            <BrandSample title="Tema claro" tones={tones.light} theme="light" />
            <BrandSample title="Tema oscuro" tones={tones.dark} theme="dark" />
          </div>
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

function BrandSample({ title, tones, theme }: { title: string; tones: BrandTones; theme: 'light' | 'dark' }) {
  const surface = BRAND_SURFACES[theme].surface,
    ink = theme === 'light' ? BRAND_SURFACES.graphite : '#ededed';
  return (
    <div className="brand-sample" style={{ background: surface, color: ink }}>
      <span className="brand-sample-rail" style={{ background: BRAND_SURFACES.rail[theme] }} aria-hidden="true">
        <i style={{ background: tones.rail }} />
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
