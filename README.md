# SAFARI MAX — Interface PWA

Prototype frontend responsive de SAFARI MAX, réalisé avec React, TypeScript et Vite.

## Prérequis
- Node.js 20 ou supérieur
- npm

## Installation
```bash
npm install
npm run dev
```
Ouvrir l'adresse affichée par Vite (généralement http://localhost:5173).

## Configuration Supabase

La configuration cliente est lue depuis `.env.local` (voir `.env.example`). La clé
`sb_publishable_...` peut être utilisée dans le navigateur ; ne jamais ajouter une clé
`service_role` ou un mot de passe dans le frontend ou dans une migration SQL.

Exécutez les migrations dans l'ordre, chacune une seule fois, depuis **SQL Editor** :

1. `supabase/migrations/20261124181000_social_security_storage.sql`
2. `supabase/migrations/20261124182500_inbox_presence_upgrade.sql`
3. `supabase/migrations/20261125100000_creator_social_engagement.sql`
4. `supabase/migrations/20261125110000_social_feed_features.sql`

Si la première migration est déjà passée, ne la relancez pas : lancez seulement les
migrations ultérieures qui manquent. La deuxième ajoute la messagerie vocale et la
présence privée. La troisième ajoute les favoris de publications, les notifications,
les sons téléversés et leurs règles RLS. La quatrième ajoute les commentaires vocaux,
les compteurs de vues et répare la règle d’insertion des J’aime. Si les trois premières
migrations ont déjà été exécutées, lancez uniquement la quatrième dans l’Éditeur SQL.
Sans les migrations correspondantes, ces fonctions ne peuvent pas accéder à leurs
tables Supabase.
Les compteurs commencent après l’installation : seules les vues d’utilisateurs connectés
et actifs sont comptées, une fois par personne et par publication, sans compter les
vues du propriétaire. La lecture publique du fil reste disponible sans compte.
Une clé publishable et l'endpoint REST ne peuvent pas exécuter du DDL.

Si une publication affiche `"exp" claim timestamp check failed`, le service rejette la
date d'expiration du jeton de session. L'application tente désormais de renouveler ce
jeton une fois puis de reprendre l'opération. Si l'erreur persiste, déconnectez-vous,
reconnectez-vous et vérifiez que l'URL et la clé publishable de `.env.local` pointent
bien vers le même projet Supabase. Ne copiez jamais un jeton de session dans une
conversation.

Si `Publication impossible : permission denied for table posts` apparaît après avoir
déjà exécuté la troisième migration, ne relancez pas tout le fichier (ses politiques
ne sont pas prévues pour être recréées). Dans **SQL Editor**, exécutez uniquement :

```sql
grant insert (sound_path) on public.posts to authenticated;
```

Le droit porte seulement sur la nouvelle colonne audio ; la politique RLS de publication
et la contrainte du chemin de stockage continuent de s'appliquer.

La migration active les politiques RLS, crée les profils, publications, interactions
sociales et outils de modération, puis configure les buckets publics `social-media`
et `avatars`. Les envois sont limités au dossier de l'utilisateur authentifié.
Créez le compte `safarimax@gmail.com` dans **Authentication → Users**. La base lui
attribue le rôle admin lorsque son adresse est confirmée : aucun UUID n'est à copier ni
à placer dans le SQL. Définissez son mot de passe dans la gestion des comptes, jamais
dans le SQL. Pour autoriser les inscriptions par e-mail sans étape de confirmation,
ouvrez **Authentication → Sign In / Providers → Email** (en français :
**Authentification → Méthodes de connexion → E-mail**) et désactivez **Confirm email /
Confirmer l’adresse e-mail**. C'est un choix de sécurité : les comptes inscrits
n'auront plus à prouver qu'ils contrôlent leur adresse e-mail. Si la confirmation reste
activée, l'application ne peut pas la contourner. La
suspension bloque les écritures sociales mais ne révoque pas une session Auth ; la
suppression permanente d'un compte devra passer par une fonction serveur protégée
utilisant `service_role`.
Si vous souhaitez confirmer explicitement le rôle avec l'UUID du compte, après avoir
créé et confirmé ce compte et exécuté la migration, collez cette requête dans **SQL
Editor**. Elle ne donne le rôle admin que si cet UUID appartient bien à
`safarimax@gmail.com` :

```sql
insert into public.user_roles (user_id, role)
select id, 'admin'
from auth.users
where id = '3137f8b3-20af-4403-9cf6-d6a75710a407'::uuid
  and lower(email) = 'safarimax@gmail.com'
  and email_confirmed_at is not null
on conflict (user_id, role) do nothing;
```

