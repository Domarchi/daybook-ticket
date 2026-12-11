import { fireEvent, render, screen } from '@testing-library/react-native';

import type { AttachmentControls } from '@/attachments/use-attachments';
import { ThemeProvider } from '@/theme';

import { PhotoButtons, PhotoStrip } from '../photo-tray';

jest.mock('expo-image', () => ({ Image: () => null }));

function controls(change: Partial<AttachmentControls> = {}): AttachmentControls {
  return {
    photos: [],
    configured: true,
    error: null,
    uploading: false,
    full: false,
    blocked: false,
    takePhoto: jest.fn(async () => {}),
    choosePhotos: jest.fn(async () => {}),
    remove: jest.fn(async () => {}),
    payload: () => ({}),
    reset: jest.fn(),
    ...change,
  };
}

describe('PhotoButtons', () => {
  it('abre la cámara y la galería', async () => {
    const value = controls();
    await render(
      <ThemeProvider scheme="light">
        <PhotoButtons controls={value} />
      </ThemeProvider>,
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Tomar foto' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Elegir fotos de la galería' }));
    expect(value.takePhoto).toHaveBeenCalledTimes(1);
    expect(value.choosePhotos).toHaveBeenCalledTimes(1);
  });

  it('dice por qué no hay fotos cuando el espacio no las recibe', async () => {
    await render(
      <ThemeProvider scheme="light">
        <PhotoButtons controls={controls({ configured: false })} />
      </ThemeProvider>,
    );
    expect(screen.getByText(/todavía no recibe fotos/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Tomar foto' })).toBeNull();
  });
});

describe('PhotoStrip', () => {
  it('anuncia el avance de cada foto y permite quitarla', async () => {
    const value = controls({
      photos: [
        { key: 'k1', uri: 'file:///a.jpg', name: 'a.jpg', status: 'uploading', progress: 40 },
        { key: 'k2', uri: 'file:///b.jpg', name: 'b.jpg', id: 'id2', status: 'failed', progress: 0 },
      ],
      error: 'No pudimos subir la foto. Inténtalo de nuevo.',
    });
    await render(
      <ThemeProvider scheme="dark">
        <PhotoStrip controls={value} />
      </ThemeProvider>,
    );
    expect(screen.getByLabelText('Foto a.jpg, subiendo, 40 %')).toBeTruthy();
    expect(screen.getByLabelText('Foto b.jpg, no se pudo subir')).toBeTruthy();
    expect(screen.getByText('No pudimos subir la foto. Inténtalo de nuevo.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Quitar la foto b.jpg' }));
    expect(value.remove).toHaveBeenCalledWith('k2');
  });
});
