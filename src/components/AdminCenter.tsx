import { useCallback, useEffect, useState } from 'react'
import { Check, Eye, ShieldAlert, Users, Video, X } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { supabase } from '../lib/supabase'
import { getUserFacingError } from '../lib/userFacingError'

type AdminProfile = {
  id: string
  username: string | null
  display_name: string
  account_status: 'active' | 'suspended' | 'deleted'
  created_at: string
}

type AdminActivity = {
  user_id: string
  last_seen_at: string
}

type AdminPost = {
  id: string
  user_id: string
  caption: string
  media_path: string
  status: 'published' | 'hidden' | 'removed'
  media_kind: 'video' | 'image'
  created_at: string
  profile: Pick<AdminProfile, 'username' | 'display_name'> | null
}

type AdminReport = {
  id: string
  reason: string
  status: 'pending' | 'reviewed' | 'dismissed'
  created_at: string
  reporter_id: string
  post_id: string | null
  reported_user_id: string | null
  reporter: Pick<AdminProfile, 'username' | 'display_name'> | null
  reported: Pick<AdminProfile, 'username' | 'display_name'> | null
  post: Pick<AdminPost, 'id' | 'caption' | 'status'> | null
}

type Counts = { users: number; posts: number; reports: number; online: number }
type AdminTab = 'Vue générale' | 'Signalements' | 'Publications' | 'Utilisateurs'

