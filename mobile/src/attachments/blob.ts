/**
 * Sending a photo's bytes straight to the private file store, the way the web does with `upload()` from
 * `@vercel/blob/client`: Daybook gives a short-lived token that only allows this one file (its path, type and size),
 * and the phone puts the bytes with it. The app does not install that package (it brings Node-only code), so the
 * request is written here. `scripts/mobile-blob.test.ts` at the repository root fails when the web's package moves
 * to another API version, so both keep speaking the same protocol.
 */

/** Version of the store's API the web's package speaks (`BLOB_API_VERSION` in `@vercel/blob`). */
export const BLOB_API_VERSION = 13;
export const BLOB_API_URL = 'https://vercel.com/api/blob';

/**
 * The store a client token belongs to: `vercel_blob_client_<store>_<signed part>`. The store goes in a header of its
 * own; a token of any other shape is refused before anything is sent.
 */
export function storeIdFromClientToken(token: string): string {
  const [vercel, blob, client, store] = token.split('_');
  if (vercel !== 'vercel' || blob !== 'blob' || client !== 'client' || !store || !/^[A-Za-z0-9]+$/.test(store))
    throw new Error('La autorización para subir la foto no es válida.');
  return store;
}

export type BlobPut = { url: string; headers: Record<string, string> };

/** The request that puts one file: private, with its exact type and size, never replacing another file. */
export function blobPutRequest(input: {
  pathname: string;
  clientToken: string;
  contentType: string;
  size: number;
  requestId: string;
}): BlobPut {
  const store = storeIdFromClientToken(input.clientToken);
  return {
    url: `${BLOB_API_URL}/?${new URLSearchParams({ pathname: input.pathname }).toString()}`,
    headers: {
      authorization: `Bearer ${input.clientToken}`,
      'x-api-version': String(BLOB_API_VERSION),
      'x-vercel-blob-store-id': store,
      'x-api-blob-request-id': `${store}:${input.requestId}`,
      'x-api-blob-request-attempt': '0',
      'x-vercel-blob-access': 'private',
      'x-content-type': input.contentType,
      'x-content-length': String(input.size),
    },
  };
}

/** The part of `XMLHttpRequest` the upload uses, so tests can stand in for the network. */
export type UploadXhr = {
  open(method: string, url: string): void;
  setRequestHeader(name: string, value: string): void;
  send(body: unknown): void;
  abort(): void;
  status: number;
  timeout: number;
  onload: (() => void) | null;
  onerror: (() => void) | null;
  ontimeout: (() => void) | null;
  upload: { onprogress: ((event: { loaded: number; total: number }) => void) | null } | null;
};

/**
 * Sends the bytes with progress (0–100). XMLHttpRequest instead of fetch: on a phone it is the one that reports how
 * much has gone up. Resolves when the store accepted the file; Daybook then checks the bytes themselves.
 */
export function putBlob(
  request: BlobPut,
  body: unknown,
  onProgress: (percent: number) => void,
  createXhr: () => UploadXhr = () => new XMLHttpRequest() as unknown as UploadXhr,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = createXhr();
    xhr.open('PUT', request.url);
    for (const [name, value] of Object.entries(request.headers)) xhr.setRequestHeader(name, value);
    xhr.timeout = 120_000;
    if (xhr.upload)
      xhr.upload.onprogress = event => {
        if (event.total > 0) onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
      };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve();
      } else reject(new Error('No pudimos subir la foto. Inténtalo de nuevo.'));
    };
    xhr.onerror = () => reject(new Error('Se cortó la conexión mientras subía la foto. Inténtalo de nuevo.'));
    xhr.ontimeout = () => reject(new Error('La foto tardó demasiado en subir. Revisa tu señal e inténtalo de nuevo.'));
    xhr.send(body);
  });
}
