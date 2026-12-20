import {
  inspectLogo,
  LOGO_LIMITS,
  LOGO_MAX_BASE64,
  LOGO_SOURCE_TYPES,
  logoCanvasSize,
  LogoError,
  suggestBrandFromPixels,
  type LogoSuggestion,
} from '@/lib/brand-logo';

export interface PreparedLogo {
  /** The PNG to store, as base64 (no `data:` prefix). */
  base64: string;
  width: number;
  height: number;
  /** What the logo's own colours suggest for the brand. */
  suggestion: LogoSuggestion;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new LogoError('No pudimos leer ese archivo. Prueba con un PNG, JPG o SVG.'));
    image.src = url;
  });
}

/**
 * Browser only. Turns the file the administrator picked into the small PNG the server accepts, and reads its
 * colours on the way. The file itself never leaves the browser: what is sent is the picture redrawn on a canvas,
 * which also drops anything a file can carry besides pixels (scripts in an SVG, metadata in a photo).
 */
export async function prepareLogo(file: File): Promise<PreparedLogo> {
  if (!(LOGO_SOURCE_TYPES as readonly string[]).includes(file.type))
    throw new LogoError('Usa un archivo PNG, JPG, WebP o SVG.');
  if (file.size > LOGO_LIMITS.maxSourceBytes) throw new LogoError('El archivo pesa más de 5 MB. Usa uno más liviano.');
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    // An SVG without a size of its own reports 0: there is nothing to scale from.
    if (!image.naturalWidth || !image.naturalHeight)
      throw new LogoError('No pudimos leer el tamaño de ese archivo. Prueba con un PNG o JPG.');
    let size = logoCanvasSize(image.naturalWidth, image.naturalHeight);
    // A very detailed picture can weigh too much even at this size: shrink it until it fits.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) break;
      context.drawImage(image, 0, 0, size.width, size.height);
      const base64 = canvas.toDataURL('image/png').split(',')[1] ?? '';
      if (base64.length <= LOGO_MAX_BASE64) {
        inspectLogo(base64);
        const pixels = context.getImageData(0, 0, size.width, size.height).data;
        return { base64, ...size, suggestion: suggestBrandFromPixels(pixels, size.width, size.height) };
      }
      size = logoCanvasSize(size.width * 0.7, size.height * 0.7);
    }
    throw new LogoError('El logo es demasiado detallado para usarlo. Prueba con una versión más simple.');
  } finally {
    URL.revokeObjectURL(url);
  }
}
