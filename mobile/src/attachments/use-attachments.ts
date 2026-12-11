import { randomUUID } from 'expo-crypto';
import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';

import { useWorkspace } from '@/data';

import { PermissionDenied, choosePhotos, takePhoto } from './pick';
import { MAX_PHOTOS, photoProblem, uploadPhoto, type AttachmentScope, type Photo } from './upload';

export type DraftPhoto = {
  key: string;
  uri: string;
  name: string;
  /** Set once Daybook reserved it; the id that goes with the message. */
  id?: string;
  status: 'uploading' | 'ready' | 'failed';
  progress: number;
};

const listSchema = z.object({ configured: z.boolean() });

/**
 * The photos of one message being written. Each photo goes up as soon as it is chosen, so sending the message is
 * instant; the message waits only while a photo is still going up. After sending, `reset` starts a new draft.
 */
export function useAttachments(kind: AttachmentScope['kind'], ticketId?: number) {
  const { request } = useWorkspace();
  const [draftId, setDraftId] = useState(() => randomUUID());
  const [photos, setPhotos] = useState<DraftPhoto[]>([]);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  // How many photos the draft holds, read by the pickers between renders (several photos go up one after another).
  const count = useRef(0);
  useEffect(() => {
    count.current = photos.length;
  }, [photos.length]);

  // Whether this Daybook can receive files at all (a server without a private store says no).
  useEffect(() => {
    let active = true;
    const query = new URLSearchParams({ draftId, kind, ...(ticketId ? { ticketId: String(ticketId) } : {}) });
    request(`/api/attachments?${query.toString()}`, { schema: listSchema })
      .then(result => {
        if (active) setConfigured(result.data?.configured ?? false);
      })
      .catch(() => {
        if (active) setConfigured(false);
      });
    return () => {
      active = false;
    };
  }, [request, draftId, kind, ticketId]);

  const update = (key: string, change: Partial<DraftPhoto>) =>
    setPhotos(list => list.map(item => (item.key === key ? { ...item, ...change } : item)));

  const send = useCallback(
    async (photo: Photo) => {
      const problem = photoProblem(photo, count.current);
      if (problem) {
        setError(problem);
        return;
      }
      const key = randomUUID();
      count.current += 1;
      setPhotos(list => [...list, { key, uri: photo.uri, name: photo.name, status: 'uploading', progress: 0 }]);
      try {
        const id = await uploadPhoto(
          { request, requestId: () => `${Date.now()}:${randomUUID().slice(0, 8)}` },
          { draftId, kind, ...(ticketId ? { ticketId } : {}) },
          photo,
          progress => update(key, { progress }),
        );
        update(key, { id, status: 'ready', progress: 100 });
      } catch (cause) {
        update(key, { status: 'failed' });
        setError(cause instanceof Error ? cause.message : 'No pudimos subir la foto.');
      }
    },
    [request, draftId, kind, ticketId],
  );

  async function pick(source: 'camera' | 'library') {
    setError(null);
    try {
      const chosen =
        source === 'camera'
          ? [await takePhoto()].filter((item): item is Photo => item !== null)
          : await choosePhotos(MAX_PHOTOS - count.current);
      for (const photo of chosen) await send(photo);
    } catch (cause) {
      setError(
        cause instanceof PermissionDenied || cause instanceof Error ? cause.message : 'No pudimos abrir tus fotos.',
      );
    }
  }

  async function remove(key: string) {
    const photo = photos.find(item => item.key === key);
    setPhotos(list => list.filter(item => item.key !== key));
    setError(null);
    // A reserved file that is never sent is cleaned up by Daybook anyway; removing it now frees the slot at once.
    if (photo?.id) await request(`/api/attachments/${photo.id}`, { method: 'DELETE' }).catch(() => undefined);
  }

  const uploading = photos.some(item => item.status === 'uploading');
  const ready = photos.filter(item => item.status === 'ready' && item.id);

  return {
    photos,
    configured,
    error,
    uploading,
    full: photos.length >= MAX_PHOTOS,
    /** Only photos that went up whole; a failed one has to be removed or the message cannot be sent. */
    blocked: uploading || photos.some(item => item.status === 'failed'),
    takePhoto: () => pick('camera'),
    choosePhotos: () => pick('library'),
    remove,
    /** What the ticket or message carries: the draft and the ids of its photos. */
    payload: (): { draftId?: string; attachmentIds?: string[] } =>
      ready.length ? { draftId, attachmentIds: ready.map(item => item.id as string).sort() } : {},
    reset: () => {
      setPhotos([]);
      setError(null);
      setDraftId(randomUUID());
    },
  };
}

export type AttachmentControls = ReturnType<typeof useAttachments>;
