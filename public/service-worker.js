const SOCIAL_MEDIA_CACHE = 'safari-max-social-media-v1'
const APP_SHELL_CACHE = 'safari-max-app-shell-v1'

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(APP_SHELL_CACHE)
    const response = await fetch('/')
    if (!response.ok) throw new Error(`Impossible de mettre en cache l’application (${response.status}).`)
    const html = await response.clone().text()
    await cache.put('/', response)
    const assetPaths = [...html.matchAll(/(?:src|href)=["']([^"']+)["']/g)]
      .map(match => match[1])
      .filter(path => {
        const asset = new URL(path, self.location.origin)
        return asset.origin === self.location.origin && /\.(?:js|css|svg|woff2?|png|ico)$/.test(asset.pathname)
      })
    await Promise.all(assetPaths.map(async path => {
      const assetResponse = await fetch(path)
      if (!assetResponse.ok) throw new Error(`Mise en cache impossible : ${path}`)
      await cache.put(path, assetResponse)
    }))
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('fetch', event => {
  const requestUrl = new URL(event.request.url)
  if (requestUrl.origin !== self.location.origin) return

  if (requestUrl.pathname === '/__safari_offline_media') {
    event.respondWith((async () => {
      const source = requestUrl.searchParams.get('src')
      if (!source) return new Response('URL de média manquante.', { status: 400 })

      let mediaUrl
      try {
        mediaUrl = new URL(source)
      } catch {
        return new Response('URL de média invalide.', { status: 400 })
      }
      if (
        mediaUrl.protocol !== 'https:' ||
        !mediaUrl.hostname.endsWith('.supabase.co') ||
        !mediaUrl.pathname.includes('/storage/v1/object/public/social-media/')
      ) {
        return new Response('Source de média non autorisée.', { status: 403 })
      }

      const cache = await caches.open(SOCIAL_MEDIA_CACHE)
      const cached = await cache.match(mediaUrl.href)
      if (cached) return cached

      try {
        const response = await fetch(mediaUrl.href)
        if (response.ok) await cache.put(mediaUrl.href, response.clone())
        return response
      } catch {
        return new Response('Ce média n’est pas disponible hors ligne.', { status: 503 })
      }
    })())
    return
  }

  const isDocument = event.request.mode === 'navigate'
  const isStaticAsset = ['script', 'style', 'font', 'image'].includes(event.request.destination)
  if (!isDocument && !isStaticAsset) return

  event.respondWith((async () => {
    const cache = await caches.open(APP_SHELL_CACHE)
    if (isDocument) {
      try {
        const response = await fetch(event.request)
        if (response.ok) await cache.put('/', response.clone())
        return response
      } catch {
        return (await cache.match('/')) ?? new Response('SAFARI MAX n’est pas disponible hors ligne.', { status: 503 })
      }
    }

    const cached = await cache.match(event.request)
    if (cached) return cached
    try {
      const response = await fetch(event.request)
      if (response.ok) await cache.put(event.request, response.clone())
      return response
    } catch {
      return new Response('Ressource hors ligne indisponible.', { status: 503 })
    }
  })())
})