Le trigger de la migration attribue déjà ce rôle automatiquement. Si la requête
n'insère aucune ligne, vérifiez dans **Authentication → Users** que l'UUID et l'adresse
e-mail correspondent et que l'adresse est confirmée. Ne modifiez pas les règles RLS
pour contourner cette vérification.

#### Vérifier la confirmation de l'adresse

1. Dans le tableau de bord Supabase, sélectionnez le projet SAFARI MAX.
2. Dans le menu de gauche, ouvrez **Authentication** (Authentification), puis
   **Users** (Utilisateurs).
3. Recherchez l'adresse exacte et cliquez sur sa ligne. Selon la version du tableau de
   bord, le détail peut afficher **E-mail confirmé** ou **Confirmé le** (parfois en
   anglais **Email confirmed** ou **Confirmed at**). Si vous ne voyez pas ce champ,
   ne devinez pas : vérifiez-le dans l'**Éditeur SQL** avec la requête en lecture seule
   ci-dessous.

Pour ouvrir l'éditeur : menu de gauche **Éditeur SQL** → **Nouvelle requête** → collez la
requête → **Exécuter**.

```sql
select
  email,
  email_confirmed_at,
  confirmed_at,
  raw_app_meta_data ->> 'provider' as provider
from auth.users
where lower(email) = lower('safarimax@gmail.com');
```

Si `email_confirmed_at` contient une date, l'adresse est confirmée. Si la valeur est
`NULL`, elle ne l'est pas. Si aucune ligne ne sort, l'adresse n'existe pas dans ce
projet ou elle a été saisie différemment. Cette requête ne change rien. Ne modifiez pas
directement `auth.users` pour forcer une confirmation.

### Connexion avec Google

L'erreur `Unsupported provider: provider is not enabled` signifie que Google n'est pas
encore activé dans Supabase. Il faut configurer les deux tableaux de bord suivants.

**A. Copier l'URL de rappel Supabase**

