import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Download, Home, Clapperboard, Tv, Users, Radio, Search, Bell, UserRound,
  History, Crown, Play, ChevronRight, Flame, Plus,
  Menu, X, MessageCircle,
  Check, ShieldCheck, ArrowLeft, Clock3, LogIn, LogOut, Bookmark
} from 'lucide-react'
import { AuthDialog } from './auth/AuthDialog'
import { useAuth } from './auth/AuthContext'
import { AdminCenter } from './components/AdminCenter'
import { InboxExperience } from './components/InboxExperience'
import { NotificationsExperience } from './components/NotificationsExperience'
import { ProfileExperience } from './components/ProfileExperience'
import { SocialExperience } from './components/SocialExperience'
import { SubscriptionExperience } from './components/SubscriptionExperience'
import { supabase } from './lib/supabase'
import { getUserFacingError } from './lib/userFacingError'

type Page = 'Accueil' | 'Films' | 'Séries' | 'Social' | 'Live' | 'Messages' | 'Favoris' | 'Téléchargements' | 'Historique' | 'Abonnements' | 'Profil' | 'Administration' | 'Notifications'
type Movie = { title: string; genre: string; year: string; image: string; rating: string; description: string; type?: string }
type SearchProfile = { id: string; username: string | null; display_name: string }
type SearchPost = {
  id: string
  user_id: string
  caption: string
  media_kind: 'video' | 'image'
  profile: { display_name: string; username: string | null } | null
}

