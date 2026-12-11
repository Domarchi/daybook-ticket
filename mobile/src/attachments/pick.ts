import * as ImagePicker from 'expo-image-picker';

import type { Photo } from './upload';

/** JPEG at 0.7 keeps a phone photo around 1–3 MB: sharp enough to read a screen or a label, quick on mobile data. */
const OPTIONS: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.7, exif: false };

const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** The type of a picked image: what the phone says, or what its name says when the phone says nothing. */
export function photoType(asset: { mimeType?: string | null; fileName?: string | null; uri: string }): string {
  if (asset.mimeType) return asset.mimeType.toLowerCase();
  const extension = (asset.fileName ?? asset.uri).split('?')[0].split('.').pop()?.toLowerCase();
  if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg';
  if (extension === 'png') return 'image/png';
  if (extension === 'webp') return 'image/webp';
  return 'application/octet-stream';
}

/**
 * The name the file gets in the ticket. Camera photos have none, so they are named by when they were taken. The
 * extension always matches the type, because Daybook checks that the bytes are what the name says.
 */
export function photoName(fileName: string | null | undefined, contentType: string, now = new Date()): string {
  const extension = EXTENSIONS[contentType] ?? 'bin';
  const base = (fileName ?? '')
    .replace(/\.[^.]*$/, '')
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .trim()
    .slice(0, 80);
  if (base) return `${base}.${extension}`;
  const pad = (value: number) => String(value).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `foto-${stamp}.${extension}`;
}

async function toPhoto(asset: ImagePicker.ImagePickerAsset): Promise<Photo> {
  const contentType = photoType(asset);
  // The bytes are read once, here: their real size is what Daybook reserves and what the store accepts.
  const body = await (await fetch(asset.uri)).blob();
  return { uri: asset.uri, name: photoName(asset.fileName, contentType), contentType, size: body.size, body };
}

export class PermissionDenied extends Error {}

/** Opens the camera. Null when the person backs out without taking a photo. */
export async function takePhoto(): Promise<Photo | null> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted)
    throw new PermissionDenied(
      permission.canAskAgain
        ? 'Para tomar una foto, permite que Daybook Ticket use la cámara.'
        : 'La cámara está bloqueada para Daybook Ticket. Actívala en los ajustes del teléfono, en Permisos.',
    );
  const result = await ImagePicker.launchCameraAsync(OPTIONS);
  if (result.canceled || !result.assets[0]) return null;
  return toPhoto(result.assets[0]);
}

/** Opens the phone's photo picker (no permission needed on recent Android). Empty when nothing was chosen. */
export async function choosePhotos(limit: number): Promise<Photo[]> {
  if (limit <= 0) return [];
  const result = await ImagePicker.launchImageLibraryAsync({
    ...OPTIONS,
    allowsMultipleSelection: limit > 1,
    selectionLimit: limit,
  });
  if (result.canceled) return [];
  return Promise.all(result.assets.slice(0, limit).map(toPhoto));
}