export function AdminCenter() {
  const { isAdmin } = useAuth()
  const [tab, setTab] = useState<AdminTab>('Vue générale')
  const [profiles, setProfiles] = useState<AdminProfile[]>([])
  const [activity, setActivity] = useState<AdminActivity[]>([])
  const [posts, setPosts] = useState<AdminPost[]>([])
  const [reports, setReports] = useState<AdminReport[]>([])
  const [counts, setCounts] = useState<Counts>({ users: 0, posts: 0, reports: 0, online: 0 })
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [clock, setClock] = useState(Date.now())

  const loadData = useCallback(async () => {
    if (!isAdmin) return
    setErrorMessage('')
    const [profileResult, onlineResult, postResult, reportResult, userCountResult, postCountResult, reportCountResult] = await Promise.all([
      supabase.from('profiles').select('id, username, display_name, account_status, created_at').order('created_at', { ascending: false }).limit(50).returns<AdminProfile[]>(),
      supabase.from('user_activity').select('user_id', { count: 'exact', head: true }).gte('last_seen_at', new Date(Date.now() - 3 * 60 * 1000).toISOString()),
      supabase.from('posts').select('id, user_id, caption, media_path, status, media_kind, created_at, profile:profiles!posts_user_id_fkey(username, display_name)').order('created_at', { ascending: false }).limit(50).returns<AdminPost[]>(),
      supabase.from('moderation_reports').select('id, reason, status, created_at, reporter_id, post_id, reported_user_id, reporter:profiles!moderation_reports_reporter_id_fkey(username, display_name), reported:profiles!moderation_reports_reported_user_id_fkey(username, display_name), post:posts!moderation_reports_post_id_fkey(id, caption, status)').order('created_at', { ascending: false }).limit(50).returns<AdminReport[]>(),
      supabase.from('profiles').select('id', { count: 'exact', head: true }),
      supabase.from('posts').select('id', { count: 'exact', head: true }),
      supabase.from('moderation_reports').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    ])
    const firstError = profileResult.error ?? onlineResult.error ?? postResult.error ?? reportResult.error ?? userCountResult.error ?? postCountResult.error ?? reportCountResult.error
    if (firstError) {
      console.error('[SAFARI MAX] Impossible de charger le centre de modération.', firstError)
      setErrorMessage(`Chargement de l’administration impossible : ${getUserFacingError(firstError)}`)
      setLoading(false)
      return
    }

    const profileData = profileResult.data ?? []
    const profileIds = profileData.map(profile => profile.id)
    let activityRows: AdminActivity[] = []
    if (profileIds.length > 0) {
      const activityResult = await supabase
        .from('user_activity')
        .select('user_id, last_seen_at')
        .in('user_id', profileIds)
        .returns<AdminActivity[]>()
      if (activityResult.error) {
        console.error('[SAFARI MAX] Impossible de charger la présence des comptes.', activityResult.error)
        setErrorMessage(`Chargement de la présence impossible : ${getUserFacingError(activityResult.error)}`)
        setLoading(false)
        return
      }
      activityRows = activityResult.data ?? []
    }

    setProfiles(profileData)
    setActivity(activityRows)
    setPosts(postResult.data ?? [])
    setReports(reportResult.data ?? [])
    setCounts({
      users: userCountResult.count ?? 0,
      posts: postCountResult.count ?? 0,
      reports: reportCountResult.count ?? 0,
      online: onlineResult.count ?? 0,
    })
    setLoading(false)
  }, [isAdmin])

  useEffect(() => {
    const clockTimer = window.setInterval(() => setClock(Date.now()), 15000)
    void loadData()
    const channel = supabase
      .channel('safari-admin-center')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () => { void loadData() })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'user_activity' }, () => { void loadData() })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'posts' }, () => { void loadData() })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'moderation_reports' }, () => { void loadData() })
      .subscribe()
    return () => {
      window.clearInterval(clockTimer)
      void supabase.removeChannel(channel)
    }
  }, [loadData])

  const activityByUser = new Map(activity.map(row => [row.user_id, row.last_seen_at]))

  const setAccountStatus = async (profile: AdminProfile) => {
    const nextStatus = profile.account_status === 'suspended' ? 'active' : 'suspended'
    const reason = window.prompt(nextStatus === 'suspended' ? 'Motif de suspension :' : 'Motif de réactivation :')
    if (!reason?.trim()) return
    setBusyId(profile.id)
    setErrorMessage('')
    const { error } = await supabase.rpc('admin_set_account_status', {
      target_user_id: profile.id,
      next_status: nextStatus,
      action_reason: reason.trim(),
    })
    if (error) {
      console.error('[SAFARI MAX] Impossible de modifier le statut du compte.', error)
      setErrorMessage(`Action sur le compte impossible : ${getUserFacingError(error)}`)
    }
    else await loadData()
    setBusyId('')
  }

  const moderatePost = async (post: AdminPost, nextStatus: 'hidden' | 'removed' | 'published') => {
    const reason = window.prompt(`Motif pour ${nextStatus === 'published' ? 'restaurer' : nextStatus === 'hidden' ? 'masquer' : 'retirer'} cette publication :`)
    if (!reason?.trim()) return
    setBusyId(post.id)
    setErrorMessage('')
    const { error } = await supabase.rpc('admin_moderate_post', {
      target_post_id: post.id,
      next_status: nextStatus,
      action_reason: reason.trim(),
    })
    if (error) {
      console.error('[SAFARI MAX] Impossible de modérer la publication.', error)
      setErrorMessage(`Modération impossible : ${getUserFacingError(error)}`)
    }
    else {
      if (nextStatus === 'removed') {
        const { error: storageError } = await supabase.storage.from('social-media').remove([post.media_path])
        if (storageError) {
          console.error('[SAFARI MAX] Impossible de supprimer le média modéré.', storageError)
          setErrorMessage(`Publication retirée du fil, mais suppression du média impossible : ${getUserFacingError(storageError)}`)
        }
      }
      await loadData()
    }
    setBusyId('')
  }

  const resolveReport = async (report: AdminReport, status: 'reviewed' | 'dismissed') => {
    setBusyId(report.id)
    setErrorMessage('')
    const resolution = status === 'reviewed' ? 'Examiné par la modération.' : 'Signalement examiné et classé.'
    const { error } = await supabase
      .from('moderation_reports')
      .update({ status, resolution, resolved_at: new Date().toISOString() })
      .eq('id', report.id)
    if (error) {
      console.error('[SAFARI MAX] Impossible de mettre à jour le signalement.', error)
      setErrorMessage(`Mise à jour du signalement impossible : ${getUserFacingError(error)}`)
    }
    else await loadData()
    setBusyId('')
  }

  const tabs: AdminTab[] = ['Vue générale', 'Signalements', 'Publications', 'Utilisateurs']

  return (
    <div className="page-content admin-page">
      <div className="page-title">
        <div><span className="eyebrow">ESPACE SÉCURISÉ</span><h1>Centre de <em>contrôle</em></h1><p>Données et actions protégées par les rôles et politiques Supabase.</p></div>
        <span className="admin-status"><ShieldAlert size={16}/> Administrateur</span>
      </div>
      <div className="admin-tabs">{tabs.map(item => <button className={tab === item ? 'active' : ''} onClick={() => setTab(item)} key={item}>{item}</button>)}</div>
      {errorMessage && <p className="social-alert" role="alert">{errorMessage}</p>}
      {loading ? <div className="empty-state"><p>Chargement des données d’administration…</p></div> : <>
        <div className="stats-grid">
          <div className="stat-card"><Users className="stat-icon"/><small>Comptes</small><strong>{counts.users}</strong></div>
          <div className="stat-card"><Video className="stat-icon"/><small>Publications</small><strong>{counts.posts}</strong></div>
          <div className="stat-card"><ShieldAlert className="stat-icon"/><small>Signalements en attente</small><strong>{counts.reports}</strong></div>
          <div className="stat-card"><Eye className="stat-icon"/><small>Actifs (3 dernières min)</small><strong>{counts.online}</strong></div>
        </div>
        {(tab === 'Vue générale' || tab === 'Signalements') && <section className="admin-panel">
          <div className="section-head"><h2><ShieldAlert size={18}/>Signalements récents</h2></div>
          {reports.length === 0 ? <p className="admin-empty">Aucun signalement.</p> : <div className="admin-record-list">{reports.map(report => (
            <article className="admin-record" key={report.id}>
              <div><b>{report.reason}</b><p>Par {report.reporter?.display_name ?? report.reporter_id} · {report.created_at ? new Date(report.created_at).toLocaleString() : ''}</p>
                <small>{report.post ? `Publication : ${report.post.caption || report.post.id}` : `Compte signalé : ${report.reported?.display_name ?? report.reported_user_id ?? 'inconnu'}`}</small>
                <span className={report.status === 'pending' ? 'tag-warning' : 'tag-ok'}>{report.status}</span>
              </div>
              {report.status === 'pending' && <div className="admin-record-actions">
                <button className="btn-outline" disabled={busyId === report.id} onClick={() => { void resolveReport(report, 'reviewed') }}><Check size={15}/>Examiner</button>
                <button className="icon-btn" title="Classer sans suite" disabled={busyId === report.id} onClick={() => { void resolveReport(report, 'dismissed') }}><X size={17}/></button>
              </div>}
            </article>
          ))}</div>}
        </section>}
        {(tab === 'Vue générale' || tab === 'Publications') && <section className="admin-panel">
          <div className="section-head"><h2><Video size={18}/>Publications récentes</h2></div>
          <div className="admin-record-list">{posts.map(post => <article className="admin-record" key={post.id}>
            <div><b>{post.profile?.display_name ?? post.user_id}</b><p>{post.caption || 'Sans description'} · {post.media_kind} · {new Date(post.created_at).toLocaleString()}</p><span className={post.status === 'published' ? 'tag-ok' : 'tag-warning'}>{post.status}</span></div>
            <div className="admin-record-actions">
              {post.status === 'published' ? <button className="icon-btn" title="Masquer" disabled={busyId === post.id} onClick={() => { void moderatePost(post, 'hidden') }}><Eye size={17}/></button> : <button className="btn-outline" disabled={busyId === post.id} onClick={() => { void moderatePost(post, 'published') }}>Restaurer</button>}
              {post.status !== 'removed' && <button className="icon-btn danger-action" title="Retirer définitivement du fil" disabled={busyId === post.id} onClick={() => { void moderatePost(post, 'removed') }}><X size={17}/></button>}
            </div>
          </article>)}</div>
        </section>}
        {(tab === 'Vue générale' || tab === 'Utilisateurs') && <section className="admin-panel">
          <div className="section-head"><h2><Users size={18}/>Comptes récents</h2></div>
          <div className="admin-record-list">{profiles.map(profile => <article className="admin-record" key={profile.id}>
            <div><b>{profile.display_name} {profile.username ? `@${profile.username}` : ''}</b><p>{profile.id} · Inscrit le {new Date(profile.created_at).toLocaleDateString()}</p>{(() => {
              const lastSeen = activityByUser.get(profile.id)
              const isOnline = lastSeen ? clock - new Date(lastSeen).getTime() < 3 * 60 * 1000 : false
              return <span className={isOnline ? 'tag-ok' : 'tag-warning'}>{isOnline ? 'En ligne' : lastSeen ? `Vu le ${new Date(lastSeen).toLocaleString()}` : 'Jamais connecté'}</span>
            })()}<span className={profile.account_status === 'active' ? 'tag-ok' : 'tag-warning'}>{profile.account_status}</span></div>
            {profile.account_status !== 'deleted' && <button className={profile.account_status === 'suspended' ? 'btn-outline' : 'btn-danger'} disabled={busyId === profile.id} onClick={() => { void setAccountStatus(profile) }}>{profile.account_status === 'suspended' ? 'Réactiver' : 'Suspendre'}</button>}
          </article>)}</div>
        </section>}
      </>}
    </div>
  )
}