const movies: Movie[] = [
  { title: 'Wakanda Forever', genre: 'Action · Aventure', year: '2022', rating: '8.4', image: 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=700&q=85', description: 'Un royaume doit protéger son héritage et trouver une nouvelle voie.' },
  { title: 'La Casa de Papel', genre: 'Thriller · Drame', year: 'Série', rating: '9.1', image: 'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?w=700&q=85', description: 'Une équipe prépare le braquage le plus ambitieux de son histoire.' },
  { title: 'The Last Journey', genre: 'Aventure · Drame', year: '2025', rating: '8.7', image: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=700&q=85', description: 'Une aventure qui change le destin de ceux qui osent partir.' },
  { title: 'Lucifer', genre: 'Fantastique · Policier', year: 'Série', rating: '8.8', image: 'https://images.unsplash.com/photo-1519608487953-e999c86e7455?w=700&q=85', description: 'Un personnage inattendu enquête sur des affaires mystérieuses.' },
  { title: 'Empire', genre: 'Drame', year: '2024', rating: '8.2', image: 'https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?w=700&q=85', description: 'Pouvoir, famille et ambition se rencontrent.' },
  { title: 'Vikings', genre: 'Historique · Action', year: 'Série', rating: '8.9', image: 'https://images.unsplash.com/photo-1518837695005-2083093ee35b?w=700&q=85', description: 'Des explorateurs affrontent un monde sans frontières.' },
]
const nav: { label: Page; icon: any }[] = [
  { label: 'Accueil', icon: Home }, { label: 'Films', icon: Clapperboard }, { label: 'Séries', icon: Tv },
  { label: 'Social', icon: Users }, { label: 'Live', icon: Radio },
]
const sideNav: { label: Page; icon: any }[] = [
  { label: 'Favoris', icon: Bookmark }, { label: 'Téléchargements', icon: Download }, { label: 'Historique', icon: History }, { label: 'Abonnements', icon: Crown },
  { label: 'Notifications', icon: Bell },
  { label: 'Messages', icon: MessageCircle }, { label: 'Profil', icon: UserRound }, { label: 'Administration', icon: ShieldCheck },
]

function Brand() {
  return <div className="brand"><div className="brand-mark"><img src="/images/safari-max-mark.svg" alt=""/></div><div><div className="brand-name">SAFARI <b>MAX</b></div><div className="brand-tag">WATCH WITHOUT LIMITS</div></div></div>
}

function App() {
  const [page, setPage] = useState<Page>('Social')
  const [mobileMenu, setMobileMenu] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [searchProfiles, setSearchProfiles] = useState<SearchProfile[]>([])
  const [searchPosts, setSearchPosts] = useState<SearchPost[]>([])
  const [searchLoading, setSearchLoading] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [socialCreatorId, setSocialCreatorId] = useState<string | null>(null)
  const [socialFocusPostId, setSocialFocusPostId] = useState<string | null>(null)
  const [profileTargetId, setProfileTargetId] = useState<string | null>(null)
  const [notificationCount, setNotificationCount] = useState(0)
  const [notificationError, setNotificationError] = useState(false)
  const [selectedMovie, setSelectedMovie] = useState<Movie | null>(null)
  const [notice, setNotice] = useState('')
  const [showUpload, setShowUpload] = useState(false)
  const [authOpen, setAuthOpen] = useState(false)
  const [accountMenuOpen, setAccountMenuOpen] = useState(false)
  const [accountError, setAccountError] = useState('')
  const { session, isAdmin, authLoading, authError, signOut } = useAuth()

  const filteredMovies = useMemo(() => movies.filter(m => (m.title + m.genre).toLowerCase().includes(query.toLowerCase())), [query])
  const searchTerm = query.trim()
  useEffect(() => {
    if (!searchOpen || searchTerm.length < 2) {
      setSearchProfiles([])
      setSearchPosts([])
      setSearchError('')
      setSearchLoading(false)
      return
    }

    let active = true
    setSearchLoading(true)
    setSearchError('')
    const timer = window.setTimeout(async () => {
      const term = searchTerm.replace(/[%_,()]/g, ' ').trim()
      if (!term) {
        setSearchLoading(false)
        return
      }
      const pattern = `%${term}%`
      const [usernameResult, nameResult, postResult] = await Promise.all([
        supabase.from('profiles').select('id, username, display_name').ilike('username', pattern).limit(5).returns<SearchProfile[]>(),
        supabase.from('profiles').select('id, username, display_name').ilike('display_name', pattern).limit(5).returns<SearchProfile[]>(),
        supabase.from('posts').select('id, user_id, caption, media_kind, profile:profiles!posts_user_id_fkey(display_name, username)').ilike('caption', pattern).order('created_at', { ascending: false }).limit(6).returns<SearchPost[]>(),
      ])
      if (!active) return
      const error = usernameResult.error ?? nameResult.error ?? postResult.error
      if (error) {
        console.error('[SAFARI MAX] Impossible d’effectuer la recherche.', error)
        setSearchError(`Recherche impossible : ${getUserFacingError(error)}`)
      } else {
        const users = new Map<string, SearchProfile>()
        for (const profile of [...(usernameResult.data ?? []), ...(nameResult.data ?? [])]) users.set(profile.id, profile)
        setSearchProfiles([...users.values()].slice(0, 6))
        setSearchPosts(postResult.data ?? [])
      }
      setSearchLoading(false)
    }, 250)

    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [searchOpen, searchTerm])

  useEffect(() => {
    if (!session?.user.id) {
      setNotificationCount(0)
      setNotificationError(false)
      return
    }
    let active = true
    const loadUnreadCount = async () => {
      const { count, error } = await supabase.from('user_notifications')
        .select('id', { count: 'exact', head: true })
        .eq('recipient_id', session.user.id)
        .is('read_at', null)
      if (!active) return
      if (error) {
        setNotificationError(true)
        return
      }
      setNotificationError(false)
      setNotificationCount(count ?? 0)
    }
    void loadUnreadCount()
    const channel = supabase
      .channel(`notification-count-${session.user.id}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'user_notifications',
        filter: `recipient_id=eq.${session.user.id}`,
      }, () => { void loadUnreadCount() })
      .subscribe(status => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') setNotificationError(true)
      })
    return () => {
      active = false
      void supabase.removeChannel(channel)
    }
  }, [session?.user.id])

  const toast = (s: string) => setNotice(s)
  useEffect(() => {
    if (!notice) return
    const timeout = window.setTimeout(() => setNotice(''), 3000)
    return () => window.clearTimeout(timeout)
  }, [notice])
  const go = (p: Page) => { setPage(p); setMobileMenu(false); setSelectedMovie(null); setSocialCreatorId(null); setSocialFocusPostId(null); setProfileTargetId(null) }
  const requestAuth = useCallback(() => setAuthOpen(true), [])
  const closeComposer = useCallback(() => setShowUpload(false), [])
  const handleSignOut = async () => {
    setAccountError('')
    try {
      await signOut()
      setAccountMenuOpen(false)
      go('Social')
      toast('Déconnexion réussie. Vous pouvez choisir un autre compte.')
    } catch (error) {
      console.error('[SAFARI MAX] Impossible de fermer la session.', error)
      setAccountError(getUserFacingError(error, 'La déconnexion SAFARI MAX a échoué. Réessayez.'))
    }
  }

  const posterCard = (movie: Movie, i: number) => (
    <button className="poster-card" key={movie.title} onClick={() => setSelectedMovie(movie)}>
      <img src={movie.image} alt={movie.title} loading="lazy"/>
      <span className="poster-shade"/><span className="poster-rating">★ {movie.rating}</span>
      <span className="poster-title">{movie.title}</span>
    </button>
  )

  const section = (title: string, items: Movie[], icon?: any) => {
    const Icon = icon || Flame
    return <section className="content-section"><div className="section-head"><h2><Icon size={19}/>{title}</h2><button className="text-link" onClick={() => go(title.includes('Série') ? 'Séries' : 'Films')}>Voir tout <ChevronRight size={16}/></button></div><div className="poster-row">{items.map(posterCard)}</div></section>
  }

  const hero = <div className="hero">
    <img src="https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=1600&q=90" alt="À la une"/>
    <div className="hero-overlay"/>
    <div className="hero-copy"><span className="eyebrow">SAFARI MAX ORIGINAL</span><h1>LES HISTOIRES<br/><em>NOUS RASSEMBLENT.</em></h1><p>Films, séries et vidéos incroyables. Découvrez votre prochain coup de cœur.</p><div className="hero-actions"><button className="btn-gold" onClick={() => setSelectedMovie(movies[0])}><Play size={17} fill="currentColor"/> Découvrir</button><button className="btn-glass" onClick={() => go('Social')}>Explorer Social</button></div></div>
    <div className="hero-dots"><i/><i/><i/><i/><i/></div>
  </div>

  const renderHome = () => <>{hero}{section('Nouveautés', movies.slice(0, 5))}{section('Séries populaires', movies.slice(1, 6), Tv)}<section className="content-section"><div className="section-head"><h2><Flame size={19}/>Vidéos de la communauté</h2><button className="text-link" onClick={() => go('Social')}>Explorer <ChevronRight size={16}/></button></div><div className="info-banner"><Play/><div><b>Le fil SAFARI SOCIAL</b><p>Découvrez les publications réelles de la communauté, suivez des créateurs et partagez vos propres vidéos.</p></div><button className="btn-outline" onClick={() => go('Social')}>Voir les vidéos</button></div></section><div className="promo"><div><span className="eyebrow">VOTRE UNIVERS, SANS LIMITE</span><h2>Prêt à découvrir<br/><em>quelque chose de nouveau ?</em></h2><p>Rejoignez la communauté SAFARI MAX.</p></div><button className="btn-gold" onClick={() => { setPage('Social'); setShowUpload(true) }}><Plus size={18}/> Publier une vidéo</button></div></>

  const openSearchProfile = (profile: SearchProfile) => {
    go('Profil')
    setProfileTargetId(profile.id)
    setSearchOpen(false)
    setQuery('')
  }
  const openSearchPost = (post: SearchPost) => {
    go('Social')
    setSocialFocusPostId(post.id)
    setSearchOpen(false)
    setQuery('')
  }
  const renderSocial = (options?: { showFavorites?: boolean }) => <SocialExperience
    openComposer={showUpload}
    onComposerClose={closeComposer}
    onRequestAuth={requestAuth}
    onRequestLive={() => go('Live')}
    onOpenProfile={userId => { go('Profil'); setProfileTargetId(userId) }}
    showFavorites={options?.showFavorites}
    creatorId={socialCreatorId}
    focusedPostId={socialFocusPostId}
  />
  const renderDownloads = () => <SocialExperience
    openComposer={false}
    onComposerClose={closeComposer}
    onRequestAuth={requestAuth}
    onRequestLive={() => go('Live')}
    onOpenProfile={userId => { go('Profil'); setProfileTargetId(userId) }}
    offlineOnly
  />

  const renderLive = () => <div className="page-content live-page"><div className="page-title"><div><span className="eyebrow">EN DIRECT</span><h1>Safari <em>Live</em></h1><p>Les directs de la communauté apparaîtront ici.</p></div><button className="btn-outline" disabled title="Le service vidéo n’est pas encore configuré"><Radio size={18}/> Démarrer un direct</button></div><section className="live-empty-state"><span className="live-empty-icon"><Radio size={26}/></span><h2>Aucun direct pour le moment</h2><p>La diffusion en direct sera activée après le choix et la configuration d’un fournisseur vidéo. En attendant, vous pouvez parcourir les publications vidéo.</p><button className="btn-gold" onClick={() => go('Social')}>Voir le fil vidéo</button></section><div className="info-banner"><Radio/><div><b>Pourquoi le Live a besoin d’un service dédié</b><p>Il faut transmettre la vidéo en temps réel avec un serveur de diffusion, des jetons d’accès temporaires et une configuration sécurisée. Aucun direct fictif n’est affiché.</p></div></div></div>

  const renderMovies = (series = false) => <div className="page-content"><div className="page-title"><div><span className="eyebrow">SAFARI ENTERTAINMENT</span><h1>{series ? 'Les grandes ' : 'Tous les '}<em>{series ? 'séries' : 'films'}</em></h1><p>Une sélection pensée pour vos moments de divertissement.</p></div><div className="filter-chip"><span>Catégorie</span><select><option>Tous les genres</option><option>Action</option><option>Drame</option><option>Comédie</option></select></div></div><div className="catalog-grid">{(series ? movies.filter(m => m.year === 'Série') : movies).map(posterCard)}</div></div>

  const renderAdmin = () => authLoading
    ? <div className="page-content"><div className="empty-state"><p>Vérification du compte…</p></div></div>
    : !isAdmin
    ? <div className="page-content"><div className="empty-state"><ShieldCheck size={36}/><h2>Accès réservé à l’administrateur</h2><p>{session ? 'Le compte connecté ne possède pas le rôle administrateur.' : 'Connectez-vous avec le compte administrateur vérifié.'}</p>{!session && <button className="btn-gold" onClick={requestAuth}><LogIn size={17}/> Connexion</button>}{authError && <p className="form-error">{authError}</p>}</div></div>
    : <AdminCenter/>

  const content = () => {
    if (selectedMovie) return <div className="detail-view"><button className="back-link" onClick={()=>setSelectedMovie(null)}><ArrowLeft size={17}/> Retour</button><div className="detail-hero"><img src={selectedMovie.image}/><div className="detail-copy"><span className="eyebrow">SAFARI CINÉMA</span><h1>{selectedMovie.title}</h1><p>{selectedMovie.genre} · {selectedMovie.year} · ★ {selectedMovie.rating}</p><p>{selectedMovie.description}</p><button className="btn-gold" onClick={()=>toast('Le lecteur sera connecté au service vidéo après intégration.')}><Play fill="currentColor" size={17}/> Regarder</button></div></div></div>
    if (page==='Accueil') return renderHome()
    if (page==='Social') return renderSocial()
    if (page==='Notifications') return <NotificationsExperience onRequestAuth={requestAuth}/>
    if (page==='Favoris') return renderSocial({ showFavorites: true })
    if (page==='Téléchargements') return renderDownloads()
    if (page==='Messages') return <InboxExperience onRequestAuth={requestAuth}/>
    if (page==='Live') return renderLive()
    if (page==='Films') return renderMovies(false)
    if (page==='Séries') return renderMovies(true)
    if (page==='Administration') return renderAdmin()
    if (page==='Historique') return <div className="page-content"><div className="page-title"><div><span className="eyebrow">REPRENDRE LA LECTURE</span><h1>Mon <em>historique</em></h1></div></div><div className="empty-state"><Clock3 size={36}/><h2>Aucune lecture récente</h2><p>Les contenus regardés apparaîtront ici lorsque le lecteur sera connecté.</p></div></div>
    if (page==='Abonnements') return <SubscriptionExperience onRequestAuth={requestAuth}/>
    if (page==='Profil') return <ProfileExperience onRequestAuth={requestAuth} onOpenFavorites={() => go('Favoris')} profileId={profileTargetId}/>
    return renderHome()
  }

  return <div className="app-shell">
    <header className="topbar"><button className="mobile-menu icon-btn" aria-label={mobileMenu ? 'Fermer le menu' : 'Ouvrir le menu'} aria-expanded={mobileMenu} onClick={()=>setMobileMenu(!mobileMenu)}>{mobileMenu?<X/>:<Menu/>}</button><button className="brand-button" onClick={()=>go('Social')}><Brand/></button><nav className="top-nav">{nav.map(n=>{const I=n.icon;return <button key={n.label} className={page===n.label?'active':''} onClick={()=>go(n.label)}><I size={18}/><span>{n.label}</span>{n.label==='Live'&&<i className="live-dot"/>}</button>})}</nav><div className="top-tools">{searchOpen?<div className="search-box"><Search size={17}/><input autoFocus placeholder="Rechercher créateurs et publications..." value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={event=>{if(event.key==='Escape'){setSearchOpen(false);setQuery('')}}}/><button onClick={()=>{setSearchOpen(false);setQuery('')}} aria-label="Fermer la recherche"><X size={15}/></button>{searchTerm.length >= 2 && <div className="search-dropdown" role="listbox" aria-label="Résultats de recherche">{searchLoading ? <p className="search-status">Recherche en cours…</p> : searchError ? <p className="search-status search-error">{searchError}</p> : searchProfiles.length || searchPosts.length ? <>{searchProfiles.length > 0 && <section><small>CRÉATEURS</small>{searchProfiles.map(profile=><button key={profile.id} role="option" onClick={()=>openSearchProfile(profile)}><UserRound size={16}/><span><b>{profile.display_name}</b><small>@{profile.username ?? 'membre'}</small></span></button>)}</section>}{searchPosts.length > 0 && <section><small>PUBLICATIONS</small>{searchPosts.map(post=><button key={post.id} role="option" onClick={()=>openSearchPost(post)}><Play size={16}/><span><b>{post.caption || (post.media_kind === 'video' ? 'Vidéo' : 'Photo')}</b><small>{post.profile?.display_name ?? 'Créateur'} · {post.media_kind === 'video' ? 'Vidéo' : 'Photo'}</small></span></button>)}</section>}</> : <p className="search-status">Aucun créateur ou publication trouvé.</p>}</div>}</div>:<button className="icon-btn" onClick={()=>setSearchOpen(true)} aria-label="Rechercher"><Search/></button>}<button className={`icon-btn notification-btn ${notificationError?'has-notification-error':''}`} onClick={()=>go('Notifications')} aria-label={notificationError?'Notifications (connexion indisponible)':'Notifications'} title={notificationError?'Impossible de charger les notifications':'Notifications'}><Bell/>{notificationCount > 0 && <i>{notificationCount > 99 ? '99+' : notificationCount}</i>}</button>{authLoading ? <span className="auth-loading" aria-label="Chargement de session"/> : session ? <div className="account-control"><button className="top-avatar" title="Compte et déconnexion" aria-label="Ouvrir le menu du compte" aria-expanded={accountMenuOpen} onClick={()=>{setAccountMenuOpen(value=>!value);setAccountError('')}}>{session.user.email?.slice(0, 1).toUpperCase() ?? 'U'}</button>{accountMenuOpen && <div className="account-menu" role="menu"><div className="account-menu-identity"><b>{session.user.user_metadata?.display_name || session.user.email || 'Compte SAFARI MAX'}</b><small>{session.user.email}</small>{isAdmin && <span className="account-admin-badge"><ShieldCheck size={13}/> Administrateur</span>}</div><button role="menuitem" onClick={()=>{setAccountMenuOpen(false);go('Profil')}}><UserRound size={16}/>Mon profil</button><button role="menuitem" onClick={()=>{void handleSignOut()}}><LogOut size={16}/>Se déconnecter / changer de compte</button>{accountError && <p className="form-error" role="alert">{accountError}</p>}</div>}</div> : <button className="icon-btn" onClick={requestAuth} aria-label="Connexion"><LogIn/></button>}</div></header>
    {mobileMenu && <button className="nav-backdrop" aria-label="Fermer le menu" onClick={()=>setMobileMenu(false)}/>}
    <aside className={`sidebar ${mobileMenu?'open':''}`}><div className="side-main">{nav.map(n=>{const I=n.icon;return <button key={n.label} className={page===n.label?'active':''} onClick={()=>go(n.label)}><I size={19}/>{n.label}</button>})}</div><div className="side-label">MA BIBLIOTHÈQUE</div>{sideNav.filter(n => n.label !== 'Administration' || isAdmin).map(n=>{const I=n.icon;return <button className={page===n.label?'active':''} key={n.label} onClick={()=>go(n.label)}><I size={18}/>{n.label}</button>})}<div className="sidebar-bottom"><div className="premium-mini"><Crown size={20}/><b>Safari Premium</b><small>Le divertissement sans limite.</small><button onClick={()=>go('Abonnements')}>Découvrir <ChevronRight size={14}/></button></div><small>SAFARI MAX © 2026</small></div></aside>
    <main className="main-area">{content()}</main>
    <nav className="mobile-bottom">{[{label:'Accueil',page:'Accueil' as Page,icon:Home},{label:'Amis',page:'Social' as Page,icon:Users},{label:'Publier',page:'Social' as Page,icon:Plus},{label:'Inbox',page:'Messages' as Page,icon:MessageCircle},{label:'Profil',page:'Profil' as Page,icon:UserRound}].map(n=>{const I=n.icon;return <button key={n.label} className={page===n.page?'active':''} onClick={()=>n.label==='Publier'?(setPage('Social'),setShowUpload(true)):go(n.page)}><I size={20}/><small>{n.label}</small></button>})}</nav>
    {notice&&<div className="toast"><Check size={17}/>{notice}</div>}
    <AuthDialog open={authOpen} onClose={() => setAuthOpen(false)}/>
  </div>
}

export default App