1. Ouvrez directement la [page Google du projet SAFARI MAX](https://supabase.com/dashboard/project/mcdzvbeustybxcpwudaq/auth/providers?provider=Google).
   Si vous naviguez par le menu : **Authentification → Fournisseurs de connexion → Google**.
   Si le tableau de bord n'est pas traduit, les mêmes menus s'appellent
   **Authentication → Sign In / Providers → Google**. Vérifiez le nom du projet en haut.
2. Cliquez sur **Google**. Copiez l'URL appelée **Callback URL** / **URL de rappel**.
   Pour ce projet, elle doit être :
   `https://mcdzvbeustybxcpwudaq.supabase.co/auth/v1/callback`

**B. Créer le client OAuth dans Google Cloud**

1. Ouvrez [Google Cloud Console](https://console.cloud.google.com/) et connectez-vous
   au compte Google qui gérera l'application.
2. En haut de la page, cliquez sur le sélecteur de projet. Choisissez un projet existant
   ou cliquez sur **Nouveau projet**; nommez-le par exemple `SAFARI MAX`.
3. Ouvrez [Google Auth Platform](https://console.cloud.google.com/auth/overview). Si
   Google affiche **Commencer** (ou **Get started**), cliquez dessus.
4. Dans **Branding / Image de marque**, renseignez le nom de l'application (`SAFARI MAX`),
   l'adresse d'assistance et l'adresse e-mail de contact, puis enregistrez.
5. Dans **Audience**, choisissez **Externe** pour autoriser des comptes Gmail personnels.
   Si l'application est en mode **Test**, ajoutez votre adresse Gmail dans **Utilisateurs
   test**, puis enregistrez. Sans cela, Google peut refuser les autres comptes.
6. Dans **Accès aux données** (ou **Data Access**), vérifiez les autorisations `openid`,
   `email` et `profile`. Ajoutez `openid` si cette autorisation n'apparaît pas.
7. Ouvrez [Clients → Créer un client](https://console.cloud.google.com/auth/clients/create).
   Pour **Type d'application**, choisissez **Application Web**.
8. Donnez un nom au client, par exemple `SAFARI MAX - Web`.
9. Dans **Origines JavaScript autorisées**, ajoutez les deux lignes suivantes :
   `http://127.0.0.1:5173` et `http://localhost:5173`.
10. Dans **URI de redirection autorisés**, collez l'URL de rappel copiée à l'étape A.
   C'est l'adresse `https://…supabase.co/auth/v1/callback`, pas l'adresse locale
   `127.0.0.1`. Cliquez sur **Créer**.
11. Google affiche un **ID client** et un **Code secret du client**. Conservez cette page
    ouverte le temps de les copier dans Supabase. Ne les envoie à personne.

**C. Activer Google dans Supabase**

1. Retournez sur la [page Google du projet SAFARI MAX](https://supabase.com/dashboard/project/mcdzvbeustybxcpwudaq/auth/providers?provider=Google).
2. Activez **Activer la connexion avec Google** (parfois **Enable Sign in with Google**).
3. Collez l'**ID client** et le **Code secret du client** obtenus à l'étape B, puis
   cliquez sur **Enregistrer** (parfois **Save**).
4. Ouvrez la [Configuration des URL](https://supabase.com/dashboard/project/mcdzvbeustybxcpwudaq/auth/url-configuration).
   Si vous passez par le menu : **Authentification → Configuration des URL**
   (ou **Authentication → URL Configuration**). Dans **URL de redirection autorisées**
   (ou **Redirect URLs**), ajoutez
   `http://127.0.0.1:5173` et `http://localhost:5173`, puis enregistrez. Le bouton
   renvoie vers l'origine utilisée par l'application.
5. Rechargez `http://127.0.0.1:5173` et essayez **Continuer avec Google**. Pour un
   compte Gmail personnel, assurez-vous qu'il est dans la liste des **Utilisateurs
   test** tant que l'application Google est en mode test.

Le **Client Secret** Google doit rester dans le tableau de bord Supabase; ne le mettez
jamais dans `.env.local`, React, Git ou une conversation.

#### Après déploiement sur Vercel

Une connexion Google ne peut revenir que vers une adresse explicitement autorisée.
Après le premier déploiement :

1. Dans Vercel, ouvrez le projet → **Settings → Domains** et copiez le domaine de
   production exact, par exemple `https://safari-max.vercel.app`.
2. Dans Vercel → **Settings → Environment Variables**, définissez pour **Production**
   `VITE_SUPABASE_URL` et `VITE_SUPABASE_PUBLISHABLE_KEY` avec les mêmes valeurs que
   `.env.local`. Ne mettez jamais une clé `service_role` ici. Redéployez après tout
   changement de ces variables.
3. Dans Supabase → **Authentication → URL Configuration**, définissez **Site URL** avec
   le domaine Vercel, puis ajoutez-le à **Redirect URLs** sous la forme
   `https://safari-max.vercel.app/**`. Ajoutez aussi tout domaine personnalisé utilisé.
   Gardez les adresses locales séparément pour le développement.
4. Dans Google Cloud → **Clients** → votre client Web, ajoutez le domaine Vercel
   (`https://safari-max.vercel.app`) aux **Origines JavaScript autorisées**. L'URI de
   redirection autorisée reste l'URL de rappel Supabase
   `https://mcdzvbeustybxcpwudaq.supabase.co/auth/v1/callback` ; ce n'est pas le domaine
   Vercel.
5. Redéployez, ouvrez le domaine de production sur le téléphone et réessayez Google.

Les comptes et mots de passe sont partagés entre les appareils s'ils utilisent le même
projet Supabase. Une session, elle, est propre à chaque appareil : il faut se connecter
une fois sur le téléphone avec le même e-mail et mot de passe (ou le même compte Google).
Vérifiez que les variables Vercel pointent vers le même projet que le site local et que
l'adresse e-mail est confirmée si cette option est activée.

L'erreur « Invalid login credentials » du formulaire e-mail/mot de passe signifie
généralement que l'utilisateur n'existe pas dans ce projet Supabase, que le mot de passe
ne correspond pas, ou que vous essayez un mot de passe pour un compte créé avec Google.
Le SQL qui attribue le rôle admin ne crée ni l'utilisateur Auth ni son mot de passe.
Pour l'accès par mot de passe, vérifiez **Authentication → Users**, le bon projet, la
confirmation de l'adresse et le mot de passe; utilisez le lien « Mot de passe oublié ? »
si nécessaire. Pour un compte Google, utilisez le bouton Google.

La dernière activité est conservée séparément des profils publics et visible seulement
par le compte concerné et l'administrateur. Le statut « en ligne » est une approximation
basée sur un heartbeat de 60 secondes et un seuil de trois minutes.
Si un mot de passe a été partagé dans une conversation, remplacez-le immédiatement
par un secret unique et robuste dans Supabase Auth.

La limite de 500 Mo configurée pour les médias doit aussi être compatible avec les
limites de stockage et de téléversement du forfait Supabase. L'accès public aux
fichiers du bucket `social-media` est volontaire pour les publications publiques ;
n'y téléverser aucun document privé.

## Construire la version de production
```bash
npm run build
npm run preview
```
Le résultat de production est généré dans `dist/`.

## Fonctionnalités connectées à Supabase
- Accueil avec bannière, nouveautés, séries et accès au fil social réel
- Navigation Films, Séries, Social et Live
- Ouverture directe sur un fil réel « Pour vous », consultable sans compte ; un état vide est affiché tant que personne n'a publié
- Pages de détail de films
- Fil vertical avec chargement progressif et ordre « Pour vous » mélangé par visite
- J’aime et liste des personnes qui aiment, compteurs de vues uniques des membres connectés, republications, commentaires texte/vocaux avec réponses, abonnements, partages et signalements
- Profils publics avec bio, publications, republications et bouton d’abonnement
- Inscription/connexion, récupération de mot de passe, profil modifiable et avatar
- Publication d'images et de vidéos, import ou caméra (30 secondes, 60 secondes ou 10 minutes), pause/reprise et filtres visuels
- Visionneuse plein écran avec zoom et défilement vertical des publications, y compris les médias du profil
- Téléchargement local des publications pour lecture hors ligne dans le navigateur ; ouvrez l’application une fois avec connexion pour activer le service hors ligne, puis gardez le cache et le stockage du navigateur
- Messagerie privée texte/vocale avec accusés de lecture
- Modération des comptes et publications, signalements, présence approximative et dernière activité privée
- Profil, favoris persistants, notifications temps réel, historique et abonnements
- Centre de modération réservé au rôle admin
- Navigation responsive ordinateur / téléphone

## Intégrations encore nécessaires
- Le Live exige un compte chez un fournisseur vidéo (par exemple LiveKit ou Agora), un serveur ou une fonction Edge qui crée des jetons temporaires, la configuration HTTPS/ICE-TURN, les webhooks et le budget de diffusion. Ne mettez jamais la clé serveur du fournisseur dans le navigateur.
- Le formulaire conserve le titre/artiste du son, mais aucun catalogue musical ni mixage sous licence n'est connecté
- L'écran d'abonnement présente Visa/carte, Airtel Money, Orange Money, M-PESA et USDT en mode démonstration ; il ne collecte pas de données de paiement et ne débite rien.
- Pour les paiements réels, choisissez d'abord un prestataire agréé et disponible dans le pays d'exploitation, ouvrez un compte marchand et obtenez ses clés sandbox puis production. Visa exige un PSP/acquéreur compatible ; chaque opérateur Mobile Money a ses propres contrats/API ; USDT impose de choisir un réseau et un processeur/conservation, avec les règles de conformité associées.
- Le serveur devra créer chaque intention de paiement, rediriger vers la page sécurisée du prestataire, vérifier la signature des webhooks et n'activer l'abonnement qu'après confirmation serveur idempotente. Les secrets restent dans les secrets Supabase Edge Functions ou du backend, jamais dans React. Les tests sandbox valident le parcours mais ne prouvent pas qu'un paiement réel est disponible.
- suppression définitive des comptes via une fonction serveur protégée ;
- les autres images de démonstration sont chargées depuis Unsplash et nécessitent une connexion Internet.

Ces intégrations sont difficiles à rendre réellement opérationnelles sans les comptes et
contrats marchands : les APIs varient selon le pays, la monnaie, le réseau mobile et le
fournisseur, et les secrets, confirmations asynchrones, remboursements et vérifications
anti-fraude doivent être gérés côté serveur. Pour le lancement, il faudra préciser le
pays, l'entité marchande, les moyens de paiement prioritaires et les comptes de test.
Le catalogue musical demande en plus les droits de diffusion UGC dans chaque territoire ;
un champ de titre/artiste ne fournit ni fichier audio ni licence.

En RDC, un portefeuille Airtel Money/Orange Money/M-PESA utilisé pour payer au
quotidien n'est pas un compte marchand et ne permet pas à SAFARI MAX de débiter des
clients. Il faut demander au service entreprises de l'opérateur l'accès marchand et
les documents développeur/sandbox, puis faire valider l'activité et les coordonnées
de l'entité. Pour Visa, le prestataire acquéreur doit accepter les marchands RDC.
L'écran ne doit demander aucun numéro de portefeuille avant que le fournisseur ait
fourni son parcours/API officiel ; un numéro seul ne déclenche pas de paiement.

Avant une mise en production, configurer les limites de stockage du forfait, les sauvegardes,
les fonctions serveur de suppression et les droits de diffusion des films.
Ne jamais mettre une clé secrète Supabase `service_role` dans le frontend.

## Structure
```text
safari-max/
├── public/
├── src/
│   ├── App.tsx
│   ├── auth/
│   ├── components/
│   ├── lib/
│   │   └── supabase.ts
│   ├── main.tsx
│   └── styles.css
├── supabase/
│   └── migrations/
├── index.html
├── package.json
├── tsconfig.json
└── vite.config.ts
```
#   s a f a r i - m a x  
 