/**
 * Target photos live on the device that took them, in IndexedDB. They are not
 * uploaded: only the athlete ever saw them, and accepting uploads let any
 * account use the app to store and share whatever it liked. Scores and shot
 * positions sync as before. (Contributing a target for training sends its own
 * anonymous copy; see contribute.ts.)
 *
 * Keyed by the bout's image path, the same string the bout row holds.
 */

const DB = '545-photos'
const STORE = 'photos'

export interface StoredPhoto {
  full: Blob
  thumb: Blob
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

/** One transaction; resolves once it has committed, not just been asked. */
async function run<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open()
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const req = work(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(req ? req.result : undefined)
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

export async function savePhoto(path: string, photo: StoredPhoto): Promise<void> {
  await run('readwrite', (s) => { s.put(photo, path) })
  // Ask the browser not to clear these when space runs short. It may say no.
  void navigator.storage?.persist?.().catch(() => undefined)
}

/** Null when this device does not have it, or cannot read its own storage. */
export async function loadPhoto(path: string): Promise<StoredPhoto | null> {
  try {
    return ((await run('readonly', (s) => s.get(path))) as StoredPhoto | undefined) ?? null
  } catch {
    return null
  }
}

// One object URL per photo for the life of the page, so lists can be redrawn
// without piling up copies.
const urls = new Map<string, string>()

export async function localPhotoUrl(path: string, size: keyof StoredPhoto): Promise<string | null> {
  const key = `${size}:${path}`
  const known = urls.get(key)
  if (known) return known
  const photo = await loadPhoto(path)
  if (!photo) return null
  const url = URL.createObjectURL(photo[size])
  urls.set(key, url)
  return url
}

export async function removePhotos(paths: string[]): Promise<void> {
  for (const path of paths) {
    for (const size of ['full', 'thumb'] as const) {
      const url = urls.get(`${size}:${path}`)
      if (url) URL.revokeObjectURL(url)
      urls.delete(`${size}:${path}`)
    }
  }
  try {
    await run('readwrite', (s) => { for (const path of paths) s.delete(path) })
  } catch {
    // No storage on this device means there is nothing here to remove.
  }
}

/** Every photo on this device belonging to one account (paths start with its id). */
export async function removePhotosUnder(prefix: string): Promise<void> {
  try {
    const keys = (await run('readonly', (s) => s.getAllKeys())) ?? []
    await removePhotos(keys.filter((k): k is string => typeof k === 'string' && k.startsWith(prefix)))
  } catch {
    // No storage on this device means there is nothing here to remove.
  }
}
