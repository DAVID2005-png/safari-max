import { useCallback, useEffect, useState } from 'react'
import { Bell, Heart, MessageCircle, Repeat2, UserPlus } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { supabase } from '../lib/supabase'
import { getUserFacingError } from '../lib/userFacingError'

type NotificationRow = {
  id: string
  actor_id: string
  notification_type: 'like' | 'comment' | 'follow' | 'repost'
  post_id: string | null
  created_at: string
  read_at: string | null
}

type ActorProfile = {
  id: string
  display_name: string
  username: string | null
}

type PostCaption = { id: string; caption: string }

const notificationCopy = {
  like: { Icon: Heart, verb: 'a aimé votre publication' },
  comment: { Icon: MessageCircle, verb: 'a commenté votre publication' },
  follow: { Icon: UserPlus, verb: 'a commencé à vous suivre' },
  repost: { Icon: Repeat2, verb: 'a republié votre publication' },
}

export function NotificationsExperience({ onRequestAuth }: { onRequestAuth: () => void }) {
  const { session } = useAuth()
  const [notifications, setNotifications] = useState<NotificationRow[]>([])
  const [actors, setActors] = useState<Map<string, ActorProfile>>(new Map())
  const [captions, setCaptions] = useState<Map<string, string>>(new Map())
  const [loading, setLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')

  const loadNotifications = useCallback(async () => {
    if (!session?.user.id) {
      setNotifications([])
      setActors(new Map())
      setCaptions(new Map())
      setLoading(false)
      return
    }

    setErrorMessage('')
    const { data, error } = await supabase
      .from('user_notifications')
      .select('id, actor_id, notification_type, post_id, created_at, read_at')
      .eq('recipient_id', session.user.id)
      .order('created_at', { ascending: false })
      .limit(50)
      .returns<NotificationRow[]>()

    if (error) {
      console.error('[SAFARI MAX] Impossible de charger les notifications.', error)
      setErrorMessage(`Chargement des notifications impossible : ${getUserFacingError(error)}`)
      setLoading(false)
      return
    }

    const rows = data ?? []
    const actorIds = [...new Set(rows.map(row => row.actor_id))]
    const postIds = [...new Set(rows.flatMap(row => row.post_id ? [row.post_id] : []))]
    const [actorResult, postResult] = await Promise.all([
      actorIds.length
        ? supabase.from('profiles').select('id, display_name, username').in('id', actorIds).returns<ActorProfile[]>()
        : Promise.resolve({ data: [], error: null }),
      postIds.length
        ? supabase.from('posts').select('id, caption').in('id', postIds).returns<PostCaption[]>()
        : Promise.resolve({ data: [], error: null }),
    ])

    if (actorResult.error || postResult.error) {
      const detailError = actorResult.error ?? postResult.error
      console.error('[SAFARI MAX] Impossible de charger les détails des notifications.', detailError)
      setErrorMessage(`Chargement des détails impossible : ${getUserFacingError(detailError)}`)
      setLoading(false)
      return
    }

    setNotifications(rows)
    setActors(new Map((actorResult.data ?? []).map(actor => [actor.id, actor])))
    setCaptions(new Map((postResult.data ?? []).map(post => [post.id, post.caption])))
    setLoading(false)
  }, [session?.user.id])

  useEffect(() => {
    setLoading(true)
    void loadNotifications()
  }, [loadNotifications])

  useEffect(() => {
    if (!session?.user.id) return
    const channel = supabase
      .channel(`notifications-${session.user.id}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'user_notifications',
        filter: `recipient_id=eq.${session.user.id}`,
      }, () => { void loadNotifications() })
      .subscribe(status => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setErrorMessage('La connexion temps réel aux notifications est indisponible. Réessayez dans un instant.')
        }
      })
    return () => { void supabase.removeChannel(channel) }
  }, [loadNotifications, session?.user.id])

  const markAsRead = async (notification: NotificationRow) => {
    if (notification.read_at || !session) return
    const readAt = new Date().toISOString()
    const { error } = await supabase.from('user_notifications')
      .update({ read_at: readAt })
      .eq('id', notification.id)
      .eq('recipient_id', session.user.id)
    if (error) {
      console.error('[SAFARI MAX] Impossible de marquer une notification comme lue.', error)
      setErrorMessage(`Impossible de marquer cette notification comme lue : ${getUserFacingError(error)}`)
      return
    }
    setNotifications(current => current.map(item => item.id === notification.id ? { ...item, read_at: readAt } : item))
  }

  if (!session) {
    return <div className="page-content"><div className="empty-state"><Bell size={36}/><h2>Vos notifications</h2><p>Connectez-vous pour recevoir les actualités de votre communauté.</p><button className="btn-gold" onClick={onRequestAuth}>Se connecter</button></div></div>
  }

  return (
    <div className="page-content notifications-page">
      <div className="page-title"><div><span className="eyebrow">VOTRE COMMUNAUTÉ</span><h1>Notifications</h1><p>Likes, commentaires, republications et nouveaux abonnés.</p></div></div>
      {errorMessage && <p className="social-alert" role="alert">{errorMessage}</p>}
      {loading
        ? <div className="empty-state"><p>Chargement des notifications…</p></div>
        : notifications.length === 0
          ? <div className="empty-state"><Bell size={34}/><h2>Rien de nouveau</h2><p>Les interactions avec vos publications apparaîtront ici.</p></div>
          : <div className="notification-list">{notifications.map(notification => {
            const details = notificationCopy[notification.notification_type]
            const Icon = details.Icon
            const actor = actors.get(notification.actor_id)
            return <article className={`notification-item ${notification.read_at ? '' : 'unread'}`} key={notification.id}>
              <span className="notification-icon"><Icon size={18}/></span>
              <div className="notification-copy">
                <p><b>{actor?.display_name ?? 'Un membre'}</b> {details.verb}</p>
                {notification.post_id && captions.get(notification.post_id) && <small>{captions.get(notification.post_id)}</small>}
                <time dateTime={notification.created_at}>{new Date(notification.created_at).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })}</time>
              </div>
              {!notification.read_at && <button className="btn-outline notification-read" onClick={() => { void markAsRead(notification) }}>Marquer comme lu</button>}
              <i className="notification-unread-dot" aria-label={notification.read_at ? undefined : 'Non lue'}/>
            </article>
          })}</div>}
    </div>
  )
}
