import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, FormEvent } from 'react'
import {
  ArrowLeft, Bookmark, Camera, CircleStop, Download, Eye, Heart, ImagePlus, LogIn, Maximize2,
  MessageCircle, Mic, MoreHorizontal, Music2, Pause, Play, Radio, Repeat2, Reply, Send,
  Copy, ShieldAlert, Trash2,
  Sparkles, Upload, UserPlus, Video, Volume2, VolumeX, X,
} from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { supabase } from '../lib/supabase'
import { getUserFacingError, isExpiredSessionError, isInvalidRefreshTokenError } from '../lib/userFacingError'
import { getSocialOfflinePostIds, loadSocialOfflinePosts, offlineProxyUrl, removeSocialOfflinePost, saveSocialPostOfflineFromBlob } from '../lib/socialOffline'
import { MediaViewer } from './MediaViewer'

type ProfileSummary = {
  id: string
  username: string | null
  display_name: string
  avatar_path: string | null
}

type FeedPost = {
  id: string
  user_id: string
  caption: string
  media_path: string
  media_kind: 'video' | 'image'
  duration_seconds: number | null
  sound_title: string | null
  sound_artist: string | null
  sound_path: string | null
  filter_name: string | null
  created_at: string
  profile: ProfileSummary | null
  likes: Array<{ count: number }>
  comments: Array<{ count: number }>
  reposts: Array<{ count: number }>
  views: { view_count: number } | null
  is_offline?: boolean
}

type CommentRow = {
  id: string
  user_id: string
  body: string
  parent_id: string | null
  voice_path: string | null
  created_at: string
  profile: Pick<ProfileSummary, 'username' | 'display_name' | 'avatar_path'> | null
}

type SocialExperienceProps = {
  openComposer: boolean
  onComposerClose: () => void
  onRequestAuth: () => void
  onRequestLive: () => void
  onOpenProfile: (userId: string) => void
  showFavorites?: boolean
  creatorId?: string | null
  focusedPostId?: string | null
  offlineOnly?: boolean
}

const feedSelection = `
  id, user_id, caption, media_path, media_kind, duration_seconds,
  sound_title, sound_artist, sound_path, filter_name, created_at,
  profile:profiles!posts_user_id_fkey(id, username, display_name, avatar_path),
  likes:post_likes(count),
  comments:post_comments(count),
  reposts:post_reposts(count),
  views:post_view_counts(view_count)
`

const effectStyles: Record<string, CSSProperties['filter']> = {
  Chaud: 'sepia(.22) saturate(1.2)',
  Noir: 'grayscale(1)',
  Vif: 'saturate(1.45) contrast(1.06)',
  Doux: 'brightness(1.06) saturate(.82)',
  Cinéma: 'contrast(1.12) saturate(.9) sepia(.08)',
  Froid: 'hue-rotate(12deg) saturate(1.08)',
  Doré: 'sepia(.35) saturate(1.45) contrast(1.08)',
  Mat: 'contrast(.9) brightness(1.08) saturate(.8)',
  Rétro: 'sepia(.18) hue-rotate(-8deg) saturate(.82) contrast(1.1)',
  Océan: 'hue-rotate(165deg) saturate(1.12)',
  Éclat: 'brightness(1.1) saturate(1.25) contrast(1.05)',
  Dramatique: 'contrast(1.3) saturate(1.12) brightness(.93)',
  Portrait: 'brightness(1.04) saturate(1.08) contrast(1.05)',
}

const filterOptions = ['', ...Object.keys(effectStyles)]

async function clearInvalidLocalSession() {
  const { error } = await supabase.auth.signOut({ scope: 'local' })
  if (error) console.error('[SAFARI MAX] Impossible de nettoyer la session locale.', error)
}

async function retryWithFreshSession(userId: string, operation: () => Promise<{ error: { message: string } | null }>) {
  const initialResult = await operation()
  if (!initialResult.error) return
  if (!isExpiredSessionError(initialResult.error)) throw initialResult.error

  const { data, error } = await supabase.auth.refreshSession()
  if (error && isInvalidRefreshTokenError(error)) {
    await clearInvalidLocalSession()
    throw new Error('Votre session SAFARI MAX a expiré. Reconnectez-vous pour continuer.')
  }
  if (error) throw new Error(getUserFacingError(error, 'Impossible de renouveler votre session SAFARI MAX. Reconnectez-vous.'))
  if (!data.session) throw new Error('Votre session SAFARI MAX a expiré. Reconnectez-vous pour continuer.')
  if (data.session.user.id !== userId) throw new Error('Le compte actif a changé. Reconnectez-vous avec le compte qui publie.')

  const retryResult = await operation()
  if (!retryResult.error) return
  if (isExpiredSessionError(retryResult.error)) {
    throw new Error('Votre session SAFARI MAX est toujours invalide. Reconnectez-vous puis réessayez.')
  }
  throw retryResult.error
}

async function retryQueryWithFreshSession<T extends { error: { message: string } | null }>(
  userId: string | null,
  operation: () => PromiseLike<T>,
  retryWithoutSession = true,
) {
  const initialResult = await operation()
  if (!initialResult.error || !isExpiredSessionError(initialResult.error)) return initialResult

  const { data, error } = await supabase.auth.refreshSession()
  if (error && isInvalidRefreshTokenError(error)) {
    await clearInvalidLocalSession()
    if (!retryWithoutSession) {
      throw new Error('Votre session SAFARI MAX a expiré. Reconnectez-vous pour continuer.')
    }
    return await operation()
  }
  if (error) throw new Error(getUserFacingError(error, 'Impossible de renouveler votre session SAFARI MAX. Reconnectez-vous.'))
  if (!data.session) {
    await clearInvalidLocalSession()
    if (!retryWithoutSession) {
      throw new Error('Votre session SAFARI MAX a expiré. Reconnectez-vous pour continuer.')
    }
    return await operation()
  }
  if (userId && data.session.user.id !== userId) {
    throw new Error('Le compte actif a changé. Reconnectez-vous, puis réessayez.')
  }

  const retryResult = await operation()
  if (retryResult.error && isExpiredSessionError(retryResult.error)) {
    throw new Error('Votre session SAFARI MAX est toujours invalide. Reconnectez-vous puis réessayez.')
  }
  return retryResult
}

function getErrorMessage(error: unknown) {
  return getUserFacingError(error, 'Une panne SAFARI MAX empêche cette action. Réessayez dans quelques instants.')
}

function downloadMedia(url: string, onProgress: (percent: number | null) => void) {
  return new Promise<Blob>((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open('GET', url)
    request.responseType = 'blob'
    request.onprogress = event => {
      onProgress(event.lengthComputable && event.total > 0
        ? Math.min(99, Math.floor((event.loaded / event.total) * 100))
        : null)
    }
    request.onload = () => {
      if (request.status < 200 || request.status >= 300 || !(request.response instanceof Blob)) {
        reject(new Error(`Le serveur a répondu avec le statut ${request.status || 'inconnu'}.`))
        return
      }
      resolve(request.response)
    }
    request.onerror = () => reject(new Error('Vérifiez votre connexion Internet et réessayez.'))
    request.onabort = () => reject(new Error('Le téléchargement a été interrompu.'))
    request.send()
  })
}

function saveBlobToDevice(blob: Blob, filename: string) {
  const objectUrl = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = objectUrl
  link.download = filename
  link.hidden = true
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000)
}

function mediaUrl(path: string, bucket: 'social-media' | 'avatars' = 'social-media') {
  return supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl
}

function shufflePage(posts: FeedPost[], seed: number) {
  const shuffled = [...posts]
  let state = Math.floor(seed * 0x100000000) || 1
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x100000000
  }
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1))
    ;[shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]]
  }
  return shuffled
}

function FeedMedia({
  post, onOpenViewer, onView, muted, onToggleMuted,
}: {
  post: FeedPost
  onOpenViewer: () => void
  onView: (post: FeedPost) => void
  muted: boolean
  onToggleMuted: () => void
}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const [playBlocked, setPlayBlocked] = useState(false)
  const filter = effectStyles[post.filter_name ?? ''] ?? 'none'
  const remoteSource = mediaUrl(post.media_path)
  const source = post.is_offline ? offlineProxyUrl(remoteSource) : remoteSource
  const soundSource = post.sound_path ? (post.is_offline ? offlineProxyUrl(mediaUrl(post.sound_path)) : mediaUrl(post.sound_path)) : null

  useEffect(() => {
    const frame = frameRef.current
    const video = videoRef.current
    if (!frame) return
    let viewTimer: number | undefined

    const observer = new IntersectionObserver(entries => {
      const visible = entries.some(entry => entry.isIntersecting && entry.intersectionRatio >= 0.65)
      if (visible) {
        if (video && post.media_kind === 'video') {
          void video.play().then(() => setPlayBlocked(false)).catch(() => setPlayBlocked(true))
        }
        if (!viewTimer) viewTimer = window.setTimeout(() => onView(post), 1500)
      } else {
        if (viewTimer) window.clearTimeout(viewTimer)
        video?.pause()
      }
    }, { threshold: [0, 0.65] })
    observer.observe(frame)
    return () => {
      if (viewTimer) window.clearTimeout(viewTimer)
      observer.disconnect()
    }
  }, [muted, onView, post.id, post.media_kind, post.media_path])

  return (
    <div className="social-media-shell">
      <div className="social-media-frame" ref={frameRef}>
        {post.media_kind === 'video' ? <>
          <video
            ref={videoRef}
            src={source}
            playsInline
            loop
            muted={muted}
            preload="metadata"
            style={{ filter }}
            aria-label={`Vidéo de ${post.profile?.display_name ?? 'un membre'}`}
          />
          {playBlocked && <button className="media-play-prompt" onClick={() => {
            const video = videoRef.current
            if (video) void video.play().then(() => setPlayBlocked(false)).catch(() => setPlayBlocked(true))
          }}>Lire la vidéo</button>}
        </> : <img className="social-image" src={source} alt={post.caption || 'Publication'} loading="lazy" style={{ filter }}/>}
        {soundSource && <audio className="post-sound-player" src={soundSource} controls preload="none" aria-label={`Écouter ${post.sound_title ?? 'le son associé'}`}/>}
      </div>
      <div className="media-utility-controls" aria-label="Commandes du média">
        {post.media_kind === 'video' && <button className="media-sound-toggle" aria-label={muted ? 'Activer le son' : 'Couper le son'} onClick={onToggleMuted}>
          {muted ? <VolumeX size={16}/> : <Volume2 size={16}/>}
        </button>}
        <button className="media-expand-button" onClick={onOpenViewer} aria-label={`Agrandir ${post.media_kind === 'video' ? 'la vidéo' : 'la photo'}`}><Maximize2 size={16}/></button>
      </div>
    </div>
  )
}

