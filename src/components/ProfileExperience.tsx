import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Bookmark, Camera, Check, Edit3, ImagePlus, Maximize2, Repeat2, UserPlus } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { supabase } from '../lib/supabase'
import { getUserFacingError } from '../lib/userFacingError'
import { MediaViewer } from './MediaViewer'

type ProfileData = {
  id: string
  username: string | null
  display_name: string
  bio: string
  avatar_path: string | null
  created_at: string
}

type ProfilePost = {
  id: string
  user_id: string
  caption: string
  media_path: string
  media_kind: 'video' | 'image'
  filter_name: string | null
  sound_path: string | null
  sound_title: string | null
  created_at: string
  profile: Pick<ProfileData, 'id' | 'username' | 'display_name' | 'avatar_path'> | null
}

type ProfileExperienceProps = { onRequestAuth: () => void; onOpenFavorites: () => void; profileId?: string | null }

export function ProfileExperience({ onRequestAuth, onOpenFavorites, profileId = null }: ProfileExperienceProps) {
  const { session } = useAuth()
  const [profile, setProfile] = useState<ProfileData | null>(null)
  const [posts, setPosts] = useState<ProfilePost[]>([])
  const [reposts, setReposts] = useState<ProfilePost[]>([])
  const [counts, setCounts] = useState({ posts: 0, reposts: 0, followers: 0, following: 0 })
  const [isFollowing, setIsFollowing] = useState(false)
  const [activeTab, setActiveTab] = useState<'posts' | 'reposts'>('posts')
  const [hasMorePosts, setHasMorePosts] = useState(false)
  const [hasMoreReposts, setHasMoreReposts] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [postsOffset, setPostsOffset] = useState(60)
  const [repostsOffset, setRepostsOffset] = useState(60)
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const [displayName, setDisplayName] = useState('')
  const [username, setUsername] = useState('')
  const [bio, setBio] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [viewerIndex, setViewerIndex] = useState<number | null>(null)
  const avatarInput = useRef<HTMLInputElement>(null)

  const loadProfile = useCallback(async () => {
    const targetId = profileId ?? session?.user.id
    if (!targetId) {
      setLoading(false)
      return
    }
    setErrorMessage('')
    setLoading(true)
    setProfile(null)
    setPosts([])
    setReposts([])
    setEditing(false)
    setActiveTab('posts')
    const [profileResult, postsResult, postCount, followerCount, followingCount, repostRows] = await Promise.all([
      supabase.from('profiles').select('id, username, display_name, bio, avatar_path, created_at').eq('id', targetId).single().returns<ProfileData>(),
      supabase.from('posts').select('id, user_id, caption, media_path, media_kind, filter_name, sound_path, sound_title, created_at, profile:profiles!posts_user_id_fkey(id, username, display_name, avatar_path)').eq('user_id', targetId).order('created_at', { ascending: false }).order('id', { ascending: false }).range(0, 59).returns<ProfilePost[]>(),
      supabase.from('posts').select('id', { count: 'exact', head: true }).eq('user_id', targetId),
      supabase.from('user_follows').select('follower_id', { count: 'exact', head: true }).eq('followed_id', targetId),
      supabase.from('user_follows').select('followed_id', { count: 'exact', head: true }).eq('follower_id', targetId),
      supabase.from('post_reposts').select('post_id, created_at', { count: 'exact' }).eq('user_id', targetId).order('created_at', { ascending: false }).order('post_id', { ascending: false }).range(0, 59),
    ])
    const failure = profileResult.error ?? postsResult.error ?? postCount.error ?? followerCount.error ?? followingCount.error ?? repostRows.error
    if (failure) {
      console.error('[SAFARI MAX] Impossible de charger le profil.', failure)
      setErrorMessage(`Chargement du profil impossible : ${getUserFacingError(failure)}`)
      setLoading(false)
      return
    }
    if (!profileResult.data) {
      setErrorMessage('Profil introuvable pour ce compte.')
      setLoading(false)
      return
    }
    const repostEntries = repostRows.data ?? []
    const repostIds = repostEntries.map(row => row.post_id)
    let repostedPosts: ProfilePost[] = []
    if (repostIds.length) {
      const { data: repostedData, error: repostedError } = await supabase
        .from('posts')
        .select('id, user_id, caption, media_path, media_kind, filter_name, sound_path, sound_title, created_at, profile:profiles!posts_user_id_fkey(id, username, display_name, avatar_path)')
        .in('id', repostIds)
        .returns<ProfilePost[]>()
      if (repostedError) {
        console.error('[SAFARI MAX] Impossible de charger les republications.', repostedError)
        setErrorMessage(`Chargement des republications impossible : ${getUserFacingError(repostedError)}`)
        setLoading(false)
        return
      }
      const byId = new Map((repostedData ?? []).map(post => [post.id, post]))
      repostedPosts = repostIds.flatMap(id => {
        const post = byId.get(id)
        return post ? [post] : []
      })
    }

    setProfile(profileResult.data)
    setPosts(postsResult.data ?? [])
    setReposts(repostedPosts)
    setHasMorePosts((postsResult.data ?? []).length === 60)
    setHasMoreReposts(repostEntries.length === 60)
    setPostsOffset(60)
    setRepostsOffset(60)
    setCounts({
      posts: postCount.count ?? 0,
      reposts: repostRows.count ?? repostIds.length,
      followers: followerCount.count ?? 0,
      following: followingCount.count ?? 0,
    })
    setDisplayName(profileResult.data.display_name)
    setUsername(profileResult.data.username ?? '')
    setBio(profileResult.data.bio)
    if (session?.user.id && session.user.id !== targetId) {
      const { data: followRow, error: followError } = await supabase
        .from('user_follows')
        .select('followed_id')
        .eq('follower_id', session.user.id)
        .eq('followed_id', targetId)
        .maybeSingle()
      if (followError) {
        console.error('[SAFARI MAX] Impossible de vérifier l’abonnement.', followError)
        setErrorMessage(`Vérification de l’abonnement impossible : ${getUserFacingError(followError)}`)
      } else {
        setIsFollowing(Boolean(followRow))
      }
    } else {
      setIsFollowing(false)
    }
    setLoading(false)
  }, [profileId, session?.user.id])

  useEffect(() => { void loadProfile() }, [loadProfile])

  const saveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!session || !profile || profile.id !== session.user.id) return
    setSaving(true)
    setErrorMessage('')
    const normalizedUsername = username.trim().replace(/^@/, '')
    if (!/^[A-Za-z0-9._]{3,30}$/.test(normalizedUsername)) {
      setErrorMessage('Le nom d’utilisateur doit contenir 3 à 30 lettres, chiffres, points ou tirets bas.')
      setSaving(false)
      return
    }
    const { error } = await supabase.from('profiles').update({
      display_name: displayName.trim(),
      username: normalizedUsername,
      bio: bio.trim(),
    }).eq('id', profile.id)
    if (error) {
      console.error('[SAFARI MAX] Impossible d’enregistrer le profil.', error)
      setErrorMessage(`Enregistrement du profil impossible : ${getUserFacingError(error)}`)
    }
    else {
      setEditing(false)
      await loadProfile()
    }
    setSaving(false)
  }

  const cancelEditing = () => {
    setDisplayName(profile?.display_name ?? '')
    setUsername(profile?.username ?? '')
    setBio(profile?.bio ?? '')
    setErrorMessage('')
    setEditing(false)
  }

  const updateAvatar = async (file: File | undefined) => {
    if (!file || !session || !profile || profile.id !== session.user.id) return
    setErrorMessage('')
    setUploadingAvatar(true)
    const extensions: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
    const extension = extensions[file.type]
    if (!extension || file.size > 10 * 1024 * 1024) {
      setErrorMessage('Choisissez une image JPEG, PNG ou WebP de 10 Mo maximum.')
      setUploadingAvatar(false)
      return
    }
    const path = `${session.user.id}/${crypto.randomUUID()}.${extension}`
    const { error: uploadError } = await supabase.storage.from('avatars').upload(path, file, {
      contentType: file.type,
      upsert: false,
    })
    if (uploadError) {
      console.error('[SAFARI MAX] Impossible d’envoyer la photo de profil.', uploadError)
      setErrorMessage(`Envoi de la photo impossible : ${getUserFacingError(uploadError)}`)
      setUploadingAvatar(false)
      return
    }

    const { error: profileError } = await supabase.from('profiles').update({ avatar_path: path }).eq('id', session.user.id)
    if (profileError) {
      const { error: cleanupError } = await supabase.storage.from('avatars').remove([path])
      console.error('[SAFARI MAX] Impossible de mettre à jour la photo de profil.', profileError)
      if (cleanupError) console.error('[SAFARI MAX] Impossible de nettoyer la nouvelle photo.', cleanupError)
      setErrorMessage(`Mise à jour de la photo impossible : ${getUserFacingError(profileError)}${cleanupError ? ` Nettoyage impossible : ${getUserFacingError(cleanupError)}` : ''}`)
      setUploadingAvatar(false)
      return
    }
    if (profile.avatar_path) {
      const { error: removalError } = await supabase.storage.from('avatars').remove([profile.avatar_path])
      if (removalError) {
        console.error('[SAFARI MAX] Impossible de supprimer l’ancienne photo de profil.', removalError)
        setErrorMessage(`Photo mise à jour, mais l’ancienne photo n’a pas pu être supprimée : ${getUserFacingError(removalError)}`)
      }
    }
    await loadProfile()
    setUploadingAvatar(false)
  }

  const toggleFollow = async () => {
    if (!profile || profile.id === session?.user.id) return
    if (!session) {
      onRequestAuth()
      return
    }
    const result = isFollowing
      ? await supabase.from('user_follows').delete().eq('follower_id', session.user.id).eq('followed_id', profile.id)
      : await supabase.from('user_follows').insert({ follower_id: session.user.id, followed_id: profile.id })
    if (result.error) {
      console.error('[SAFARI MAX] Impossible de modifier l’abonnement.', result.error)
      setErrorMessage(`Modification de l’abonnement impossible : ${getUserFacingError(result.error)}`)
      return
    }
    setIsFollowing(!isFollowing)
    setCounts(current => ({ ...current, followers: current.followers + (isFollowing ? -1 : 1) }))
  }

  const loadMoreProfileItems = async () => {
    if (!profile || loadingMore) return
    setLoadingMore(true)
    if (activeTab === 'posts') {
      const { data, error } = await supabase
        .from('posts')
        .select('id, user_id, caption, media_path, media_kind, filter_name, sound_path, sound_title, created_at, profile:profiles!posts_user_id_fkey(id, username, display_name, avatar_path)')
        .eq('user_id', profile.id)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(postsOffset, postsOffset + 59)
        .returns<ProfilePost[]>()
      if (error) {
        console.error('[SAFARI MAX] Impossible de charger les publications suivantes.', error)
        setErrorMessage(`Chargement des publications suivantes impossible : ${getUserFacingError(error)}`)
      }
      else {
        const page = data ?? []
        setPosts(current => [...current, ...page])
        setPostsOffset(current => current + page.length)
        setHasMorePosts(page.length === 60)
      }
    } else {
      const { data: repostRows, error: repostError } = await supabase
        .from('post_reposts')
        .select('post_id, created_at')
        .eq('user_id', profile.id)
        .order('created_at', { ascending: false })
        .order('post_id', { ascending: false })
        .range(repostsOffset, repostsOffset + 59)
      if (repostError) {
        console.error('[SAFARI MAX] Impossible de charger les republications suivantes.', repostError)
        setErrorMessage(`Chargement des republications suivantes impossible : ${getUserFacingError(repostError)}`)
      }
      else {
        const ids = (repostRows ?? []).map(row => row.post_id)
        if (ids.length) {
          const { data, error } = await supabase
            .from('posts')
            .select('id, user_id, caption, media_path, media_kind, filter_name, sound_path, sound_title, created_at, profile:profiles!posts_user_id_fkey(id, username, display_name, avatar_path)')
            .in('id', ids)
            .returns<ProfilePost[]>()
          if (error) {
            console.error('[SAFARI MAX] Impossible de charger les publications repartagées.', error)
            setErrorMessage(`Chargement des publications repartagées impossible : ${getUserFacingError(error)}`)
          }
          else {
            const byId = new Map((data ?? []).map(post => [post.id, post]))
            const page = ids.flatMap(id => {
              const post = byId.get(id)
              return post ? [post] : []
            })
            setReposts(current => [...current, ...page])
          }
        }
        setRepostsOffset(current => current + ids.length)
        setHasMoreReposts((repostRows ?? []).length === 60)
      }
    }
    setLoadingMore(false)
  }

  const isOwnProfile = Boolean(session && profile && session.user.id === profile.id)
  const visiblePosts = activeTab === 'posts' ? posts : reposts
  const canLoadMore = activeTab === 'posts' ? hasMorePosts : hasMoreReposts

  if (!profileId && !session) {
    return <div className="page-content"><div className="empty-state"><Camera size={36}/><h2>Votre profil SAFARI MAX</h2><p>Connectez-vous pour publier, gérer votre profil et retrouver vos vidéos.</p><button className="btn-gold" onClick={onRequestAuth}>Se connecter</button></div></div>
  }

  if (loading) return <div className="page-content"><div className="empty-state"><p>Chargement du profil…</p></div></div>
  if (!profile) return <div className="page-content"><div className="empty-state"><Camera size={36}/><h2>Profil introuvable</h2><p>Ce compte n’existe pas ou son profil n’est pas accessible.</p>{errorMessage && <p className="social-alert">{errorMessage}</p>}</div></div>

  return (
    <div className="page-content profile-page">
      <div className="profile-cover"/>
      <div className="profile-head">
        <div className="profile-avatar profile-avatar-wrap">
          {profile?.avatar_path
            ? <img src={supabase.storage.from('avatars').getPublicUrl(profile.avatar_path).data.publicUrl} alt="Photo de profil"/>
            : <span>{profile?.display_name.slice(0, 1).toUpperCase() ?? 'U'}</span>}
          {isOwnProfile && <>
            <button className="avatar-edit" onClick={() => avatarInput.current?.click()} disabled={uploadingAvatar} aria-label="Modifier la photo de profil"><Camera size={16}/></button>
            <input ref={avatarInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={event => { void updateAvatar(event.target.files?.[0]) }}/>
          </>}
        </div>
        <div className="profile-identity"><h1>{profile.display_name}</h1><p>@{profile.username ?? 'nom-utilisateur'} · SAFARI MAX</p>{profile.bio && <p className="profile-public-bio">{profile.bio}</p>}</div>
        {isOwnProfile
          ? <div className="profile-header-actions push">
              <button className="btn-outline" onClick={onOpenFavorites}><Bookmark size={15}/> Mes favoris</button>
              <button className="btn-outline" onClick={() => editing ? cancelEditing() : setEditing(true)}><Edit3 size={15}/>{editing ? 'Annuler' : 'Modifier le profil'}</button>
            </div>
          : <button className={`btn-gold push ${isFollowing ? 'profile-following' : ''}`} onClick={() => { void toggleFollow() }}>{isFollowing ? 'Abonné' : <><UserPlus size={15}/> Suivre</>}</button>}
      </div>
      <div className="profile-numbers">
        <div><b>{counts.posts}</b><small>Publications</small></div>
        <div><b>{counts.reposts}</b><small>Republications</small></div>
        <div><b>{counts.followers}</b><small>Abonnés</small></div>
        <div><b>{counts.following}</b><small>Abonnements</small></div>
      </div>
      {errorMessage && <p className="social-alert" role="alert">{errorMessage}</p>}
      {editing && isOwnProfile && <section className="profile-edit-shell">
        <div className="profile-edit-heading">
          <div><span className="eyebrow">PERSONNALISATION</span><h2>Modifier le profil</h2><p>Présentez-vous à la communauté SAFARI MAX.</p></div>
          <span className="profile-edit-secure">Profil public</span>
        </div>
        <form className="profile-edit-form profile-edit-card" onSubmit={saveProfile}>
          <div className="profile-edit-fields">
            <label className="field-label" htmlFor="profile-display-name">Nom affiché
              <input id="profile-display-name" className="auth-input" value={displayName} onChange={event => setDisplayName(event.target.value)} required maxLength={80} autoComplete="name"/>
              <small>Ce nom apparaît sur vos publications et dans les commentaires.</small>
            </label>
            <label className="field-label" htmlFor="profile-username">Nom d’utilisateur
              <span className="profile-username-input"><span>@</span><input id="profile-username" value={username} onChange={event => setUsername(event.target.value)} required minLength={3} maxLength={30} pattern="[A-Za-z0-9._]+" autoComplete="username"/></span>
              <small>3 à 30 caractères : lettres, chiffres, point ou tiret bas.</small>
            </label>
            <label className="field-label profile-bio-field" htmlFor="profile-bio">Bio
              <textarea id="profile-bio" value={bio} onChange={event => setBio(event.target.value)} maxLength={500} placeholder="Quelques mots sur vous…"/>
              <span className="profile-character-count">{bio.length}/500</span>
            </label>
          </div>
          <aside className="profile-preview-card">
            <span className="profile-preview-label">APERÇU</span>
            <div className="profile-preview-avatar">{profile?.avatar_path
              ? <img src={supabase.storage.from('avatars').getPublicUrl(profile.avatar_path).data.publicUrl} alt=""/>
              : <span>{displayName.slice(0, 1).toUpperCase() || 'U'}</span>}</div>
            <b>{displayName.trim() || 'Votre nom affiché'}</b>
            <small>@{username.replace(/^@/, '').trim() || 'votre_nom'}</small>
            <p>{bio.trim() || 'Votre présentation apparaîtra ici.'}</p>
            <button type="button" className="btn-outline" onClick={() => avatarInput.current?.click()} disabled={uploadingAvatar}><Camera size={15}/>{uploadingAvatar ? 'Envoi…' : 'Changer la photo'}</button>
          </aside>
          <div className="profile-edit-actions">
            <button className="btn-outline" type="button" onClick={cancelEditing}>Annuler</button>
            <button className="btn-gold" type="submit" disabled={saving || uploadingAvatar}><Check size={16}/>{saving ? 'Enregistrement…' : 'Enregistrer les modifications'}</button>
          </div>
        </form>
      </section>}
      <div className="profile-post-tabs">
        <button className={activeTab === 'posts' ? 'active' : ''} onClick={() => setActiveTab('posts')}><ImagePlus size={17}/> Publications</button>
        <button className={activeTab === 'reposts' ? 'active' : ''} onClick={() => setActiveTab('reposts')}><Repeat2 size={17}/> Republications</button>
      </div>
      {visiblePosts.length ? <div className="profile-post-grid">{visiblePosts.map((post, index) => {
        const url = supabase.storage.from('social-media').getPublicUrl(post.media_path).data.publicUrl
        return <article className="profile-post-card" key={post.id}>
          <button className="profile-post-preview" onClick={() => setViewerIndex(index)} aria-label={`Ouvrir la publication ${index + 1}`}>
            {post.media_kind === 'video'
              ? <video src={url} muted playsInline preload="metadata"/>
              : <img src={url} alt={post.caption || 'Publication'} loading="lazy"/>}
            <span><Maximize2 size={20}/></span>
          </button>
          {activeTab === 'reposts' && <small className="profile-repost-credit">Republication de {post.profile?.display_name ?? 'un créateur'}</small>}
          <p>{post.caption}</p>
        </article>
      })}</div> : <div className="empty-state"><ImagePlus size={34}/><h2>{activeTab === 'reposts' ? 'Aucune republication' : 'Aucune publication pour le moment'}</h2><p>{activeTab === 'reposts' ? 'Les vidéos que ce membre republie apparaîtront ici.' : 'Les vidéos et images de ce membre apparaîtront ici.'}</p></div>}
      {canLoadMore && <div className="profile-load-more"><button className="btn-outline" onClick={() => { void loadMoreProfileItems() }} disabled={loadingMore}>{loadingMore ? 'Chargement…' : 'Charger plus'}</button></div>}
      {viewerIndex !== null && <MediaViewer
        items={visiblePosts.map(post => ({
          id: post.id,
          src: supabase.storage.from('social-media').getPublicUrl(post.media_path).data.publicUrl,
          mediaKind: post.media_kind,
          caption: post.caption,
          author: post.profile?.display_name ?? profile.display_name,
          filterName: post.filter_name,
          soundSrc: post.sound_path ? supabase.storage.from('social-media').getPublicUrl(post.sound_path).data.publicUrl : null,
          soundTitle: post.sound_title,
        }))}
        initialIndex={viewerIndex}
        onClose={() => setViewerIndex(null)}
      />}
    </div>
  )
}
