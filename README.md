# Ma santé

Une app web pour iPhone et ordinateur, en deux pages :

- **Santé** : uniquement les données de l'Oura Ring (scores, sommeil, cœur, respiration, oxygène, température, pas, calories). Touche une mesure pour voir son historique.
- **Calendrier** : uniquement les entraînements de l'Apple Watch, une couleur par activité (modifiable), et les heures passées sur chacune dans la semaine. Touche un jour pour voir sa semaine.

Un seul serveur Cloudflare héberge l'app, reçoit les séances de l'Apple Watch (via Health Auto Export) et interroge Oura toutes les heures.
Ce dépôt ne contient ni données ni mots de passe.

## Installation

### 1. Mettre l'app en ligne
1. Sur [dash.cloudflare.com](https://dash.cloudflare.com) : **Workers & Pages** → **Create** → importer le dépôt GitHub `appli`, puis choisir la branche qui contient ce code. Laisser la commande de déploiement `npx wrangler deploy`.
2. Une fois déployée, l'app a une adresse du type `https://appli.TONNOM.workers.dev`.

### 2. Choisir les mots de passe
Dans le Worker → **Settings** → **Variables and Secrets**, ajouter en type **Secret** :

| Nom | Valeur |
|---|---|
| `APP_TOKEN` | un long mot de passe inventé, à saisir dans l'app |
| `HAE_TOKEN` | un autre, pour Health Auto Export |
| `OURA_CLIENT_ID` et `OURA_CLIENT_SECRET` | ceux de ton application Oura (déjà dans le fichier `.env` du script `oura.js`) |

### 3. Apple Watch
Dans Health Auto Export, créer **une** automatisation « REST API » :
- Type de données : **Workouts** (entraînements), rien d'autre
- URL : `https://appli.TONNOM.workers.dev/api/apple`
- Format : JSON
- En-tête : `Authorization` = `Bearer ` suivi du `HAE_TOKEN`

Faire ensuite un export manuel sur une longue période pour récupérer l'historique.

### 4. Oura
1. Dans les réglages de ton application développeur Oura, **ajouter** l'adresse de redirection `https://appli.TONNOM.workers.dev/api/oura/callback`.
2. Dans l'app : ⚙︎ → saisir `APP_TOKEN` → **Synchroniser**, puis **Connecter Oura**. Un an d'historique est récupéré.

### 5. Sur l'iPhone
Ouvrir l'adresse dans Safari → Partager → **Sur l'écran d'accueil**, puis saisir le code dans ⚙︎.

### 6. Widget iPhone
1. Installer l'app gratuite **Scriptable** (App Store).
2. Scriptable → **+** → coller le contenu de [`widget/ma-sante.js`](widget/ma-sante.js), nommer le script « Ma santé », puis ▶︎ : saisir l'adresse de l'app et `APP_TOKEN` (gardés dans le trousseau de l'iPhone).
3. Écran d'accueil : appui long → **Modifier** → **Ajouter un widget** → **Scriptable**, petit ou moyen. Appui long sur le widget → **Modifier le widget** → Script : « Ma santé ».

## Sans serveur (GitHub Pages)
GitHub → **Settings** → **Pages** → *Deploy from a branch* → branche par défaut, dossier `/ (root)`. L'app est à `https://TONPSEUDO.github.io/appli/`.
Les données s'ajoutent alors à la main et restent sur l'appareil : ⚙︎ → **Importer un fichier** accepte un export JSON d'entraînements de Health Auto Export et les fichiers `oura_brut_….json` du script Oura.

## Développement
`npm install`, `npm test`, `npm run dev` (secrets locaux dans `.dev.vars`).