export function SocialExperience({
  openComposer, onComposerClose, onRequestAuth, onRequestLive,
  onOpenProfile, showFavorites = false, creatorId = null, focusedPostId = null, offlineOnly = false,
}: SocialExperienceProps) {
  const { session, isAdmin } = useAuth()
  const [posts, setPosts] = useState<FeedPost[]>([])
  const [likedPostIds, setLikedPostIds] = useState<Set<string>>(new Set())
  const [repostedIds, setRepostedIds] = useState<Set<string>>(new Set())
  const [followedIds, setFollowedIds] = useState<Set<string>>(new Set())
  const [favoritePostIds, setFavoritePostIds] = useState<Set<string>>(new Set())
  const [feedError, setFeedError] = useState('')
  const [loadingFeed, setLoadingFeed] = useState(true)
  const [loadingMorePosts, setLoadingMorePosts] = useState(false)
  const [hasMorePosts, setHasMorePosts] = useState(true)
  const [feedSeed] = useState(() => Math.random())
  const [offlinePostIds, setOfflinePostIds] = useState<Set<string>>(new Set())
  const [downloadingPostId, setDownloadingPostId] = useState<string | null>(null)
  const [downloadProgress, setDownloadProgress] = useState<{ postId: string; percent: number | null } | null>(null)
  const [videoMuted, setVideoMuted] = useState(false)
  const [likersForPost, setLikersForPost] = useState<{ post: FeedPost; users: ProfileSummary[] } | null>(null)
  const viewedPostIds = useRef(new Set<string>())
  const feedScrollRef = useRef<HTMLDivElement>(null)
  const feedEndRef = useRef<HTMLDivElement>(null)
  const feedOffsetRef = useRef(0)
  const hasMorePostsRef = useRef(true)
  const loadingMorePostsRef = useRef(false)
  const [feedMode, setFeedMode] = useState<'for-you' | 'following'>('for-you')
  const [composerOpen, setComposerOpen] = useState(false)
  const [creatorStep, setCreatorStep] = useState<'choose' | 'camera' | 'edit'>('choose')
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [soundFile, setSoundFile] = useState<File | null>(null)
  const [mediaPreviewUrl, setMediaPreviewUrl] = useState('')
  const [soundPreviewUrl, setSoundPreviewUrl] = useState('')
  const [caption, setCaption] = useState('')
  const [soundTitle, setSoundTitle] = useState('')
  const [soundArtist, setSoundArtist] = useState('')
  const [filterName, setFilterName] = useState('')
  const [uploading, setUploading] = useState(false)
  const [activeComments, setActiveComments] = useState<FeedPost | null>(null)
  const [comments, setComments] = useState<CommentRow[]>([])
  const [commentDraft, setCommentDraft] = useState('')
  const [replyToComment, setReplyToComment] = useState<CommentRow | null>(null)
  const [voiceComment, setVoiceComment] = useState<Blob | null>(null)
  const [voicePreviewUrl, setVoicePreviewUrl] = useState('')
  const [recordingVoice, setRecordingVoice] = useState(false)
  const [loadingComments, setLoadingComments] = useState(false)
  const [actionError, setActionError] = useState('')
  const [morePost, setMorePost] = useState<FeedPost | null>(null)
  const [reportPost, setReportPost] = useState<FeedPost | null>(null)
  const [reportReason, setReportReason] = useState('')
  const [reportSubmitting, setReportSubmitting] = useState(false)
  const [deletePost, setDeletePost] = useState<FeedPost | null>(null)
  const [deleteSubmitting, setDeleteSubmitting] = useState(false)
  const [viewerIndex, setViewerIndex] = useState<number | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const soundInput = useRef<HTMLInputElement>(null)
  const cameraPreview = useRef<HTMLVideoElement>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const commentRecorder = useRef<MediaRecorder | null>(null)
  const commentStream = useRef<MediaStream | null>(null)
  const commentChunks = useRef<Blob[]>([])
  const voiceRecordingTimer = useRef<number | null>(null)
  const recordingChunks = useRef<Blob[]>([])
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null)
  const [recording, setRecording] = useState(false)
  const [recordingPaused, setRecordingPaused] = useState(false)
  const [recordingSeconds, setRecordingSeconds] = useState(0)
  const [recordingLimit, setRecordingLimit] = useState<30 | 60 | 600>(60)

  useEffect(() => {
    if (!actionError) return
    const timeout = window.setTimeout(() => setActionError(''), 3000)
    return () => window.clearTimeout(timeout)
  }, [actionError])

  const renderFilterPicker = (disabled = false) => (
    <div className="creator-filter-presets" aria-label="Choisir un filtre">
      {filterOptions.map(value => (
        <button
          key={value || 'original'}
          type="button"
          className={`creator-filter-choice ${filterName === value ? 'active' : ''}`}
          onClick={() => setFilterName(value)}
          disabled={disabled}
          aria-pressed={filterName === value}
          aria-label={`Filtre ${value || 'Original'}`}
        >
          <span className="creator-filter-swatch" style={{ filter: effectStyles[value] ?? 'none' }}/>
          <small>{value || 'Original'}</small>
        </button>
      ))}
    </div>
  )

  const loadFeed = useCallback(async (append = false) => {
    const stopFeedLoading = (message: string) => {
      setFeedError(message)
      hasMorePostsRef.current = false
      setHasMorePosts(false)
      setLoadingFeed(false)
      loadingMorePostsRef.current = false
      setLoadingMorePosts(false)
    }

    if (append) {
      if (!hasMorePostsRef.current || loadingMorePostsRef.current) return
      loadingMorePostsRef.current = true
      setLoadingMorePosts(true)
    } else {
      setLoadingFeed(true)
      feedOffsetRef.current = 0
      hasMorePostsRef.current = true
      setHasMorePosts(true)
    }
    setFeedError('')
    const offset = append ? feedOffsetRef.current : 0
    if (offlineOnly) {
      try {
        if (!navigator.serviceWorker?.controller) {
          throw new Error('Rechargez une fois l’application connectée pour activer le service hors ligne.')
        }
        const offlinePosts = await loadSocialOfflinePosts<FeedPost>()
        setPosts(offlinePosts)
        setOfflinePostIds(new Set(offlinePosts.map(post => post.id)))
      } catch (error) {
        setFeedError(`Chargement des vidéos hors ligne impossible : ${getErrorMessage(error)}`)
        setPosts([])
      }
      setHasMorePosts(false)
      hasMorePostsRef.current = false
      setLoadingFeed(false)
      loadingMorePostsRef.current = false
      setLoadingMorePosts(false)
      return
    }
    let query = supabase
      .from('posts')
      .select(feedSelection)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + 29)

    if (showFavorites) {
      if (!session?.user.id) {
        setPosts([])
        setLoadingFeed(false)
        loadingMorePostsRef.current = false
        setLoadingMorePosts(false)
        hasMorePostsRef.current = false
        setHasMorePosts(false)
        return
      }
      const favoriteResult = await retryQueryWithFreshSession(session.user.id, () => supabase
        .from('post_favorites')
        .select('post_id')
        .eq('user_id', session.user.id), false)
        .catch(error => {
          stopFeedLoading(`Chargement des favoris impossible : ${getErrorMessage(error)}`)
          return null
        })
      if (!favoriteResult) return
      const { data: favoriteRows, error: favoritesError } = favoriteResult
      if (favoritesError) {
        console.error('[SAFARI MAX] Impossible de charger les favoris.', favoritesError)
        setFeedError('Impossible de charger vos favoris pour le moment. Réessayez dans quelques instants.')
        hasMorePostsRef.current = false
        setHasMorePosts(false)
        setLoadingFeed(false)
        loadingMorePostsRef.current = false
        setLoadingMorePosts(false)
        return
      }
      const favoriteIds = (favoriteRows ?? []).map(row => row.post_id)
      if (favoriteIds.length === 0) {
        setPosts([])
        setLoadingFeed(false)
        loadingMorePostsRef.current = false
        setLoadingMorePosts(false)
        hasMorePostsRef.current = false
        setHasMorePosts(false)
        return
      }
      query = query.in('id', favoriteIds)
    } else if (focusedPostId) {
      query = query.eq('id', focusedPostId)
    } else if (creatorId) {
      query = query.eq('user_id', creatorId)
    } else if (feedMode === 'following') {
      if (!session?.user.id) {
        setPosts([])
        setLoadingFeed(false)
        loadingMorePostsRef.current = false
        setLoadingMorePosts(false)
        hasMorePostsRef.current = false
        setHasMorePosts(false)
        return
      }
      const followsResult = await retryQueryWithFreshSession(session.user.id, () => supabase
        .from('user_follows')
        .select('followed_id')
        .eq('follower_id', session.user.id), false)
        .catch(error => {
          stopFeedLoading(`Chargement des abonnements impossible : ${getErrorMessage(error)}`)
          return null
        })
      if (!followsResult) return
      const { data: followedRows, error: followsError } = followsResult
      if (followsError) {
        console.error('[SAFARI MAX] Impossible de charger les abonnements.', followsError)
        setFeedError('Impossible de charger votre fil d’abonnements pour le moment. Réessayez.')
        hasMorePostsRef.current = false
        setHasMorePosts(false)
        setLoadingFeed(false)
        loadingMorePostsRef.current = false
        setLoadingMorePosts(false)
        return
      }
      const followedIds = [...new Set([session.user.id, ...(followedRows ?? []).map(row => row.followed_id)])]
      query = query.in('user_id', followedIds)
    }

    const feedResult = await retryQueryWithFreshSession(session?.user.id ?? null, () => query.returns<FeedPost[]>())
      .catch(error => {
        stopFeedLoading(`Chargement du fil impossible : ${getErrorMessage(error)}`)
        return null
      })
    if (!feedResult) return
    const { data, error } = feedResult

    if (error) {
      console.error('[SAFARI MAX] Impossible de charger le fil.', error)
      setFeedError(getUserFacingError(error, 'Une panne SAFARI MAX empêche le chargement du fil. Réessayez dans quelques instants.'))
      hasMorePostsRef.current = false
      setHasMorePosts(false)
      setLoadingFeed(false)
      loadingMorePostsRef.current = false
      setLoadingMorePosts(false)
      return
    }

    const page = data ?? []
    const paginatedFeed = !showFavorites && !creatorId && !focusedPostId
    const pagePosts = paginatedFeed && feedMode === 'for-you' ? shufflePage(page, feedSeed + offset) : page
    setPosts(current => append ? [...current, ...pagePosts] : pagePosts)
    feedOffsetRef.current = offset + page.length
    hasMorePostsRef.current = paginatedFeed && page.length === 30
    setHasMorePosts(paginatedFeed && page.length === 30)
    loadingMorePostsRef.current = false
    setLoadingFeed(false)
    setLoadingMorePosts(false)

    const sharedPost = focusedPostId ?? new URLSearchParams(window.location.search).get('post')
    if (sharedPost) {
      window.setTimeout(() => document.getElementById(`post-${sharedPost}`)?.scrollIntoView({ behavior: 'smooth' }), 100)
    }
  }, [creatorId, feedMode, feedSeed, focusedPostId, offlineOnly, session?.user.id, showFavorites])

  const loadPersonalRelations = useCallback(async () => {
    if (offlineOnly) return
    if (!session?.user.id) {
      setLikedPostIds(new Set())
      setRepostedIds(new Set())
      setFollowedIds(new Set())
      setFavoritePostIds(new Set())
      return
    }
    const userId = session.user.id
    const relationResults = await Promise.all([
      retryQueryWithFreshSession(userId, () => supabase.from('post_likes').select('post_id').eq('user_id', userId), false),
      retryQueryWithFreshSession(userId, () => supabase.from('post_reposts').select('post_id').eq('user_id', userId), false),
      retryQueryWithFreshSession(userId, () => supabase.from('user_follows').select('followed_id').eq('follower_id', userId), false),
      retryQueryWithFreshSession(userId, () => supabase.from('post_favorites').select('post_id').eq('user_id', userId), false),
    ]).catch(error => {
      setActionError(`Chargement des interactions impossible : ${getErrorMessage(error)}`)
      return null
    })
    if (!relationResults) return
    const [likesResult, repostsResult, followsResult, favoritesResult] = relationResults
    const relationError = likesResult.error ?? repostsResult.error ?? followsResult.error ?? favoritesResult.error
    if (relationError) {
      console.error('[SAFARI MAX] Impossible de charger les interactions du compte.', relationError)
      setActionError(`Chargement des interactions impossible : ${getErrorMessage(relationError)}`)
      return
    }
    setLikedPostIds(new Set(likesResult.data?.map(row => row.post_id) ?? []))
    setRepostedIds(new Set(repostsResult.data?.map(row => row.post_id) ?? []))
    setFollowedIds(new Set(followsResult.data?.map(row => row.followed_id) ?? []))
    setFavoritePostIds(new Set(favoritesResult.data?.map(row => row.post_id) ?? []))
  }, [offlineOnly, session?.user.id])

  useEffect(() => {
    void loadFeed()
    void loadPersonalRelations()
  }, [loadFeed, loadPersonalRelations])

  useEffect(() => {
    if (offlineOnly) return
    const channel = supabase
      .channel('safari-social-feed')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'posts' }, () => { void loadFeed() })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'post_likes' }, () => { void loadFeed() })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'post_comments' }, () => { void loadFeed() })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'post_reposts' }, () => { void loadFeed() })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'post_view_counts' }, payload => {
        const row = payload.new
        if (typeof row !== 'object' || row === null || !('post_id' in row) || !('view_count' in row)) return
        if (typeof row.post_id !== 'string' || typeof row.view_count !== 'number') return
        setPosts(current => current.map(post => post.id === row.post_id
          ? { ...post, views: { view_count: row.view_count } }
          : post))
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'user_follows' }, () => { void loadFeed() })
      .subscribe()
    return () => { void supabase.removeChannel(channel) }
  }, [loadFeed, offlineOnly])

  useEffect(() => {
    try {
      setOfflinePostIds(getSocialOfflinePostIds())
    } catch (error) {
      setActionError(`Lecture de la liste hors ligne impossible : ${getErrorMessage(error)}`)
    }
  }, [])

  useEffect(() => {
    if (!openComposer) return
    onComposerClose()
    if (!session) {
      onRequestAuth()
      return
    }
    setComposerOpen(true)
    setCreatorStep('choose')
  }, [openComposer, session, onComposerClose, onRequestAuth])

  useEffect(() => {
    const root = feedScrollRef.current
    const end = feedEndRef.current
    if (!root || !end || !hasMorePosts || showFavorites || creatorId || focusedPostId || offlineOnly) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void loadFeed(true)
    }, { root, rootMargin: '400px' })
    observer.observe(end)
    return () => observer.disconnect()
  }, [creatorId, feedMode, focusedPostId, hasMorePosts, loadFeed, loadingMorePosts, offlineOnly, posts.length, showFavorites])

  useEffect(() => {
    if (feedScrollRef.current) feedScrollRef.current.scrollTop = 0
  }, [feedMode, showFavorites, creatorId, focusedPostId])

  useEffect(() => {
    if (!selectedFile) {
      setMediaPreviewUrl('')
      return
    }
    const url = URL.createObjectURL(selectedFile)
    setMediaPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [selectedFile])

  useEffect(() => {
    if (!soundFile) {
      setSoundPreviewUrl('')
      return
    }
    const url = URL.createObjectURL(soundFile)
    setSoundPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [soundFile])

  useEffect(() => {
    if (!voiceComment) {
      setVoicePreviewUrl('')
      return
    }
    const url = URL.createObjectURL(voiceComment)
    setVoicePreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [voiceComment])

  useEffect(() => {
    const preview = cameraPreview.current
    if (!cameraStream || !preview) return
    preview.srcObject = cameraStream
    let active = true
    const startPreview = () => {
      if (!active || !cameraStream.active || preview.srcObject !== cameraStream) return
      void preview.play().catch(error => {
        if (!active || (error instanceof DOMException && error.name === 'AbortError')) return
        setActionError(`La prévisualisation caméra n’a pas pu démarrer : ${getErrorMessage(error)}`)
      })
    }
    if (preview.readyState >= HTMLMediaElement.HAVE_METADATA) startPreview()
    else preview.addEventListener('loadedmetadata', startPreview, { once: true })
    return () => {
      active = false
      preview.removeEventListener('loadedmetadata', startPreview)
    }
  }, [cameraStream])

  useEffect(() => {
    if (!recording || recordingPaused) return
    const timer = window.setInterval(() => {
      setRecordingSeconds(elapsed => {
        const next = Math.min(elapsed + 1, recordingLimit)
        if (next >= recordingLimit) {
          window.setTimeout(() => {
            if (recorder.current?.state === 'recording') recorder.current.stop()
          }, 0)
        }
        return next
      })
    }, 1000)
    return () => window.clearInterval(timer)
  }, [recording, recordingPaused, recordingLimit])

  useEffect(() => () => {
    cameraStream?.getTracks().forEach(track => track.stop())
    if (recorder.current?.state === 'recording' || recorder.current?.state === 'paused') recorder.current.stop()
  }, [cameraStream])

  const requireUser = () => {
    if (session) return true
    onRequestAuth()
    return false
  }

  const recordPostView = useCallback(async (post: FeedPost) => {
    const postId = post.id
    if (offlineOnly || !session?.user.id || post.user_id === session.user.id) return
    if (viewedPostIds.current.has(postId)) return
    viewedPostIds.current.add(postId)
    const { error } = await supabase.rpc('record_post_view', { p_post_id: postId })
    if (error) {
      viewedPostIds.current.delete(postId)
      console.error('[SAFARI MAX] Impossible d’enregistrer la vue.', error)
      setActionError(`Enregistrement de la vue impossible : ${getErrorMessage(error)}`)
      return
    }
    setPosts(current => current.map(post => post.id === postId
      ? { ...post, views: { view_count: (post.views?.view_count ?? 0) + 1 } }
      : post))
  }, [offlineOnly, session?.user.id])

  const showLikers = async (post: FeedPost) => {
    const { data, error } = await supabase
      .from('post_likes')
      .select('profile:profiles!post_likes_user_id_fkey(id, username, display_name, avatar_path)')
      .eq('post_id', post.id)
      .limit(100)
      .returns<Array<{ profile: ProfileSummary | null }>>()
    if (error) {
      console.error('[SAFARI MAX] Impossible de charger les mentions J’aime.', error)
      setActionError(`Chargement des mentions J’aime impossible : ${getErrorMessage(error)}`)
      return
    }
    setLikersForPost({ post, users: (data ?? []).flatMap(row => row.profile ? [row.profile] : []) })
  }

  const downloadPost = async (post: FeedPost) => {
    setDownloadingPostId(post.id)
    setDownloadProgress({ postId: post.id, percent: 0 })
    setActionError('')
    let fileSaved = false
    try {
      const sourceUrl = mediaUrl(post.media_path)
      const blob = await downloadMedia(sourceUrl, percent => setDownloadProgress({ postId: post.id, percent }))
      const extension = post.media_path.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '')
        || (post.media_kind === 'video' ? 'mp4' : 'jpg')
      saveBlobToDevice(blob, `safari-max-${post.id}.${extension}`)
      fileSaved = true
      setDownloadProgress({ postId: post.id, percent: 100 })
      await new Promise<void>(resolve => window.setTimeout(resolve, 300))
      if (!navigator.serviceWorker?.controller) {
        throw new Error('Rechargez l’application une fois en ligne pour activer sa bibliothèque hors ligne.')
      }
      await saveSocialPostOfflineFromBlob(
        post,
        sourceUrl,
        blob,
        post.sound_path ? mediaUrl(post.sound_path) : null,
      )
      setOfflinePostIds(current => new Set(current).add(post.id))
      setActionError('Téléchargement terminé. Le fichier est enregistré sur votre appareil et disponible hors ligne dans SAFARI MAX.')
    } catch (error) {
      setActionError(fileSaved
        ? `Fichier téléchargé sur votre appareil. La copie hors ligne SAFARI MAX a échoué : ${getErrorMessage(error)}`
        : `Téléchargement impossible : ${getErrorMessage(error)}`)
    } finally {
      setDownloadingPostId(null)
      window.setTimeout(() => setDownloadProgress(null), 800)
    }
  }

  const removeOfflinePost = async (post: FeedPost) => {
    setActionError('')
    try {
      await removeSocialOfflinePost(post.id)
      setPosts(current => current.filter(item => item.id !== post.id))
      setOfflinePostIds(current => {
        const next = new Set(current)
        next.delete(post.id)
        return next
      })
    } catch (error) {
      setActionError(`Suppression du téléchargement impossible : ${getErrorMessage(error)}`)
    }
  }

  const toggleLike = async (post: FeedPost) => {
    if (!requireUser()) return
    setActionError('')
    const wasLiked = likedPostIds.has(post.id)
    const result = wasLiked
      ? await supabase.from('post_likes').delete().eq('post_id', post.id).eq('user_id', session!.user.id)
      : await supabase.from('post_likes').insert({ post_id: post.id, user_id: session!.user.id })
    if (result.error) {
      console.error('[SAFARI MAX] Impossible de mettre à jour le J’aime.', result.error)
      setActionError(`Mise à jour du J’aime impossible : ${getErrorMessage(result.error)}`)
      return
    }
    setLikedPostIds(current => {
      const next = new Set(current)
      if (wasLiked) next.delete(post.id)
      else next.add(post.id)
      return next
    })
    void loadFeed()
  }

  const toggleFollow = async (post: FeedPost) => {
    if (!requireUser()) return
    if (post.user_id === session!.user.id) return
    const wasFollowing = followedIds.has(post.user_id)
    const result = wasFollowing
      ? await supabase.from('user_follows').delete().eq('followed_id', post.user_id).eq('follower_id', session!.user.id)
      : await supabase.from('user_follows').insert({ followed_id: post.user_id, follower_id: session!.user.id })
    if (result.error) {
      console.error('[SAFARI MAX] Impossible de mettre à jour l’abonnement.', result.error)
      setActionError(`Mise à jour de l’abonnement impossible : ${getErrorMessage(result.error)}`)
      return
    }
    setFollowedIds(current => {
      const next = new Set(current)
      if (wasFollowing) next.delete(post.user_id)
      else next.add(post.user_id)
      return next
    })
  }

  const toggleRepost = async (post: FeedPost) => {
    if (!requireUser()) return
    const wasReposted = repostedIds.has(post.id)
    const result = wasReposted
      ? await supabase.from('post_reposts').delete().eq('post_id', post.id).eq('user_id', session!.user.id)
      : await supabase.from('post_reposts').insert({ post_id: post.id, user_id: session!.user.id })
    if (result.error) {
      console.error('[SAFARI MAX] Impossible de republier la publication.', result.error)
      setActionError(`Republication impossible : ${getErrorMessage(result.error)}`)
      return
    }
    setRepostedIds(current => {
      const next = new Set(current)
      if (wasReposted) next.delete(post.id)
      else next.add(post.id)
      return next
    })
  }

  const toggleFavorite = async (post: FeedPost) => {
    if (!requireUser()) return
    const wasSaved = favoritePostIds.has(post.id)
    const result = wasSaved
      ? await supabase.from('post_favorites').delete().eq('post_id', post.id).eq('user_id', session!.user.id)
      : await supabase.from('post_favorites').insert({ post_id: post.id, user_id: session!.user.id })
    if (result.error) {
      console.error('[SAFARI MAX] Impossible de mettre à jour les favoris.', result.error)
      setActionError(`Mise à jour des favoris impossible : ${getErrorMessage(result.error)}`)
      return
    }
    setFavoritePostIds(current => {
      const next = new Set(current)
      if (wasSaved) next.delete(post.id)
      else next.add(post.id)
      return next
    })
  }

  const sharePost = async (post: FeedPost) => {
    const url = new URL(window.location.href)
    url.searchParams.set('post', post.id)
    try {
      if (navigator.share) await navigator.share({ title: 'SAFARI MAX', text: post.caption, url: url.toString() })
      else await navigator.clipboard.writeText(url.toString())
      if (session) {
        const { error } = await supabase.from('post_shares').insert({ post_id: post.id, user_id: session.user.id })
        if (error) throw error
      }
      setActionError('Lien partagé ou copié.')
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      setActionError(`Partage impossible : ${getErrorMessage(error)}`)
    }
  }

  const openComments = async (post: FeedPost) => {
    setActiveComments(post)
    setReplyToComment(null)
    setLoadingComments(true)
    setActionError('')
    const { data, error } = await supabase
      .from('post_comments')
      .select('id, user_id, body, parent_id, voice_path, created_at, profile:profiles!post_comments_user_id_fkey(id, username, display_name, avatar_path)')
      .eq('post_id', post.id)
      .eq('status', 'published')
      .order('created_at', { ascending: true })
      .limit(100)
      .returns<CommentRow[]>()
    if (error) {
      console.error('[SAFARI MAX] Impossible de charger les commentaires.', error)
      setActionError(`Chargement des commentaires impossible : ${getErrorMessage(error)}`)
    }
    else setComments(data ?? [])
    setLoadingComments(false)
  }

  const submitComment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!activeComments || !requireUser()) return
    const body = commentDraft.trim()
    if (!body && !voiceComment) return
    let voicePath: string | null = null
    if (voiceComment) {
      const extension = voiceComment.type.includes('mp4') ? 'm4a' : 'webm'
      voicePath = `${session!.user.id}/comment-audio/${crypto.randomUUID()}.${extension}`
      try {
        await retryWithFreshSession(session!.user.id, async () =>
          supabase.storage.from('social-media').upload(voicePath!, voiceComment, {
            contentType: voiceComment.type || 'audio/webm',
            upsert: false,
          }))
      } catch (error) {
        const { error: cleanupError } = await supabase.storage.from('social-media').remove([voicePath])
        if (cleanupError) console.error('[SAFARI MAX] Nettoyage du commentaire vocal impossible.', cleanupError)
        setActionError(`Téléversement du commentaire vocal impossible : ${getErrorMessage(error)}${cleanupError ? ` Nettoyage impossible : ${getErrorMessage(cleanupError)}` : ''}`)
        return
      }
    }
    try {
      await retryWithFreshSession(session!.user.id, async () => supabase.from('post_comments').insert({
        post_id: activeComments.id,
        user_id: session!.user.id,
        parent_id: replyToComment?.id ?? null,
        body: body || null,
        voice_path: voicePath,
      }))
    } catch (error) {
      let cleanupMessage = ''
      if (voicePath) {
        const { error: cleanupError } = await supabase.storage.from('social-media').remove([voicePath])
        if (cleanupError) {
          console.error('[SAFARI MAX] Nettoyage du commentaire vocal impossible.', cleanupError)
          cleanupMessage = ` Le fichier vocal n’a pas pu être supprimé : ${getErrorMessage(cleanupError)}`
        }
      }
      setActionError(`Envoi du commentaire impossible : ${getErrorMessage(error)}${cleanupMessage}`)
      return
    }
    setCommentDraft('')
    setVoiceComment(null)
    setReplyToComment(null)
    await openComments(activeComments)
    void loadFeed()
  }

  const startVoiceComment = async () => {
    if (!requireUser()) return
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setActionError('L’enregistrement vocal n’est pas pris en charge par ce navigateur.')
      return
    }
    setActionError('')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      commentStream.current = stream
      const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']
        .find(type => MediaRecorder.isTypeSupported(type))
      const audioRecorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
      commentChunks.current = []
      audioRecorder.ondataavailable = event => {
        if (event.data.size > 0) commentChunks.current.push(event.data)
      }
      audioRecorder.onerror = () => setActionError('L’enregistrement vocal a échoué. Vérifiez l’autorisation du micro.')
      audioRecorder.onstop = () => {
        const blob = new Blob(commentChunks.current, { type: audioRecorder.mimeType || 'audio/webm' })
        if (blob.size > 0) setVoiceComment(blob)
        if (voiceRecordingTimer.current !== null) window.clearTimeout(voiceRecordingTimer.current)
        voiceRecordingTimer.current = null
        commentStream.current?.getTracks().forEach(track => track.stop())
        commentStream.current = null
        setRecordingVoice(false)
      }
      commentRecorder.current = audioRecorder
      audioRecorder.start()
      voiceRecordingTimer.current = window.setTimeout(() => {
        if (commentRecorder.current?.state === 'recording') commentRecorder.current.stop()
      }, 60_000)
      setRecordingVoice(true)
    } catch (error) {
      commentStream.current?.getTracks().forEach(track => track.stop())
      commentStream.current = null
      setActionError(`Accès au micro impossible : ${getErrorMessage(error)}`)
    }
  }

  const stopVoiceComment = () => {
    if (commentRecorder.current?.state === 'recording') commentRecorder.current.stop()
  }

  const closeComments = () => {
    if (commentRecorder.current?.state === 'recording') commentRecorder.current.stop()
    commentStream.current?.getTracks().forEach(track => track.stop())
    commentStream.current = null
    if (voiceRecordingTimer.current !== null) window.clearTimeout(voiceRecordingTimer.current)
    voiceRecordingTimer.current = null
    setActiveComments(null)
    setReplyToComment(null)
    setVoiceComment(null)
  }

  const submitReport = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!reportPost || !requireUser()) return
    const reason = reportReason.trim()
    if (!reason) return
    setReportSubmitting(true)
    try {
      const { error } = await supabase.from('moderation_reports').insert({
        reporter_id: session!.user.id,
        post_id: reportPost.id,
        reason,
      })
      if (error) {
        console.error('[SAFARI MAX] Impossible de transmettre le signalement.', error)
        setActionError(`Signalement impossible : ${getErrorMessage(error)}`)
      } else {
        setActionError('Signalement transmis à la modération.')
        setReportPost(null)
        setReportReason('')
      }
    } catch (error) {
      setActionError(`Signalement impossible : ${getErrorMessage(error)}`)
    } finally {
      setReportSubmitting(false)
    }
  }

  const openReportForm = (post: FeedPost) => {
    setMorePost(null)
    if (!requireUser()) return
    setReportPost(post)
    setReportReason('')
  }

  const deleteOwnPost = async () => {
    if (!deletePost || !requireUser()) return
    const post = deletePost
    const userId = session!.user.id
    if (post.user_id !== userId) {
      setActionError('Vous ne pouvez supprimer que vos propres publications.')
      setDeletePost(null)
      return
    }

    setDeleteSubmitting(true)
    try {
      const { data, error } = await supabase
        .from('posts')
        .delete()
        .eq('id', post.id)
        .eq('user_id', userId)
        .select('id')
        .maybeSingle()
      if (error) throw error
      if (!data) throw new Error('La publication n’a pas été supprimée. Vérifiez vos droits ou actualisez la page.')

      setPosts(current => current.filter(item => item.id !== post.id))
      setOfflinePostIds(current => {
        const next = new Set(current)
        next.delete(post.id)
        return next
      })
      if (activeComments?.id === post.id) closeComments()
      if (viewerIndex !== null) setViewerIndex(null)
      setDeletePost(null)

      const mediaPaths = [post.media_path, post.sound_path]
        .filter((path): path is string => path !== null && path.startsWith(`${userId}/`))
      const cleanupErrors: string[] = []
      try {
        await removeSocialOfflinePost(post.id)
      } catch (error) {
        cleanupErrors.push(`La copie hors ligne n’a pas pu être supprimée : ${getErrorMessage(error)}`)
      }
      if (mediaPaths.length) {
        try {
          const { error: storageError } = await supabase.storage.from('social-media').remove(mediaPaths)
          if (storageError) {
            console.error('[SAFARI MAX] Nettoyage du média impossible.', storageError)
            cleanupErrors.push(`Le média n’a pas pu être supprimé : ${getErrorMessage(storageError)}`)
          }
        } catch (error) {
          cleanupErrors.push(`Le média stocké n’a pas pu être supprimé : ${getErrorMessage(error)}`)
        }
      }
      setActionError(cleanupErrors.length
        ? `Publication supprimée, mais ${cleanupErrors.join(' ')}`
        : 'Publication supprimée.')
    } catch (error) {
      setActionError(`Suppression de la publication impossible : ${getErrorMessage(error)}`)
    } finally {
      setDeleteSubmitting(false)
    }
  }

  const copyPostLink = async (post: FeedPost) => {
    const url = new URL(window.location.href)
    url.searchParams.set('post', post.id)
    setMorePost(null)
    try {
      await navigator.clipboard.writeText(url.toString())
      setActionError('Lien de la publication copié.')
    } catch (error) {
      setActionError(`Copie du lien impossible : ${getErrorMessage(error)}`)
    }
  }

  const getVideoDuration = (file: File) => new Promise<number>((resolve, reject) => {
    const video = document.createElement('video')
    const objectUrl = URL.createObjectURL(file)
    video.preload = 'metadata'
    video.onloadedmetadata = () => {
      const duration = video.duration
      URL.revokeObjectURL(objectUrl)
      resolve(Number.isFinite(duration) ? duration : 0)
    }
    video.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      reject(new Error('Impossible de lire la durée de cette vidéo.'))
    }
    video.src = objectUrl
  })

  const startCamera = async () => {
    setActionError('')
    if (!navigator.mediaDevices?.getUserMedia) {
      setActionError('La caméra nécessite un navigateur compatible et une connexion HTTPS.')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'user' } },
        audio: true,
      })
      setCameraStream(stream)
    } catch (error) {
      setActionError(`Accès caméra/micro impossible : ${getErrorMessage(error)}`)
    }
  }

  const stopCamera = () => {
    if (recorder.current?.state === 'recording' || recorder.current?.state === 'paused') recorder.current.stop()
    cameraStream?.getTracks().forEach(track => track.stop())
    setCameraStream(null)
    setRecording(false)
    setRecordingPaused(false)
    setCreatorStep('edit')
  }

  const closeCreator = () => {
    stopCamera()
    setComposerOpen(false)
    setCreatorStep('choose')
    setSelectedFile(null)
    setSoundFile(null)
    setCaption('')
    setSoundTitle('')
    setSoundArtist('')
    setFilterName('')
    setActionError('')
  }

  const selectMedia = (file: File | null) => {
    setSelectedFile(file)
    if (file) setCreatorStep('edit')
  }

  const selectSound = (file: File | null) => {
    setSoundFile(file)
    if (file && !soundTitle.trim()) setSoundTitle(file.name.replace(/\.[^.]+$/, ''))
  }

  const toggleRecordingPause = () => {
    const activeRecorder = recorder.current
    if (activeRecorder?.state === 'recording') {
      activeRecorder.pause()
      setRecordingPaused(true)
    } else if (activeRecorder?.state === 'paused') {
      activeRecorder.resume()
      setRecordingPaused(false)
    }
  }

  const startRecording = () => {
    if (!cameraStream) return
    if (typeof MediaRecorder === 'undefined') {
      setActionError('L’enregistrement vidéo n’est pas pris en charge par ce navigateur.')
      return
    }
    const mimeType = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
      .find(type => MediaRecorder.isTypeSupported(type))
    if (!mimeType) {
      setActionError('Aucun format vidéo compatible n’est disponible sur ce navigateur.')
      return
    }

    recordingChunks.current = []
    setRecordingSeconds(0)
    try {
      const activeRecorder = new MediaRecorder(cameraStream, { mimeType })
      recorder.current = activeRecorder
      activeRecorder.ondataavailable = event => {
        if (event.data.size > 0) recordingChunks.current.push(event.data)
      }
      activeRecorder.onerror = () => setActionError('Une erreur a interrompu l’enregistrement vidéo.')
      activeRecorder.onstop = () => {
        const contentType = activeRecorder.mimeType.split(';')[0] || 'video/webm'
        const extension = contentType === 'video/mp4' ? 'mp4' : contentType === 'video/quicktime' ? 'mov' : 'webm'
        const recordingFile = new File(
          recordingChunks.current,
          `safari-${Date.now()}.${extension}`,
          { type: contentType },
        )
        if (recordingFile.size > 0) setSelectedFile(recordingFile)
        else setActionError('La vidéo enregistrée est vide. Réessayez.')
        setRecording(false)
        setRecordingPaused(false)
        setCreatorStep('edit')
        cameraStream?.getTracks().forEach(track => track.stop())
        setCameraStream(null)
      }
      activeRecorder.start(1000)
      setRecording(true)
      setRecordingPaused(false)
    } catch (error) {
      setActionError(`Démarrage de l’enregistrement impossible : ${getErrorMessage(error)}`)
    }
  }

  const publishPost = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!requireUser() || !selectedFile) return
    setUploading(true)
    setActionError('')
    let uploadedPath: string | null = null
    let uploadedSoundPath: string | null = null

    try {
      const supportedTypes = new Set([
        'video/mp4', 'video/webm', 'video/quicktime',
        'image/jpeg', 'image/png', 'image/webp',
      ])
      if (!supportedTypes.has(selectedFile.type)) {
        throw new Error('Formats acceptés : MP4, WebM, MOV, JPEG, PNG ou WebP.')
      }
      if (selectedFile.size > 500 * 1024 * 1024) {
        throw new Error('Le fichier dépasse la limite de 500 Mo.')
      }

      const duration = selectedFile.type.startsWith('video/')
        ? await getVideoDuration(selectedFile)
        : null
      if (duration !== null && duration > 600) {
        throw new Error('Une vidéo ne peut pas dépasser 10 minutes.')
      }
      const extension = selectedFile.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'media'
      const userId = session!.user.id
      const mediaPath = `${userId}/${crypto.randomUUID()}.${extension}`

      await retryWithFreshSession(userId, () => supabase.storage
        .from('social-media')
        .upload(mediaPath, selectedFile, { contentType: selectedFile.type, upsert: false }))
      uploadedPath = mediaPath

      if (soundFile) {
        const supportedAudioTypes = new Set(['audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/x-wav', 'audio/webm', 'audio/ogg', 'audio/aac'])
        if (!supportedAudioTypes.has(soundFile.type)) {
          throw new Error('Formats de son acceptés : MP3, M4A, WAV, WebM ou OGG.')
        }
        if (soundFile.size > 50 * 1024 * 1024) {
          throw new Error('Le son ne peut pas dépasser 50 Mo.')
        }
        const soundExtension = soundFile.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'audio'
        const soundPath = `${userId}/sounds/${crypto.randomUUID()}.${soundExtension}`
        const audioContentType = soundFile.type === 'audio/x-wav' ? 'audio/wav' : soundFile.type
        await retryWithFreshSession(userId, () => supabase.storage
          .from('social-media')
          .upload(soundPath, soundFile, { contentType: audioContentType, upsert: false }))
        uploadedSoundPath = soundPath
      }

      await retryWithFreshSession(userId, async () => await supabase.from('posts').insert({
        user_id: userId,
        caption: caption.trim(),
        media_path: mediaPath,
        media_kind: selectedFile.type.startsWith('video/') ? 'video' : 'image',
        duration_seconds: duration,
        sound_title: soundTitle.trim() || soundFile?.name.replace(/\.[^.]+$/, '') || null,
        sound_artist: soundArtist.trim() || null,
        sound_path: uploadedSoundPath,
        filter_name: filterName || null,
      }))

      setComposerOpen(false)
      setCreatorStep('choose')
      setSelectedFile(null)
      setSoundFile(null)
      setCaption('')
      setSoundTitle('')
      setSoundArtist('')
      setFilterName('')
      await loadFeed()
    } catch (error) {
      let message = getErrorMessage(error)
      const uploadedPaths = [uploadedPath, uploadedSoundPath].filter((path): path is string => path !== null)
      if (uploadedPaths.length) {
        const { error: cleanupError } = await supabase.storage.from('social-media').remove(uploadedPaths)
        if (cleanupError) {
          console.error('[SAFARI MAX] Nettoyage du média téléversé impossible.', cleanupError)
          message += ` Le média téléversé n’a pas pu être nettoyé : ${getErrorMessage(cleanupError)}`
        }
      }
      setActionError(`Publication impossible : ${message}`)
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="social-experience">
      <header className="social-heading">
        <div>
          <span className="eyebrow">{offlineOnly ? 'SANS CONNEXION' : showFavorites ? 'VOTRE COLLECTION' : creatorId ? 'PROFIL PUBLIC' : 'SAFARI SOCIAL'}</span>
          <h1>{offlineOnly ? <>Vidéos <em>hors ligne</em></> : showFavorites ? <>Mes <em>favoris</em></> : creatorId ? <>Publications du <em>créateur</em></> : <>Pour <em>vous</em></>}</h1>
        </div>
        <div className="social-heading-actions">
          {!offlineOnly && !showFavorites && !creatorId && session
            ? <button className="btn-outline" onClick={() => setComposerOpen(true)}><ImagePlus size={17}/> Publier</button>
            : !session && <button className="btn-gold" onClick={onRequestAuth}><LogIn size={17}/> Connexion</button>}
          {isAdmin && <span className="admin-status"><ShieldAlert size={16}/> Admin</span>}
        </div>
      </header>

      {!offlineOnly && !showFavorites && !creatorId && <nav className="social-tabs" aria-label="Fil social">
        <button className={feedMode === 'for-you' ? 'active' : ''} onClick={() => setFeedMode('for-you')}>Pour vous</button>
        <button className={feedMode === 'following' ? 'active' : ''} onClick={() => {
          if (!session) onRequestAuth()
          else setFeedMode('following')
        }}>Abonnements</button>
        <button onClick={onRequestLive}>LIVE</button>
      </nav>}

      {actionError && <div
        className={`social-action-toast ${/transmis|terminé|copié|supprimée/i.test(actionError) ? 'is-success' : 'is-error'}`}
        role={/transmis|terminé|copié|supprimée/i.test(actionError) ? 'status' : 'alert'}
      >{actionError}</div>}
      {feedError && <p className="social-alert" role="alert">{feedError}</p>}
      {loadingFeed ? <div className="empty-state"><p>Chargement du fil…</p></div>
        : feedError ? <div className="empty-state"><p>{/jwt expired|session.*expir|reconnectez/i.test(feedError)
          ? 'Votre session a expiré. Le fil a tenté de la renouveler ; réessayez, puis reconnectez-vous si le problème persiste.'
          : 'Une panne SAFARI MAX empêche le chargement du contenu. Vérifiez votre connexion et réessayez.'}</p>
            {/jwt expired|session.*expir|reconnectez/i.test(feedError) && !session
              ? <button className="btn-gold" onClick={onRequestAuth}>Se reconnecter</button>
              : <button className="btn-outline" onClick={() => { setLoadingFeed(true); void loadFeed() }}>Réessayer</button>}
          </div>
          : posts.length === 0 ? <div className="empty-state"><Sparkles size={36}/><h2>{offlineOnly ? 'Aucune vidéo enregistrée' : showFavorites ? session ? 'Aucun favori enregistré' : 'Connectez-vous pour voir vos favoris' : creatorId ? 'Aucune publication' : 'Le fil est prêt'}</h2><p>{offlineOnly ? 'Enregistrez des publications lorsque vous êtes connecté à Internet pour les regarder plus tard.' : showFavorites ? session ? 'Enregistrez une publication avec le bouton Favori pour la retrouver ici.' : 'Vos publications enregistrées seront disponibles après connexion.' : creatorId ? 'Ce créateur n’a pas encore publié de contenu.' : 'Aucune publication réelle n’est encore disponible. Revenez plus tard ou publiez le premier contenu.'}</p>{!offlineOnly && (showFavorites ? !session && <button className="btn-gold" onClick={onRequestAuth}>Se connecter</button> : <button className="btn-gold" onClick={session ? () => setComposerOpen(true) : onRequestAuth}>{session ? 'Créer une publication' : 'Se connecter'}</button>)}</div>
            : <div className="social-feed social-video-feed" ref={feedScrollRef}>
              {posts.map((post, index) => {
                const profile = post.profile
                const avatarUrl = profile?.avatar_path ? mediaUrl(profile.avatar_path, 'avatars') : null
                return (
                  <article className="social-post social-video-post" id={`post-${post.id}`} key={post.id}>
                    <FeedMedia
                      post={post}
                      onOpenViewer={() => setViewerIndex(index)}
                      onView={recordPostView}
                      muted={videoMuted}
                      onToggleMuted={() => setVideoMuted(value => !value)}
                    />
                    <div className="social-video-overlay">
                      <button className="post-user social-video-author social-author-link" type="button" onClick={() => onOpenProfile(post.user_id)} disabled={offlineOnly}>
                        {avatarUrl ? <img className="avatar-image" src={avatarUrl} alt=""/> : <div className="avatar">{profile?.display_name?.slice(0, 2).toUpperCase() ?? 'SM'}</div>}
                        <div>
                          <b>{profile?.display_name ?? 'Utilisateur SAFARI MAX'}</b>
                          <small>{profile?.username ? `@${profile.username}` : 'Créateur'}</small>
                        </div>
                      </button>
                      {session && post.user_id !== session.user.id && <button className={`follow-button ${followedIds.has(post.user_id) ? 'following' : ''}`} onClick={() => { void toggleFollow(post) }}>
                          {followedIds.has(post.user_id) ? 'Abonné' : <><UserPlus size={14}/> Suivre</>}
                      </button>}
                      {post.caption && <p className="social-video-caption">{post.caption}</p>}
                      {post.sound_title && <p className="social-sound"><Music2 size={15}/>{post.sound_title}{post.sound_artist ? ` · ${post.sound_artist}` : ''}</p>}
                      <div className="post-feed-metrics">
                        <button type="button" onClick={() => { void showLikers(post) }} aria-label="Voir les personnes qui aiment cette publication" disabled={offlineOnly}><Heart size={13}/> {post.likes?.[0]?.count ?? 0} J’aime</button>
                        <span><Eye size={13}/> {post.views?.view_count ?? 0} vues</span>
                        <span><Repeat2 size={13}/> {post.reposts?.[0]?.count ?? 0} republications</span>
                      </div>
                    </div>
                    <div className="social-video-actions" aria-label="Actions sur la publication">
                      {offlineOnly ? <button onClick={() => { void removeOfflinePost(post) }} aria-label="Supprimer le téléchargement"><Trash2/><small>Supprimer</small></button> : <>
                      <button className={likedPostIds.has(post.id) ? 'is-liked' : ''} onClick={() => { void toggleLike(post) }} aria-label="J’aime">
                        <Heart fill={likedPostIds.has(post.id) ? 'currentColor' : 'none'} /><small>J’aime</small>
                      </button>
                      <button onClick={() => { void openComments(post) }} aria-label="Commentaires">
                        <MessageCircle/><small>{post.comments?.[0]?.count ?? 0}</small>
                      </button>
                      <button className={repostedIds.has(post.id) ? 'is-reposted' : ''} onClick={() => { void toggleRepost(post) }} aria-label="Republication">
                        <Repeat2/><small>{post.reposts?.[0]?.count ?? 0}</small>
                      </button>
                      <button className={favoritePostIds.has(post.id) ? 'is-favorite' : ''} onClick={() => { void toggleFavorite(post) }} aria-label={favoritePostIds.has(post.id) ? 'Retirer des favoris' : 'Ajouter aux favoris'}>
                        <Bookmark fill={favoritePostIds.has(post.id) ? 'currentColor' : 'none'}/><small>{favoritePostIds.has(post.id) ? 'Enregistré' : 'Favori'}</small>
                      </button>
                      <button onClick={() => { void sharePost(post) }} aria-label="Partager"><Send/><small>Partager</small></button>
                      <button onClick={() => setMorePost(post)} aria-label="Plus d’options"><MoreHorizontal/><small>Plus</small></button>
                      <button
                        className={`${offlinePostIds.has(post.id) ? 'is-favorite' : ''} ${downloadingPostId === post.id ? 'is-downloading' : ''}`}
                        onClick={() => { void downloadPost(post) }}
                        disabled={downloadingPostId === post.id}
                        aria-label={downloadingPostId === post.id ? 'Téléchargement en cours' : 'Télécharger le fichier sur cet appareil'}
                      >
                        {downloadingPostId === post.id
                          ? <progress
                              className="social-download-progress"
                              max={100}
                              value={downloadProgress?.postId === post.id ? downloadProgress.percent ?? undefined : undefined}
                              aria-label="Progression du téléchargement"
                            />
                          : <Download/>}
                        <small>{downloadingPostId === post.id
                          ? downloadProgress?.postId === post.id && downloadProgress.percent !== null
                            ? `${downloadProgress.percent}%`
                            : 'Téléchargement…'
                          : offlinePostIds.has(post.id) ? 'Hors ligne · Télécharger' : 'Télécharger'}</small>
                      </button>
                      </>}
                    </div>
                  </article>
                )
              })}
              {hasMorePosts && !showFavorites && !creatorId && !focusedPostId && <div ref={feedEndRef} className="feed-pagination-status">{loadingMorePosts ? 'Chargement des prochaines publications…' : 'Chargement automatique des prochaines vidéos'}</div>}
            </div>}

      {viewerIndex !== null && <MediaViewer
        items={posts.map(post => ({
          id: post.id,
          src: post.is_offline ? offlineProxyUrl(mediaUrl(post.media_path)) : mediaUrl(post.media_path),
          mediaKind: post.media_kind,
          caption: post.caption,
          author: post.profile?.display_name ?? 'Utilisateur SAFARI MAX',
          filterName: post.filter_name,
          soundSrc: post.sound_path ? (post.is_offline ? offlineProxyUrl(mediaUrl(post.sound_path)) : mediaUrl(post.sound_path)) : null,
          soundTitle: post.sound_title,
        }))}
        initialIndex={viewerIndex}
        onClose={() => setViewerIndex(null)}
      />}

      {morePost && <div className="modal-backdrop" onMouseDown={event => {
        if (event.target === event.currentTarget) setMorePost(null)
      }}>
        <section className="upload-modal post-more-modal" role="dialog" aria-modal="true" aria-labelledby="post-more-title">
          <div className="modal-head">
            <div><span className="eyebrow">PUBLICATION</span><h2 id="post-more-title">Plus d’options</h2></div>
            <button className="icon-btn" onClick={() => setMorePost(null)} aria-label="Fermer"><X/></button>
          </div>
          <div className="post-more-details">
            <b>{morePost.profile?.display_name ?? 'Utilisateur SAFARI MAX'}</b>
            <small>{new Date(morePost.created_at).toLocaleString('fr-FR')} · {morePost.media_kind === 'video' ? 'Vidéo' : 'Photo'}</small>
            {morePost.caption && <p>{morePost.caption}</p>}
          </div>
          <div className="post-more-actions">
            <button type="button" onClick={() => { const post = morePost; setMorePost(null); void downloadPost(post) }}>
              <Download size={18}/><span><b>Télécharger sur cet appareil</b><small>La progression s’affichera pendant le transfert.</small></span>
            </button>
            <button type="button" onClick={() => { void copyPostLink(morePost) }}>
              <Copy size={18}/><span><b>Copier le lien</b><small>Partager cette publication en dehors de SAFARI MAX.</small></span>
            </button>
            {morePost.user_id === session?.user.id && <button type="button" className="post-more-delete" onClick={() => {
              const post = morePost
              setMorePost(null)
              setDeletePost(post)
            }}>
              <Trash2 size={18}/><span><b>Supprimer ma publication</b><small>Retirer définitivement cette publication et ses interactions.</small></span>
            </button>}
            {morePost.user_id !== session?.user.id && <button type="button" onClick={() => openReportForm(morePost)}>
              <ShieldAlert size={18}/><span><b>Signaler cette publication</b><small>Transmettre un motif à la modération.</small></span>
            </button>}
          </div>
        </section>
      </div>}

      {deletePost && <div className="modal-backdrop" onMouseDown={event => {
        if (event.target === event.currentTarget && !deleteSubmitting) setDeletePost(null)
      }}>
        <section className="upload-modal delete-post-modal" role="dialog" aria-modal="true" aria-labelledby="delete-post-title">
          <div className="modal-head">
            <div><span className="eyebrow">SUPPRESSION</span><h2 id="delete-post-title">Supprimer cette publication ?</h2></div>
            <button className="icon-btn" onClick={() => setDeletePost(null)} disabled={deleteSubmitting} aria-label="Fermer"><X/></button>
          </div>
          <p>Cette action est définitive. La publication et ses interactions seront supprimées du fil.</p>
          <div className="report-actions">
            <button className="btn-outline" type="button" onClick={() => setDeletePost(null)} disabled={deleteSubmitting}>Annuler</button>
            <button className="btn-danger" type="button" onClick={() => { void deleteOwnPost() }} disabled={deleteSubmitting}>
              <Trash2 size={16}/>{deleteSubmitting ? 'Suppression…' : 'Supprimer définitivement'}
            </button>
          </div>
        </section>
      </div>}

      {reportPost && <div className="modal-backdrop" onMouseDown={event => {
        if (event.target === event.currentTarget && !reportSubmitting) setReportPost(null)
      }}>
        <section className="upload-modal report-modal" role="dialog" aria-modal="true" aria-labelledby="report-title">
          <div className="modal-head">
            <div><span className="eyebrow">MODÉRATION</span><h2 id="report-title">Signaler une publication</h2></div>
            <button className="icon-btn" onClick={() => setReportPost(null)} disabled={reportSubmitting} aria-label="Fermer"><X/></button>
          </div>
          <p className="report-context">Décrivez brièvement le problème. Votre signalement sera transmis à l’équipe de modération.</p>
          <form onSubmit={submitReport}>
            <label className="field-label" htmlFor="report-reason">Motif du signalement</label>
            <textarea
              id="report-reason"
              value={reportReason}
              onChange={event => setReportReason(event.target.value)}
              minLength={5}
              maxLength={1000}
              required
              autoFocus
              placeholder="Expliquez pourquoi cette publication doit être examinée…"
            />
            <small className="report-character-count">{reportReason.length}/1000</small>
            <div className="report-actions">
              <button className="btn-outline" type="button" onClick={() => setReportPost(null)} disabled={reportSubmitting}>Annuler</button>
              <button className="btn-gold" type="submit" disabled={reportSubmitting || reportReason.trim().length < 5}>
                <ShieldAlert size={16}/>{reportSubmitting ? 'Envoi…' : 'Envoyer le signalement'}
              </button>
            </div>
          </form>
        </section>
      </div>}

      {composerOpen && <div className="modal-backdrop" onMouseDown={event => {
        if (event.target === event.currentTarget && !uploading && !recording) closeCreator()
      }}>
        <section className="upload-modal social-composer creator-modal" role="dialog" aria-modal="true" aria-labelledby="composer-title">
          <div className="modal-head">
            <div><span className="eyebrow">SAFARI SOCIAL</span><h2 id="composer-title">Créer une publication</h2></div>
            <button className="icon-btn" onClick={closeCreator} disabled={uploading || recording} aria-label="Fermer"><X/></button>
          </div>
          <input ref={fileInput} type="file" accept="video/mp4,video/webm,video/quicktime,image/jpeg,image/png,image/webp" hidden onChange={event => { selectMedia(event.target.files?.[0] ?? null); event.target.value = '' }}/>
          <input ref={soundInput} type="file" accept="audio/mpeg,audio/mp4,audio/wav,audio/x-wav,audio/webm,audio/ogg,audio/aac" hidden onChange={event => { selectSound(event.target.files?.[0] ?? null); event.target.value = '' }}/>

          {creatorStep === 'choose' && <div className="creator-choice-screen">
            <p>Choisissez comment commencer votre création.</p>
            <div className="creator-choice-grid">
              <button type="button" className="creator-choice-card creator-choice-camera" onClick={() => { setCreatorStep('camera'); void startCamera() }}>
                <span><Camera size={25}/></span><b>Enregistrer</b><small>Filmez avec la caméra</small>
              </button>
              <button type="button" className="creator-choice-card" onClick={() => fileInput.current?.click()}>
                <span><ImagePlus size={25}/></span><b>Importer</b><small>Choisissez une vidéo ou une photo</small>
              </button>
              <button type="button" className="creator-choice-card creator-choice-live" disabled title="Le service Live n’est pas encore configuré">
                <span><Radio size={25}/></span><b>LIVE</b><small>Diffusion bientôt disponible</small>
              </button>
            </div>
          </div>}

          {creatorStep === 'camera' && <div className="creator-camera-screen">
            <button className="back-link creator-back-link" type="button" onClick={() => { stopCamera(); setCreatorStep('choose') }} disabled={recording}><ArrowLeft size={16}/> Choisir un autre mode</button>
            {cameraStream
              ? <div className="camera-capture">
                  <div className="camera-preview-wrap">
                    <video ref={cameraPreview} className="camera-preview" autoPlay muted playsInline style={{ filter: effectStyles[filterName] ?? 'none' }}/>
                    <span className={`recording-indicator ${recording ? 'is-recording' : ''}`}>{recording ? recordingPaused ? 'PAUSE' : 'REC' : 'APERÇU'}</span>
                    <span className="recording-clock">{Math.floor(recordingSeconds / 60)}:{String(recordingSeconds % 60).padStart(2, '0')} / {recordingLimit === 600 ? '10:00' : `0:${String(recordingLimit).padStart(2, '0')}`}</span>
                  </div>
                  <label className="creator-control-label">Durée maximale
                    <select value={recordingLimit} onChange={event => setRecordingLimit(Number(event.target.value) as 30 | 60 | 600)} disabled={recording}>
                      <option value={30}>30 secondes</option>
                      <option value={60}>60 secondes</option>
                      <option value={600}>10 minutes</option>
                    </select>
                  </label>
                      <div className="creator-filter-control"><span className="creator-control-label">Filtres créatifs</span>{renderFilterPicker(recording)}</div>
                  <div className="camera-buttons creator-record-actions">
                    {!recording
                      ? <button className="btn-danger" type="button" onClick={startRecording}><Video size={17}/> Commencer</button>
                      : <>
                          <button className="btn-outline" type="button" onClick={toggleRecordingPause}>{recordingPaused ? <Play size={16}/> : <Pause size={16}/>} {recordingPaused ? 'Reprendre' : 'Pause'}</button>
                          <button className="btn-danger" type="button" onClick={stopCamera}><CircleStop size={16}/> Terminer</button>
                        </>}
                    {!recording && <button className="btn-outline" type="button" onClick={stopCamera}>Fermer la caméra</button>}
                  </div>
                </div>
              : <div className="creator-camera-permission"><Camera size={30}/><b>Autoriser l’accès à la caméra et au micro</b><p>La caméra fonctionne sur localhost ou sur un site HTTPS.</p><button className="btn-gold" type="button" onClick={() => { void startCamera() }}>Ouvrir la caméra</button></div>}
          </div>}

          {creatorStep === 'edit' && <form className="creator-edit-form" onSubmit={publishPost}>
            <button className="back-link creator-back-link" type="button" onClick={() => { setSelectedFile(null); setCreatorStep('choose') }} disabled={uploading}><ArrowLeft size={16}/> Remplacer le média</button>
            {selectedFile && mediaPreviewUrl && <div className="creator-media-preview">
              {selectedFile.type.startsWith('video/')
                ? <video src={mediaPreviewUrl} controls playsInline style={{ filter: effectStyles[filterName] ?? 'none' }}/>
                : <img src={mediaPreviewUrl} alt="Aperçu de la photo" style={{ filter: effectStyles[filterName] ?? 'none' }}/>}
              <span>{selectedFile.name}</span>
            </div>}
            <label className="field-label" htmlFor="post-caption">Description</label>
            <textarea id="post-caption" value={caption} onChange={event => setCaption(event.target.value)} maxLength={2200} placeholder="Décrivez votre publication…"/>
            <div className="creator-edit-controls">
              <div className="creator-filter-control"><span className="creator-control-label">Filtres créatifs</span>{renderFilterPicker(uploading)}</div>
              <div className="creator-sound-picker">
                <div><b><Music2 size={16}/> Son de la publication</b><small>Le son original de la vidéo reste disponible. Ajoutez un fichier audio dont vous détenez les droits.</small></div>
                <button className="btn-outline" type="button" onClick={() => soundInput.current?.click()} disabled={uploading}><Music2 size={15}/>{soundFile ? 'Remplacer le son' : 'Importer un son'}</button>
                {soundFile && <div className="creator-audio-preview"><span>{soundFile.name}</span><audio src={soundPreviewUrl} controls preload="metadata"/></div>}
                {soundFile && <button className="text-link" type="button" onClick={() => { setSoundFile(null); setSoundTitle(''); setSoundArtist('') }}>Retirer le son ajouté</button>}
                <div className="composer-row">
                  <label><span className="field-label">Titre du son</span><input value={soundTitle} onChange={event => setSoundTitle(event.target.value)} maxLength={160} placeholder="Son original"/></label>
                  <label><span className="field-label">Artiste</span><input value={soundArtist} onChange={event => setSoundArtist(event.target.value)} maxLength={160} placeholder="Votre nom"/></label>
                </div>
              </div>
            </div>
            <button className="btn-gold full" type="submit" disabled={uploading || !selectedFile}>
              <Upload size={17}/>{uploading ? 'Téléversement en cours…' : 'Publier'}
            </button>
            <p className="modal-note">Images et vidéos jusqu’à 500 Mo; une vidéo ne peut pas dépasser 10 minutes. Les médias publiés sont publics. N’ajoutez que des sons que vous avez créés ou que vous êtes autorisé à utiliser.</p>
          </form>}
        </section>
      </div>}

      {activeComments && <div className="modal-backdrop" onMouseDown={event => {
        if (event.target === event.currentTarget) closeComments()
      }}>
        <section className="upload-modal comments-modal" role="dialog" aria-modal="true" aria-labelledby="comments-title">
          <div className="modal-head"><h2 id="comments-title">Commentaires</h2><button className="icon-btn" onClick={closeComments} aria-label="Fermer"><X/></button></div>
          <div className="comments-list">
            {loadingComments ? <p>Chargement…</p> : comments.length === 0 ? <p>Soyez le premier à commenter.</p> : comments.map(comment => (
              <article className={`comment-row ${comment.parent_id ? 'comment-reply' : ''}`} key={comment.id}>
                <b>{comment.profile?.display_name ?? 'Utilisateur'}</b><small>@{comment.profile?.username ?? 'membre'}</small>
                {comment.body && <p>{comment.body}</p>}
                {comment.voice_path && <audio className="comment-voice-player" src={navigator.serviceWorker?.controller ? offlineProxyUrl(mediaUrl(comment.voice_path)) : mediaUrl(comment.voice_path)} controls preload="none" aria-label="Commentaire vocal"/>}
                <button className="comment-reply-button" type="button" onClick={() => setReplyToComment(comment)}><Reply size={13}/> Répondre</button>
              </article>
            ))}
          </div>
          <form className="comment-form" onSubmit={submitComment}>
            {replyToComment && <div className="comment-reply-context">Réponse à {replyToComment.profile?.display_name ?? 'un membre'}<button type="button" onClick={() => setReplyToComment(null)} aria-label="Annuler la réponse"><X size={14}/></button></div>}
            <input value={commentDraft} onChange={event => setCommentDraft(event.target.value)} maxLength={2000} placeholder={replyToComment ? 'Écrire une réponse…' : 'Ajouter un commentaire…'} aria-label="Commentaire"/>
            {voicePreviewUrl && <audio className="comment-voice-preview" src={voicePreviewUrl} controls/>}
            <div className="comment-form-actions">
              <button className={`btn-outline ${recordingVoice ? 'is-recording' : ''}`} type="button" onClick={recordingVoice ? stopVoiceComment : () => { void startVoiceComment() }} aria-label={recordingVoice ? 'Arrêter le vocal' : 'Enregistrer un commentaire vocal'} disabled={loadingComments}>
                {recordingVoice ? <CircleStop size={16}/> : <Mic size={16}/>} {recordingVoice ? 'Arrêter' : 'Vocal'}
              </button>
              {voiceComment && <button className="btn-outline" type="button" onClick={() => setVoiceComment(null)}><X size={14}/> Retirer le vocal</button>}
              <button className="btn-gold" type="submit" disabled={loadingComments || (!commentDraft.trim() && !voiceComment)}><Send size={17}/> Envoyer</button>
            </div>
          </form>
        </section>
      </div>}

      {likersForPost && <div className="modal-backdrop" onMouseDown={event => {
        if (event.target === event.currentTarget) setLikersForPost(null)
      }}>
        <section className="upload-modal likers-modal" role="dialog" aria-modal="true" aria-labelledby="likers-title">
          <div className="modal-head"><div><span className="eyebrow">J’AIME CETTE PUBLICATION</span><h2 id="likers-title">{likersForPost.users.length} personne{likersForPost.users.length === 1 ? '' : 's'}</h2></div><button className="icon-btn" onClick={() => setLikersForPost(null)} aria-label="Fermer"><X/></button></div>
          <div className="likers-list">
            {likersForPost.users.length === 0 ? <p>Personne n’a encore aimé cette publication.</p> : likersForPost.users.map(user => (
              <button key={user.id} type="button" onClick={() => { setLikersForPost(null); onOpenProfile(user.id) }}>
                {user.avatar_path ? <img src={mediaUrl(user.avatar_path, 'avatars')} alt=""/> : <span>{user.display_name.slice(0, 1).toUpperCase()}</span>}
                <span><b>{user.display_name}</b><small>@{user.username ?? 'membre'}</small></span>
              </button>
            ))}
          </div>
        </section>
      </div>}
    </div>
  )
}
