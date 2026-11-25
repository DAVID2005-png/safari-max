const CACHE_NAME = 'safari-max-social-media-v1'
const STORAGE_KEY = 'safari-max:social-offline-posts'

export type OfflineEntry<T> = {
  post: T
  mediaUrl: string
  soundUrl: string | null
  savedAt: string
}

type StoredEntry = OfflineEntry<{ id: string; media_path: string }> 

function readStoredEntries(): StoredEntry[] {
  const raw = localStorage.getItem(STORAGE_KEY)
  if (!raw) return []
  const parsed: unknown = JSON.parse(raw)
  if (!Array.isArray(parsed)) throw new Error('La liste des vidéos hors ligne est illisible. Effacez-la puis réessayez.')
  return parsed.map((entry, index) => {
    if (
      typeof entry !== 'object' || entry === null ||
      typeof entry.mediaUrl !== 'string' ||
      !(entry.soundUrl === null || typeof entry.soundUrl === 'string') ||
      typeof entry.savedAt !== 'string' ||
      typeof entry.post !== 'object' || entry.post === null ||
      !('id' in entry.post) || typeof entry.post.id !== 'string' ||
      !('media_path' in entry.post) || typeof entry.post.media_path !== 'string'
    ) {
      throw new Error(`L’enregistrement hors ligne n°${index + 1} est invalide.`)
    }
    return entry as StoredEntry
  })
}

async function cachePublicAsset(url: string) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Téléchargement impossible (${response.status}) : ${url}`)
  const cache = await caches.open(CACHE_NAME)
  await cache.put(url, response)
}

export async function saveSocialPostOfflineFromBlob<T extends { id: string; media_path: string; sound_path: string | null }>(
  post: T,
  mediaUrl: string,
  mediaBlob: Blob,
  soundUrl: string | null,
) {
  if (!('caches' in window)) throw new Error('Le stockage hors ligne n’est pas pris en charge par ce navigateur.')
  const cache = await caches.open(CACHE_NAME)
  await cache.put(mediaUrl, new Response(mediaBlob, {
    headers: { 'Content-Type': mediaBlob.type || 'application/octet-stream' },
  }))
  if (soundUrl) await cachePublicAsset(soundUrl)
  const entries = readStoredEntries().filter(entry => entry.post.id !== post.id)
  entries.unshift({ post, mediaUrl, soundUrl, savedAt: new Date().toISOString() })
  localStorage.setItem(STORAGE_KEY, JSON.stringify(entries))
}

export async function loadSocialOfflinePosts<T extends { id: string; media_path: string }>() {
  if (!('caches' in window)) throw new Error('Le stockage hors ligne n’est pas pris en charge par ce navigateur.')
  const entries = readStoredEntries()
  const cache = await caches.open(CACHE_NAME)
  const posts: Array<T & { is_offline: true }> = []
  for (const entry of entries) {
    const media = await cache.match(entry.mediaUrl)
    if (!media) throw new Error(`Le fichier hors ligne « ${entry.post.id} » est manquant. Supprimez son enregistrement et téléchargez-le à nouveau.`)
    if (entry.soundUrl && !(await cache.match(entry.soundUrl))) {
      throw new Error(`Le son de « ${entry.post.id} » est manquant. Supprimez son enregistrement et téléchargez-le à nouveau.`)
    }
    posts.push({ ...entry.post, is_offline: true } as T & { is_offline: true })
  }
  return posts
}

export async function removeSocialOfflinePost(postId: string) {
  const entries = readStoredEntries()
  const removed = entries.find(entry => entry.post.id === postId)
  if (!removed) return
  const remaining = entries.filter(entry => entry.post.id !== postId)
  const cache = await caches.open(CACHE_NAME)
  if (!remaining.some(entry => entry.mediaUrl === removed.mediaUrl)) await cache.delete(removed.mediaUrl)
  if (removed.soundUrl && !remaining.some(entry => entry.soundUrl === removed.soundUrl)) await cache.delete(removed.soundUrl)
  localStorage.setItem(STORAGE_KEY, JSON.stringify(remaining))
}

export function offlineProxyUrl(url: string) {
  return `/__safari_offline_media?src=${encodeURIComponent(url)}`
}

export function isSocialPostOffline(postId: string) {
  return readStoredEntries().some(entry => entry.post.id === postId)
}

export function getSocialOfflinePostIds() {
  return new Set(readStoredEntries().map(entry => entry.post.id))
}
