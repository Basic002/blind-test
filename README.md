# 🎶 Melovix — Blind-Test Party Web

Application web de Blind-Test multijoueur en temps réel avec **Écran Hôte (TV/PC)** et **Manettes Joueurs (Smartphones)** inspirée de l'esprit festif de Jackbox, Kahoot et Gartic Phone.

---

## 🚀 Lancement Rapide

1. **Installer les dépendances** :
   ```bash
   npm install
   ```

2. **Démarrer le serveur** :
   ```bash
   npm start
   ```

3. **Ouvrir le jeu** :
   - **🖥️ Écran TV / PC (Hôte)** : Rendez-vous sur [http://localhost:3000/host](http://localhost:3000/host)
   - **📱 Smartphones (Joueurs)** : Scannez le **QR Code** affiché sur l'écran TV avec l'appareil photo du téléphone (ou ouvrez l'adresse réseau locale affichée, ex: `http://192.168.1.XX:3000`).

### 🌍 Jouer à distance (hors du Wi-Fi local)

Par défaut, le QR code pointe vers l'adresse IP locale : tout le monde doit être sur le même réseau.
Pour jouer à distance, hébergez le serveur (ou exposez-le via un tunnel) puis indiquez son adresse publique :

```powershell
$env:PUBLIC_URL = "https://melovix.mondomaine.fr"; npm start
```

| Variable | Rôle |
| :--- | :--- |
| `PORT` | Port d'écoute (3000 par défaut) |
| `HOST` | Interface d'écoute (`0.0.0.0` par défaut : tout le réseau). Mettre `127.0.0.1` derrière un proxy installé sur la même machine |
| `PUBLIC_URL` | Adresse publique affichée et encodée dans le QR code |
| `RESPONSABLE` et `CONTACT` | Nom et moyen de contact de la personne qui héberge le serveur, affichés sur la page légale. **À renseigner dès que le jeu est ouvert au public** (voir [docs/RGPD.md](docs/RGPD.md)) |
| `TRUST_PROXY` | `1` si le serveur est derrière un proxy de confiance (reverse proxy, tunnel) : l'IP réelle des joueurs est alors lue dans `X-Forwarded-For`. **Indispensable derrière un proxy** : sinon tous les joueurs partagent les mêmes limites (un avertissement s'affiche au démarrage) |
| `MELOVIX_DATA_DIR` | Dossier de stockage des comptes (`data/` par défaut) |

---

## 🕹️ Architecture & Fonctionnement

### Modèle 3 Piliers (Party-Game en Temps Réel)
- **Serveur (Node.js + Express + Socket.IO)** :
  - Arbitre la partie en temps réel, synchronise les chronomètres, valide les réponses et calcule les points.
  - Gestion sécurisée des comptes, des sessions, de la progression (XP, niveaux) et des succès.
  - **Reconnexion instantanée** : jeton de session par joueur avec délai de grâce (3 minutes en partie, 15s en salle d'attente) pour retrouver son score, ses vies et la manche en cours après un rafraîchissement ou une coupure réseau.
  - **Coupure de l'écran hôte** : la partie se met en pause et reprend au même endroit (chrono, musique, code du salon) si l'écran revient dans les 2 minutes, y compris après un rechargement de la page. Un secret remis à cet écran empêche quelqu'un d'autre de prendre le salon.
  - Détection automatique de l'IP Wi-Fi/Ethernet locale pour une connexion mobile instantanée sans configuration.
- **Écran Hôte (TV / PC)** :
  - Diffuse le flux audio Deezer (extraits de 30 secondes) et la musique d'ambiance du salon.
  - Compte à rebours de départ style **Mario Kart** (feux tricolores + signaux sonores).
  - Visualisation en direct : vinyle animé, compte à rebours circulaire, réactions flottantes et bruitages mèmes de la boîte à sons.
  - Révèle la pochette d'album, le titre, l'artiste et le classement dynamique entre chaque manche.
  - Célèbre les gagnants sur un podium final avec distinctions, graphique d'évolution des scores et feux d'artifice de confettis.
  - Contrôle total pour l'hôte : choix du mode de jeu (**Classique**, **Équipes** 2 ou 4, **Survie Battle Royale**), durée (10s, 20s, 30s) et nombre de manches (5 à 20).
  - **3 niveaux de difficulté** : Facile (3 choix, points ×0,8), Normal (4 choix) et Difficile (leurres du même artiste, artiste masqué, points ×1,25).
  - **Recherche de playlists Deezer** directement depuis l'écran hôte, sans copier de lien.
  - **Récapitulatif de fin de partie** : la liste des morceaux joués avec pochette, bonne réponse et taux de réussite par manche.
  - Le morceau suivant est **préchargé** pendant la révélation pour un enchaînement sans attente.
  - Bouton pour passer à la suite dès que tout le monde a répondu.
  - **Pause / reprise** à tout moment (bouton ou touche P) : chrono et musique figés, réponses bloquées, le temps de pause ne compte pas dans la rapidité.
  - **Exclure un joueur** depuis sa fiche : il ne peut plus revenir dans le salon, ni avec le même pseudo, ni avec le même compte, ni depuis le même téléphone (et, sur le Wi-Fi de la soirée, ni depuis la même adresse IP).
  - **Verrouiller le salon** (bouton sous le QR code) : plus aucune nouvelle arrivée, les joueurs présents peuvent toujours se reconnecter.
- **Manette Joueur (Smartphone)** :
  - Interface tactile ultra-réactive conçue pour mobile avec **anti-veille écran** automatique (`Wake Lock API`).
  - **Selfies & 10 filtres déformants** en temps réel (Gros Nez, Mégamind, Tourbillon, Chonky Wide, Girafe, Symétrie, Pixel 8-Bit...).
  - **Boîte à Sons (10 mèmes iconiques)** utilisable en salle d'attente et sur le podium de fin de partie (son joué directement sur l'écran hôte).
  - Réactions animées en direct, retour haptique (vibrations) et indicateurs de série (*streak* 🔥).
  - Notifications toasts en direct lors des gains de succès ou montées de niveau.
  - **Rejoindre une partie déjà lancée** : le joueur entre à la manche suivante (en spectateur en mode Survie).
  - Récapitulatif personnel de ses réponses en fin de partie.
- **Classement public** (seulement les joueurs qui l'ont choisi) : top des comptes par niveau, victoires, points cumulés ou précision, consultable depuis l'écran hôte et la manette.
- **Amis & rivaux** : chaque compte peut suivre jusqu'à 50 joueurs (par pseudo ou depuis le classement global), voir son classement entre amis (scores visibles quand l'amitié est réciproque) et son rival du moment (l'ami juste devant, avec l'écart d'XP à combler).
- **Mode sans écran hôte** : pas de télé ? Un joueur crée la partie depuis son téléphone et devient chef de salon (réglages, lancement, pause, rejouer). La musique est jouée sur les téléphones et la manche se termine dès que tout le monde a répondu.
- **Accessibilité** :
  - Navigation complète au clavier, avec un contour de focus visible.
  - Fenêtres et annonces adaptées aux lecteurs d'écran.
  - Équipes reconnaissables sans la couleur (icône et nom).
  - Respect du réglage « réduire les animations ».
- **Interface Ordinateur** :
  - Curseur néon personnalisé haute fluidité avec traînée de fumée rendue sur `<canvas>` (désactivé automatiquement sur écrans tactiles).

---

## 🎖️ Système de Comptes, Niveaux & Succès

Les joueurs peuvent rejoindre en **mode Invité** express ou créer un **Compte joueur** persistant :

- **Code de secours** affiché une seule fois à l'inscription : il permet de choisir un nouveau mot de passe en cas d'oubli (« Mot de passe oublié ? »), puis un nouveau code est donné.
- Depuis son profil : **changer son mot de passe** (les autres appareils sont déconnectés et un nouveau code de secours est donné), **changer de pseudo**, choisir d'apparaître ou non dans le classement public, générer un nouveau code de secours, **télécharger ses données** (fichier JSON), ou **supprimer son compte** et toutes ses données.
- **Mentions légales et politique de confidentialité** sur `/mentions-legales` et `/confidentialite`.

### Niveaux & Titres Honorifiques
Accumulez de l'XP à chaque manche et en fin de partie pour monter en niveau sans aucune limite (progression infinie avec titres de prestige) :
- 🎵 **Niveau 1** : Novice de la Musique
- 🎧 **Niveau 3** : Oreille Musicale
- ⚡ **Niveau 5** : Buzzer Express
- 🎸 **Niveau 7** : Virtuose du Rythme
- 🏆 **Niveau 10** : Légende du Blind-Test
- 🌌 **Niveau 15** : Dieu de la Musique
- 💫 **Niveau 16+** : Titres et échelons de prestige infinis (Titan Acoustique, Dieu Suprême, Entité Céleste, etc.)

### Succès & Trophées
16 succès thématiques déblocables avec récompenses d'XP :
- ⚡ **Buzzer Éclair** : Répondre correctement en moins de 3 secondes.
- 🔥 **En Plein Feu** : Réaliser une série de 3 bonnes réponses d'affilée.
- 🎯 **Sans Faute** : Trouver toutes les musiques d'une partie sans aucune erreur.
- 🥇 **Numéro 1** : Remporter sa première partie de blind-test.
- 🏆 **Légende Vivante** : Atteindre un total de 10 victoires.

---

## 🎼 Thèmes Inclus & Personnalisation

L'application intègre une sélection variée de playlists Deezer prêtes à l'emploi (sans clé API requise) :

| Thème | Description |
| :--- | :--- |
| 🏰 **Disney & Enfance** | Catalogue enrichi de classiques Disney (Le Roi Lion, Aladdin, Tarzan, Mulan, Vaiana...) |
| ⚡ **Openings d'Animés** | Catalogue étendu d'animés cultes (Naruto, SNK, One Piece, Death Note, Demon Slayer, JJK...) |
| 🎬 **Cinéma & Films Cultes** | Bandes originales inoubliables du 7ème art (Star Wars, Harry Potter, Gladiator, Inception, Titanic...) |
| 📺 **Séries TV** | Les génériques cultes du petit écran (Game of Thrones, Stranger Things, Friends, Peaky Blinders...) |
| 🎮 **Jeux Vidéo** | Les musiques légendaires du gaming (Zelda, Mario, Skyrim, Minecraft, The Witcher 3, Pokémon, GTA...) |
| 🎤 **Rap Français** | Des classiques 90s/2000s aux bangers actuels (Booba, PNL, Ninho, Gazo, Damso, SDM...) |
| 💾 **Années 2000 FR** | Les tubes francophones cultes des années 2000 |
| 🪩 **Années 80 FR** | Les pépites et hymnes francophones des années 80 |
| 🎸 **Rock / Métal** | AC/DC, Metallica, Nirvana, Linkin Park et les hymnes rock intemporels |
| 💾 **Années 2000** | Les hits internationaux incontournables des années 2000 |
| 🪩 **Années 80** | Disco, synthwave et légendes des années 80 |
| 🔥 **Pop & Hits** | Les plus grands succès radio internationaux actuels |
| 🔀 **Mix Surprise** | Un thème différent à chaque manche (Disney, animés, ciné, séries, jeux vidéo, rap, rock, années 80/2000, pop) |
| 🔗 **Playlist Personnalisée** | Collez n'importe quel lien ou identifiant de playlist publique Deezer ! |

---

## 🛡️ Sécurité & Confidentialité (Privacy-by-Design)

Le projet intègre des normes de sécurité et de confidentialité rigoureuses :

1. **Données Personnelles Minimales (RGPD)** :
   - Aucun nom, prénom, email, numéro de téléphone ou coordonnée n'est collecté.
   - Police d'écriture servie par Melovix : aucune requête vers Google.
   - Aucun traceur publicitaire ou outil analytique tiers (pas de Google Analytics, Meta Pixel, etc.).
   - Restent un pseudo, un avatar ou un selfie facultatif, les statistiques de jeu et, en mémoire seulement, l'adresse IP (limites anti-abus) : le détail est dans la page de confidentialité.
   - Les adresses IP ne sont jamais persistées sur disque.
   - Photos effacées du serveur dès qu'elles ne servent plus (photo remplacée, joueur parti, salon fermé).
   - Classement public sur accord uniquement ; statistiques visibles des seuls amis mutuels et joueurs du salon.
   - Comptes effacés après deux ans sans connexion.
   - Pochettes et extraits relayés par le serveur : l'appareil des joueurs ne contacte aucun tiers.
   - Guide pour les personnes qui hébergent un serveur, avec registre des traitements : [docs/RGPD.md](docs/RGPD.md).
   - Copie des données du compte en libre-service (`GET /api/auth/export`), sans aucun secret, même haché.
   - Suppression du compte en libre-service (mot de passe exigé) : profil, statistiques, sessions et présence dans les listes d'amis effacés.
2. **Cryptographie & Mots de Passe** :
   - Mots de passe salés individuellement avec un sel cryptographique aléatoire de 128 bits.
   - Hachage **scrypt** (coûteux en mémoire, calculé sans bloquer le serveur). Les anciens condensats PBKDF2 sont migrés automatiquement à la connexion suivante.
   - Comparaisons en temps constant, y compris pour un pseudo inconnu (la connexion ne révèle pas si un compte existe ; l'inscription et l'ajout d'ami le disent forcément).
   - Jetons de session stockés uniquement sous forme de condensat SHA-256, valables 30 jours, 5 appareils maximum par compte.
   - Les condensats de mot de passe, sels et jetons de session ne sont jamais exposés aux clients.
   - Rejoindre un salon avec son compte exige le jeton de session : impossible de se faire passer pour un autre joueur.
   - Code de secours stocké sous forme de condensat, à usage unique ; même message d'erreur pour un pseudo ou un code faux. Changer ou réinitialiser son mot de passe révoque toutes les sessions et remplace le code de secours.
3. **Exclusion Git Étanche** :
   - Le dossier `data/*` est entièrement exclu du versionnement Git pour protéger les données locales de compte.
   - Écriture atomique de `accounts.json` (fichier temporaire puis renommage) : pas de fichier corrompu en cas de coupure. Un fichier illisible est mis de côté au lieu d'être écrasé (copie effacée après 30 jours). Une sauvegarde ratée est retentée, et un compte supprimé ne peut pas être réécrit par une sauvegarde en retard.
   - Opérations sensibles d'un même compte exécutées l'une après l'autre : deux demandes simultanées ne laissent jamais un compte à moitié modifié.
4. **Protections Anti-Abus & Robustesse** :
   - **Rate Limiting** : Limiteur de débit à fenêtre glissante sur l'authentification (un seul compteur HTTP + Socket.IO par IP), plus un verrouillage par compte et par adresse après 10 échecs en 15 minutes (100 toutes adresses confondues) : un tiers ne peut bloquer ni la réinitialisation par code de secours ni la suppression d'un compte. Seule une attaque menée depuis au moins 10 adresses différentes peut suspendre la connexion par mot de passe, pour 15 minutes. En IPv6, les limites s'appliquent au bloc /64. Mots de passe de 8 caractères minimum, les plus courants refusés. La déconnexion révoque la session côté serveur (`POST /api/auth/logout`).
   - **Protection DoS** : Limite stricte de taille des requêtes JSON (10 ko, 200 ko pour l'envoi d'avatar) et des messages Socket.IO (256 ko). Un message Socket.IO mal formé ou une coupure de Deezer en plein extrait ne peut pas arrêter le serveur. Débit limité à 25 messages par seconde et par appareil (déconnexion si l'appareil insiste), 200 connexions par adresse. Requêtes vers Deezer regroupées, 8 en parallèle au plus, avec délai maximal ; lancements de partie espacés. Photos plafonnées à 64 Mo en mémoire et à 32 Mo pour l'ensemble des comptes. Création de salons limitée (20 par appareil toutes les 10 minutes, 5 ouverts en même temps par adresse, 1 000 au total, un seul par écran, fermeture des salons vides après une heure), 40 joueurs par salon et 30 arrivées par minute et par adresse, photos des joueurs envoyées par lien (`/api/avatar/<empreinte>`, téléchargées une fois) au lieu d'être recopiées dans chaque liste, codes de salon à 5 caractères (plus de 33 millions de combinaisons) et essais erronés limités, changements d'avatar et d'équipe limités en fréquence, caches bornés.
   - **Anti-triche** : propositions aux identifiants aléatoires et extraits servis par un lien opaque (`/api/audio/<jeton>`) : rien dans les données d'une manche ne trahit la bonne réponse. Points, vies et XP ne changent qu'à la révélation. Un compte n'occupe qu'une place par salon, et une victoire demande d'avoir répondu à au moins un tiers des manches face à un adversaire qui en a fait autant. Limite connue : une personne qui joue avec deux appareils peut toujours se laisser gagner, et en mode sans écran l'extrait suivant est préchargé pendant la révélation.
   - **Même origine uniquement** : aucune politique CORS ouverte, et les connexions Socket.IO venant de la page d'un autre site sont refusées. Derrière un proxy qui modifie l'en-tête `Host`, renseigne `PUBLIC_URL`.
   - **Derrière un proxy** : l'IP réelle n'est lue dans `X-Forwarded-For` (dernière adresse, ajoutée par le proxy) que si `TRUST_PROXY` est activé (sinon un joueur pourrait contourner le limiteur de débit).
   - **Protection XSS & Injections** : Validation regex stricte des pseudonymes (2 à 16 caractères), échappement HTML systématique sur toutes les vues, avatars limités aux icônes du jeu et aux photos JPEG/PNG/WebP encodées (aucun lien externe).
   - **En-têtes HTTP sécurisés** : `Content-Security-Policy` (aucun script en ligne ni CDN : les confettis sont servis localement ; images, sons et polices limités à ce serveur), `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Permissions-Policy`, HSTS en HTTPS.
   - **Confidentialité** : les selfies n'apparaissent pas dans le classement global public (seulement pour soi et ses amis mutuels). Les identifiants de compte ne sont jamais envoyés aux joueurs du salon ni dans le classement (seulement à ceux qui t'ont ajouté en ami, pour gérer leur liste, et ils ne donnent accès à rien) : le profil d'un joueur ne se consulte que depuis son salon, le temps de la partie.

---

## 🏆 Système de Calcul des Scores

$$\text{Score} = 500 + \left(500 \times \left(1 - \frac{\text{Temps de réponse}}{\text{Durée manche}}\right)\right) + \text{Bonus Streak}$$

* **Score de base + Rapidité** : Jusqu'à 1000 points par manche selon votre réactivité.
* **Bonus Série (Streak)** : +50 points par bonne réponse consécutive (jusqu'à +200 pts bonus).
* **Mauvaise réponse** : 0 point et réinitialisation de la série en cours.

---

## 🛠️ Structure du Projet

```
blind-test/
├── package.json               # Dépendances (Express, Socket.IO, QRCode) et script `npm test`
├── README.md                  # Documentation du projet
├── .github/workflows/tests.yml # Intégration continue : tests sur Node 22 et 24
├── data/
│   ├── .gitkeep               # Structure de répertoire suivie par Git
│   └── accounts.json          # Stockage local des comptes (ignoré par Git)
├── src/
│   ├── server.js              # Serveur Express, WebSocket, en-têtes de sécurité et routes
│   ├── config/
│   │   ├── themes.js          # Configuration des thèmes & playlists Deezer
│   │   ├── levels.js          # Courbe d'XP, titres et badges sans limite de niveau
│   │   ├── achievements.js    # Définition des 16 succès et récompenses
│   │   ├── animeCatalog.js    # Catalogue des génériques d'animés
│   │   ├── disneyCatalog.js   # Catalogue des films Disney
│   │   ├── cinemaCatalog.js   # Catalogue des bandes originales de films
│   │   ├── seriesCatalog.js   # Catalogue des génériques de séries TV
│   │   └── gamingCatalog.js   # Catalogue des musiques de jeux vidéo
│   ├── middleware/
│   │   └── rateLimiter.js     # Limiteur de débit à fenêtre glissante anti force-brute
│   ├── utils/
│   │   ├── clientIp.js        # IP du client (prise en compte de TRUST_PROXY) et clé des limiteurs
│   │   ├── avatarStore.js     # Photos des joueurs servies par lien
│   │   └── sanitize.js        # Validation des avatars
│   └── services/
│       ├── imageRelay.js      # Pochettes relayées, pour que Deezer ne voie pas les joueurs
│       ├── deezerService.js   # Client Deezer API : cache, Mix, recherche de playlists
│       ├── gameContent.js     # Catégories, difficultés et construction des choix de réponse
│       ├── roomManager.js     # Gestion des salons, reconnexions, manches, scores et récap
│       └── accountManager.js  # Comptes (scrypt), sessions, progression XP, classement et amis
├── public/
│   ├── logo.svg               # Logo vectoriel Melovix
│   ├── css/
│   │   └── style.css          # Design sombre néon moderne, responsive et composants UI
│   ├── fonts/                 # Police Outfit et sa licence (OFL), sans passer par Google
│   ├── sounds/                # 10 bruitages mèmes MP3 pour la boîte à sons
│   ├── js/
│   │   ├── host.js            # Logique écran TV/PC (audio, timers, boîte à sons, podium)
│   │   ├── player.js          # Logique manette mobile (QCM, selfies/filtres, boîte à sons)
│   │   ├── icons.js           # Bibliothèque d'icônes et avatars SVG
│   │   ├── score-chart.js     # Graphique d'évolution des scores
│   │   ├── recap.js           # Récapitulatif des morceaux de fin de partie
│   │   ├── device.js          # Onglets du jeu : effacement demandé depuis la page légale
│   │   ├── legal.js           # Page légale : effacer les données de l'appareil
│   │   ├── leaderboard.js     # Fenêtre du classement global
│   │   ├── a11y.js            # Accessibilité clavier des éléments cliquables
│   │   ├── friends.js         # Fenêtre « Amis & rivaux » (manette)
│   │   ├── account.js         # Sécurité du compte : mot de passe, code de secours, données, suppression
│   │   ├── hostless.js        # Mode sans écran hôte (manette du chef de salon)
│   │   ├── cursor.js          # Curseur néon personnalisé avec traînée sur canvas
│   │   └── wakelock.js        # Anti-veille écran (Screen Wake Lock API)
│   ├── host.html              # Vue grand écran hôte
│   ├── legal.html             # Mentions légales et politique de confidentialité
│   └── index.html             # Vue joueur smartphone
└── tests/
    ├── run-all.js             # Lance tous les tests (port et données isolés par test)
    ├── test-accounts.js       # Comptes, niveaux, sessions et migration des anciens jetons
    ├── test-security.js       # Banc d'audit de sécurité (RGPD, Git, rate limit, DoS, XSS)
    ├── test-game.js           # Simulation automatique d'une partie multijoueur
    ├── test-disney.js         # Test automatique du mode Disney
    ├── test-anime.js          # Test automatique du mode Animés
    ├── test-rap.js            # Test automatique du mode Rap Français
    ├── test-new-features.js   # Tests des modes Équipes, Survie et distinctions
    ├── test-difficulty.js     # Niveaux de difficulté
    ├── test-mix.js            # Thème Mix Surprise
    ├── test-midjoin.js        # Arrivée en cours de partie
    ├── test-recap.js          # Récapitulatif de fin de partie
    ├── test-playlist-search.js # Recherche de playlists Deezer
    ├── test-leaderboard.js    # Classement global
    ├── test-friends.js        # Amis & rivaux
    ├── test-pause.js          # Pause et reprise
    ├── test-kick.js           # Exclusion d'un joueur
    ├── test-hostless.js       # Mode sans écran hôte
    ├── test-account-security.js # Mot de passe oublié, changement de mot de passe, suppression du compte
    ├── test-profile-privacy.js  # Profils visibles seulement dans le salon
    ├── test-account-export.js # Télécharger mes données : contenu complet, aucun secret
    ├── test-audit-4.js        # Photos plafonnées, purge groupée, reprise de l'hôte, autres sites
    ├── test-rgpd.js           # RGPD : accords, rectification, conservation, aucun tiers contacté
    ├── test-account-races.js  # Demandes simultanées sur un compte, sauvegardes, entretien
    ├── test-audio-relay.js    # Extraits : coupure de Deezer, connexions libérées
    ├── test-photos.js         # Photos : mémoire plafonnée, effacement, limites
    ├── test-room-abuse.js     # Reconnexions, lancements et messages en rafale, salons abandonnés
    ├── test-host-reconnect.js # Coupure de l'écran hôte : pause, reprise, secret
    ├── test-room-flood.js     # Salon inondé : photos par lien, plafonds, salons inactifs, IPv6
    └── test-pages.js          # Pages (dont mentions légales) et en-têtes de sécurité
```

---

## 🧪 Tests Automatisés

Lancer toute la suite (chaque test utilise son propre port et un dossier de données jetable : vos vrais comptes ne sont jamais touchés) :

```bash
npm test
```

Les tests sont aussi exécutés automatiquement par GitHub Actions à chaque push et pull request. Certains interrogent l'API Deezer et ont donc besoin d'Internet.

Ou un test précis :

```bash
# Tester le système de comptes, XP et succès
node tests/test-accounts.js

# Exécuter l'audit automatisé de sécurité et conformité
node tests/test-security.js

# Simuler une partie multijoueur complète
node tests/test-game.js
```
