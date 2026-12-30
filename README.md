# Ma santé

Une app web pour iPhone et ordinateur qui réunit les données de l'Apple Watch et de l'Oura Ring :

- **Santé** : scores Oura, sommeil, variabilité et fréquence cardiaques, pas, calories, oxygène, respiration, température, VO₂ max, poids. Touche une mesure pour voir son historique, montre et bague côte à côte.
- **Calendrier** : tous les entraînements, une couleur par type (modifiable). Une séance vue par les deux appareils ne compte qu'une fois.

Un seul serveur Cloudflare héberge l'app, reçoit l'Apple Watch (via Health Auto Export) et interroge Oura toutes les heures.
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
Dans Health Auto Export, créer **deux** automatisations « REST API », l'une pour les mesures (*Health Metrics*), l'autre pour les entraînements (*Workouts*) :
- URL : `https://appli.TONNOM.workers.dev/api/apple`
- Format : JSON, agrégation **par jour** pour les mesures
- En-tête : `Authorization` = `Bearer ` suivi du `HAE_TOKEN`

Mesures à cocher : Heart Rate Variability, Resting Heart Rate, Step Count, Active Energy, Sleep Analysis, Blood Oxygen, Respiratory Rate, VO2 Max, Weight.
Faire ensuite un export manuel sur une longue période pour récupérer l'historique.

### 4. Oura
1. Dans les réglages de ton application développeur Oura, **ajouter** l'adresse de redirection `https://appli.TONNOM.workers.dev/api/oura/callback`.
2. Dans l'app : ⚙︎ → saisir `APP_TOKEN` → **Synchroniser**, puis **Connecter Oura**. Un an d'historique est récupéré.

### 5. Sur l'iPhone
Ouvrir l'adresse dans Safari → Partager → **Sur l'écran d'accueil**, puis saisir le code dans ⚙︎.

## Sans serveur
⚙︎ → **Importer un fichier** accepte un export JSON de Health Auto Export et les fichiers `oura_brut_….json` du script Oura.

## Développement
`npm install`, `npm test`, `npm run dev` (secrets locaux dans `.dev.vars`).
