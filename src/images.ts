/**
 * Achtergrondafbeeldingen staan los van de tekening in IndexedDB: ze zijn te groot
 * voor localStorage en zouden anders in elke stap van de geschiedenis terechtkomen.
 */
const STORE = 'images';
const urls = new Map<string, string>();

const done = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

async function objectStore(): Promise<IDBObjectStore> {
  const request = indexedDB.open('svg-webedit', 1);
  request.onupgradeneeded = () => request.result.createObjectStore(STORE);
  return (await done(request)).transaction(STORE, 'readwrite').objectStore(STORE);
}

export const imageUrl = (id: string): string | undefined => urls.get(id);

export interface LoadedImage {
  id: string;
  width: number;
  height: number;
  /** false als de browser de afbeelding niet kon bewaren; ze werkt dan tot de pagina sluit. */
  saved: boolean;
}

export async function addImage(file: Blob): Promise<LoadedImage> {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw new Error('Dit bestand is geen afbeelding die de browser kan tonen.');
  }
  const id = Math.random().toString(36).slice(2, 11);
  urls.set(id, url);
  let saved = true;
  try {
    await done((await objectStore()).put(file, id));
  } catch {
    saved = false;
  }
  return { id, width: img.naturalWidth || 100, height: img.naturalHeight || 100, saved };
}

/** Haalt na het laden van de pagina de bewaarde afbeelding op en ruimt oude afbeeldingen op. */
export async function restoreImage(id: string | undefined): Promise<boolean> {
  try {
    const images = await objectStore();
    const blob = id ? images.get(id) : null;
    const keys = images.getAllKeys();
    for (const key of await done(keys)) if (key !== id) images.delete(key);
    if (!id || !(blob?.result instanceof Blob)) return false;
    urls.set(id, URL.createObjectURL(blob.result));
    return true;
  } catch {
    return false;
  }
}
