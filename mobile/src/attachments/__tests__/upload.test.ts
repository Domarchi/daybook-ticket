import { BLOB_API_VERSION, blobPutRequest, putBlob, storeIdFromClientToken, type UploadXhr } from '../blob';
import { photoName, photoType } from '../pick';
import { MAX_PHOTO_BYTES, photoProblem, uploadPhoto, type Photo } from '../upload';

jest.mock('expo-image-picker', () => ({}));

type Sent = { method?: string; url?: string; headers: Record<string, string> };

const TOKEN = 'vercel_blob_client_AbC123_c2lnbmVkLnBheWxvYWQ=';

/** A stand-in for XMLHttpRequest that records what was sent and answers with `status`. */
function fakeXhr(status: number, sent: Sent) {
  return (): UploadXhr => {
    const xhr: UploadXhr = {
      status: 0,
      timeout: 0,
      onload: null,
      onerror: null,
      ontimeout: null,
      upload: { onprogress: null },
      open(method, url) {
        sent.method = method;
        sent.url = url;
      },
      setRequestHeader(name, value) {
        sent.headers[name] = value;
      },
      send() {
        xhr.upload?.onprogress?.({ loaded: 50, total: 100 });
        xhr.status = status;
        xhr.onload?.();
      },
      abort() {},
    };
    return xhr;
  };
}

describe('petición al almacén privado', () => {
  it('saca el almacén del token y rechaza uno que no es de cliente', () => {
    expect(storeIdFromClientToken(TOKEN)).toBe('AbC123');
    expect(() => storeIdFromClientToken('vercel_blob_rw_AbC123_secreto')).toThrow();
    expect(() => storeIdFromClientToken('otra-cosa')).toThrow();
  });

  it('sube un archivo privado, con su tipo y tamaño exactos, al camino reservado', () => {
    const put = blobPutRequest({
      pathname: 'daybook/production/abc/1.bin',
      clientToken: TOKEN,
      contentType: 'image/jpeg',
      size: 1234,
      requestId: 'r1',
    });
    expect(put.url).toBe('https://vercel.com/api/blob/?pathname=daybook%2Fproduction%2Fabc%2F1.bin');
    expect(put.headers).toMatchObject({
      authorization: `Bearer ${TOKEN}`,
      'x-api-version': String(BLOB_API_VERSION),
      'x-vercel-blob-store-id': 'AbC123',
      'x-vercel-blob-access': 'private',
      'x-content-type': 'image/jpeg',
      'x-content-length': '1234',
    });
  });

  it('informa el avance y termina en 100', async () => {
    const sent: Sent = { headers: {} };
    const progress: number[] = [];
    await putBlob(
      { url: 'https://vercel.com/api/blob/?pathname=x', headers: { a: '1' } },
      'bytes',
      value => progress.push(value),
      fakeXhr(200, sent),
    );
    expect(sent.method).toBe('PUT');
    expect(sent.headers.a).toBe('1');
    expect(progress).toEqual([50, 100]);
  });

  it('falla con un mensaje claro si el almacén no acepta', async () => {
    await expect(
      putBlob(
        { url: 'https://vercel.com/api/blob/?pathname=x', headers: {} },
        'bytes',
        () => {},
        fakeXhr(403, { headers: {} }),
      ),
    ).rejects.toThrow('No pudimos subir la foto');
  });
});

