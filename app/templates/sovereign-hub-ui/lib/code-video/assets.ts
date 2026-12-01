import type { VideoAssets } from "./project"

const temporary = new Map<string, VideoAssets>()

function openAssets(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("malik-code-video", 1)
    request.onupgradeneeded = () => request.result.createObjectStore("exports")
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error("Browser storage is unavailable."))
  })
}

export async function saveVideoAssets(id: string, assets: VideoAssets) {
  try {
    const db = await openAssets()
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction("exports", "readwrite")
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error)
        tx.onerror = () => reject(tx.error)
        tx.objectStore("exports").put(assets, id)
      })
    } finally { db.close() }
  } catch {
    temporary.set(id, assets)
    if (temporary.size > 2) temporary.delete(temporary.keys().next().value!)
  }
}

export async function loadVideoAssets(id: string): Promise<VideoAssets | undefined> {
  if (temporary.has(id)) return temporary.get(id)
  try {
    const db = await openAssets()
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction("exports").objectStore("exports").get(id)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
    } finally { db.close() }
  } catch {
    return undefined
  }
}

export async function deleteVideoAssets(ids: readonly string[]) {
  if (!ids.length) return
  ids.forEach(id => temporary.delete(id))
  try {
    const db = await openAssets()
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction("exports", "readwrite")
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error)
        tx.onerror = () => reject(tx.error)
        ids.forEach(id => tx.objectStore("exports").delete(id))
      })
    } finally { db.close() }
  } catch { /* Clearing history can still finish if browser storage is disabled. */ }
}
