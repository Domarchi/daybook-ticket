import { z } from 'zod';

import type { ApiResult, RequestOptions } from '@/api/client';

import { blobPutRequest, putBlob, type UploadXhr } from './blob';

/** Same limits as the web (lib/attachments-validation.ts and the message schema). */
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const MAX_PHOTOS = 5;

/** A photo chosen or taken on the phone, ready to send. */
export type Photo = { uri: string; name: string; contentType: string; size: number; body: unknown };

/** Where the file will belong: a new ticket (`request`), or a reply or internal note on a ticket. */
export type AttachmentScope = { draftId: string; kind: 'request' | 'reply' | 'note'; ticketId?: number };

const attachmentSchema = z.object({ id: z.string(), status: z.string() });
const reservationSchema = z.object({ attachment: attachmentSchema, pathname: z.string() });
const tokenSchema = z.object({ clientToken: z.string() });
const completedSchema = z.object({ attachment: attachmentSchema });

type Request = <T>(path: string, init?: RequestOptions<T>) => Promise<ApiResult<T>>;

export type UploadDeps = {
  request: Request;
  requestId: () => string;
  createXhr?: () => UploadXhr;
};

/** Why a photo cannot be sent, in the person's words; null when it can. */
export function photoProblem(photo: Pick<Photo, 'size' | 'contentType'>, count: number): string | null {
  if (count >= MAX_PHOTOS) return `Puedes adjuntar hasta ${MAX_PHOTOS} fotos por mensaje.`;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(photo.contentType))
    return 'Esa imagen está en un formato que no podemos recibir. Usa una foto JPG o PNG.';
  if (!photo.size) return 'No pudimos leer esa foto. Elige otra.';
  if (photo.size > MAX_PHOTO_BYTES) return 'La foto pesa más de 10 MB. Elige otra o tómala de nuevo.';
  return null;
}

/**
 * The web's four steps for one file: reserve it in Daybook, get a token that allows only that file, put the bytes
 * in the private store, and ask Daybook to check them. Returns the attachment id to send with the message; a file
 * that is not `ready` is never sent.
 */
export async function uploadPhoto(
  deps: UploadDeps,
  scope: AttachmentScope,
  photo: Photo,
  onProgress: (percent: number) => void,
): Promise<string> {
  const reservation = (
    await deps.request('/api/attachments/reserve', {
      method: 'POST',
      body: {
        draftId: scope.draftId,
        kind: scope.kind,
        ...(scope.ticketId ? { ticketId: scope.ticketId } : {}),
        name: photo.name,
        size: photo.size,
        contentType: photo.contentType,
      },
      schema: reservationSchema,
    })
  ).data;
  if (!reservation) throw new Error('No pudimos preparar la foto. Inténtalo de nuevo.');
  const id = reservation.attachment.id;

  const token = (
    await deps.request('/api/attachments/upload', {
      method: 'POST',
      body: {
        type: 'blob.generate-client-token',
        payload: {
          pathname: reservation.pathname,
          multipart: false,
          clientPayload: JSON.stringify({ attachmentId: id }),
        },
      },
      schema: tokenSchema,
    })
  ).data;
  if (!token) throw new Error('No pudimos autorizar la foto. Inténtalo de nuevo.');

  await putBlob(
    blobPutRequest({
      pathname: reservation.pathname,
      clientToken: token.clientToken,
      contentType: photo.contentType,
      size: photo.size,
      requestId: deps.requestId(),
    }),
    photo.body,
    onProgress,
    deps.createXhr,
  );

  const done = (
    await deps.request(`/api/attachments/${id}/complete`, { method: 'POST', body: {}, schema: completedSchema })
  ).data;
  if (done?.attachment.status !== 'ready')
    throw new Error('Daybook no pudo revisar la foto. Quítala y súbela de nuevo.');
  return id;
}