describe('subir una foto', () => {
  const photo: Photo = {
    uri: 'file:///foto.jpg',
    name: 'foto.jpg',
    contentType: 'image/jpeg',
    size: 2048,
    body: 'bytes',
  };

  it('reserva, pide el token, sube los bytes y pide revisarlos, en ese orden', async () => {
    const calls: { path: string; body: unknown }[] = [];
    const answers: Record<string, unknown> = {
      '/api/attachments/reserve': { attachment: { id: 'a1', status: 'reserved' }, pathname: 'daybook/qa/a1.bin' },
      '/api/attachments/upload': { type: 'blob.generate-client-token', clientToken: TOKEN },
      '/api/attachments/a1/complete': { attachment: { id: 'a1', status: 'ready' } },
    };
    const request = jest.fn(
      async (path: string, init?: { body?: unknown; schema?: { parse: (v: unknown) => unknown } }) => {
        calls.push({ path, body: init?.body });
        return { data: init?.schema ? init.schema.parse(answers[path]) : answers[path], etag: null, status: 200 };
      },
    );
    const sent: Sent = { headers: {} };
    const id = await uploadPhoto(
      { request: request as never, requestId: () => 'r1', createXhr: fakeXhr(200, sent) },
      { draftId: 'd1', kind: 'reply', ticketId: 7 },
      photo,
      () => {},
    );
    expect(id).toBe('a1');
    expect(calls.map(call => call.path)).toEqual([
      '/api/attachments/reserve',
      '/api/attachments/upload',
      '/api/attachments/a1/complete',
    ]);
    expect(calls[0].body).toEqual({
      draftId: 'd1',
      kind: 'reply',
      ticketId: 7,
      name: 'foto.jpg',
      size: 2048,
      contentType: 'image/jpeg',
    });
    expect(calls[1].body).toEqual({
      type: 'blob.generate-client-token',
      payload: { pathname: 'daybook/qa/a1.bin', multipart: false, clientPayload: '{"attachmentId":"a1"}' },
    });
    expect(sent.url).toContain('pathname=daybook%2Fqa%2Fa1.bin');
  });

  it('no da por lista una foto que Daybook no aprobó', async () => {
    const request = jest.fn(async (path: string, init?: { schema?: { parse: (v: unknown) => unknown } }) => {
      const answer =
        path === '/api/attachments/reserve'
          ? { attachment: { id: 'a1', status: 'reserved' }, pathname: 'p' }
          : path === '/api/attachments/upload'
            ? { clientToken: TOKEN }
            : { attachment: { id: 'a1', status: 'invalid' } };
      return { data: init?.schema ? init.schema.parse(answer) : answer, etag: null, status: 200 };
    });
    await expect(
      uploadPhoto(
        { request: request as never, requestId: () => 'r', createXhr: fakeXhr(200, { headers: {} }) },
        { draftId: 'd', kind: 'request' },
        photo,
        () => {},
      ),
    ).rejects.toThrow('no pudo revisar');
  });
});

describe('qué fotos se aceptan', () => {
  it('acepta JPG, PNG y WebP de hasta 10 MB, y hasta 5 por mensaje', () => {
    expect(photoProblem({ size: 1000, contentType: 'image/jpeg' }, 0)).toBeNull();
    expect(photoProblem({ size: 1000, contentType: 'image/heic' }, 0)).toMatch('formato');
    expect(photoProblem({ size: MAX_PHOTO_BYTES + 1, contentType: 'image/png' }, 0)).toMatch('10 MB');
    expect(photoProblem({ size: 1000, contentType: 'image/webp' }, 5)).toMatch('hasta 5');
    expect(photoProblem({ size: 0, contentType: 'image/jpeg' }, 0)).toMatch('No pudimos leer');
  });

  it('el nombre siempre termina en la extensión de su tipo', () => {
    expect(photoName('IMG_2041.HEIC', 'image/jpeg')).toBe('IMG_2041.jpg');
    expect(photoName(null, 'image/jpeg', new Date(2026, 11, 10, 9, 5, 7))).toBe('foto-20261210-090507.jpg');
    expect(photoName('pantalla/../../x.png', 'image/png')).toBe('pantallax.png');
  });

  it('reconoce el tipo aunque el teléfono no lo diga', () => {
    expect(photoType({ uri: 'file:///a/b.JPG' })).toBe('image/jpeg');
    expect(photoType({ uri: 'file:///a/b', mimeType: 'image/PNG' })).toBe('image/png');
    expect(photoType({ uri: 'file:///a/b.gif' })).toBe('application/octet-stream');
  });
});
