const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { Readable, pipeline } = require('stream');
const QRCode = require('qrcode');

const { THEMES } = require('./config/themes');
const { ACHIEVEMENTS } = require('./config/achievements');
const { LEVELS } = require('./config/levels');
const RoomManager = require('./services/roomManager');
const accountManager = require('./services/accountManager');
const { authLimiter, registerLimiter, searchLimiter, roomLimiter, joinFailLimiter, joinLimiter, accountActionLimiter, exportLimiter, audioLimiter, imageLimiter, photoLimiter, rejoinFailLimiter, startLimiter } = require('./middleware/rateLimiter');
const { getPhoto } = require('./utils/avatarStore');
const { getImage, imageLink, isDeezerFile } = require('./services/imageRelay');
const { getFreshTrackPreview, searchPlaylists } = require('./services/deezerService');
const { getClientIp, rateLimitKey, TRUST_PROXY } = require('./utils/clientIp');

const app = express();
// Un seul proxy de confiance (nginx, Caddy...) : req.ip prend l'adresse qu'il a ajoutée.
app.set('trust proxy', TRUST_PROXY ? 1 : false);
const server = http.createServer(app);
// Pas d'en-têtes CORS : l'écran hôte et les manettes sont servis par ce même serveur.
// Messages limités à 256 Ko (un selfie fait au plus 150 Ko) au lieu de 1 Mo par défaut.
const io = new Server(server, {
  maxHttpBufferSize: 256 * 1024,
  allowRequest: (req, callback) => callback(null, isSameSite(req.headers))
});

// L'absence de CORS ne protège pas les WebSockets : sans ce contrôle, n'importe quelle page web
// pourrait ouvrir des salons depuis le navigateur de ses visiteurs. Un client sans en-tête Origin
// n'est pas une page web.
let foreignOriginWarned = false;
function isSameSite(headers) {
  const { origin } = headers;
  if (!origin) return true;
  let host;
  try { host = new URL(origin).host; } catch (err) { return false; }
  const allowed = [headers.host, PUBLIC_URL && new URL(PUBLIC_URL).host];
  if (TRUST_PROXY) allowed.push(headers['x-forwarded-host']);
  if (allowed.includes(host)) return true;
  if (!foreignOriginWarned) {
    foreignOriginWarned = true;
    console.warn('Connexion au jeu refusée depuis une autre adresse. Si c\'est la tienne (proxy, tunnel...), indique-la dans PUBLIC_URL.');
  }
  return false;
}

const PORT = process.env.PORT || 3000;
// Interface d'écoute : tout le réseau par défaut (les téléphones doivent joindre le serveur).
// HOST=127.0.0.1 derrière un proxy installé sur la même machine : personne ne le contourne.
const HOST = process.env.HOST || '0.0.0.0';

function getLocalIp() {
  const nets = os.networkInterfaces();
  const candidates = [];

  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        const isWiFi = /wi-?fi|wlan/i.test(name);
        const isEthernet = /ethernet|eth/i.test(name);
        candidates.push({ address: net.address, priority: isWiFi ? 3 : isEthernet ? 2 : 1 });
      }
    }
  }

  candidates.sort((a, b) => b.priority - a.priority);
  return candidates.length > 0 ? candidates[0].address : 'localhost';
}

const localIp = getLocalIp();

// PUBLIC_URL (ex : https://melovix.mondomaine.fr) permet de jouer à distance, hors du Wi-Fi local :
// c'est alors cette adresse qui est affichée et encodée dans le QR code.
function normalizePublicUrl(raw) {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('protocole');
    return url.origin + url.pathname.replace(/\/+$/, '');
  } catch (err) {
    console.warn(`PUBLIC_URL ignorée (adresse invalide) : ${raw}`);
    return null;
  }
}

const PUBLIC_URL = normalizePublicUrl(process.env.PUBLIC_URL);
const baseUrl = PUBLIC_URL || `http://${localIp}:${PORT}`;

// Politique de sécurité du contenu : seuls les scripts servis par ce serveur s'exécutent
// (aucun script en ligne ni CDN). Une injection HTML future ne pourrait donc pas lancer de
// JavaScript ni voler le jeton de session. Les styles en ligne restent permis (attributs style).
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  // Pochettes et extraits passent par ce serveur : le navigateur ne contacte aucun tiers.
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'"
].join('; ');

app.use((req, res, next) => {
  res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  // Filtre XSS des anciens navigateurs : obsolète et lui-même source de failles, on le désactive.
  res.setHeader('X-XSS-Protection', '0');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  next();
});

// Corps JSON limités à 10 Ko (protection mémoire) ; seule la route d'avatar accepte une photo.
const jsonSmall = express.json({ limit: '10kb' });
const jsonAvatar = express.json({ limit: '200kb' });
app.use((req, res, next) => (req.path === '/api/auth/avatar' ? jsonAvatar : jsonSmall)(req, res, next));

// Page légale : le responsable du serveur (celui qui l'héberge) et son contact y sont ajoutés.
// Le RGPD (article 13) demande de les indiquer dès que le jeu est ouvert au public.
const escapeHtml = text => text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const operator = (process.env.RESPONSABLE || '').trim().slice(0, 200);
const operatorContact = (process.env.CONTACT || '').trim().slice(0, 200);
const operatorHtml = operator && operatorContact
  ? `<p><strong>Responsable de ce serveur et du traitement des données :</strong> ${escapeHtml(operator)}. <strong>Contact :</strong> ${escapeHtml(operatorContact)}.</p>`
  : '<p>La personne qui héberge ce serveur n\'a pas indiqué ses coordonnées ici : adresse-toi directement à elle.</p>';
const legalPage = fs.readFileSync(path.join(__dirname, '../public/legal.html'), 'utf8')
  .replace('<!-- RESPONSABLE -->', () => operatorHtml);
app.get(['/legal.html', '/mentions-legales', '/confidentialite'], (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.type('html').send(legalPage);
});

app.use(express.static(path.join(__dirname, '../public')));
// Confettis servis localement (paquet npm) plutôt que depuis un CDN tiers sans contrôle d'intégrité.
app.get('/vendor/confetti.js', (req, res) => {
  res.sendFile(require.resolve('canvas-confetti/dist/confetti.browser.js'));
});

app.get('/api/themes', (req, res) => {
  res.json({ themes: THEMES });
});

app.get('/api/achievements', (req, res) => {
  res.json({ achievements: ACHIEVEMENTS, levels: LEVELS });
});

app.post('/api/auth/register', registerLimiter.middleware('register'), async (req, res) => {
  try {
    const { username, password, avatar, showInLeaderboard } = req.body || {};
    const result = await accountManager.register(username, password, avatar, { showInLeaderboard });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/login', authLimiter.middleware('login'), async (req, res) => {
  try {
    const { username, password } = req.body || {};
    const result = await accountManager.login(username, password, getClientIp(req.headers, req.socket.remoteAddress));
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Compte authentifié par le jeton de session (en-tête Authorization: Bearer ... uniquement :
// un jeton dans l'URL finirait dans les journaux et l'historique du navigateur).
function getBearerToken(req) {
  const authHeader = req.headers.authorization;
  return typeof authHeader === 'string' ? authHeader.replace(/^Bearer\s+/i, '') : null;
}

function getAuthUser(req) {
  return accountManager.getUserByToken(getBearerToken(req));
}

app.post('/api/auth/logout', (req, res) => {
  const allDevices = Boolean(req.body && req.body.allDevices === true);
  accountManager.revokeToken(getBearerToken(req), { allDevices });
  res.json({ ok: true });
});

// ===== Sécurité du compte =====
// Ces routes testent un mot de passe ou un code de secours : limite par IP dédiée, en plus
// du verrouillage par compte (10 échecs en 15 minutes).
app.post('/api/auth/password', accountActionLimiter.middleware('account'), async (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: 'Non authentifié' });
  try {
    const { currentPassword, newPassword } = req.body || {};
    res.json(await accountManager.changePassword(user.id, currentPassword, newPassword));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/username', accountActionLimiter.middleware('account'), async (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: 'Non authentifié' });
  try {
    const { password, username } = req.body || {};
    const updated = await accountManager.changeUsername(user.id, password, username);
    leaderboardCache.clear();
    res.json({ user: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Apparaître ou non dans le classement public : choix du joueur, modifiable à tout moment.
app.post('/api/auth/leaderboard', searchLimiter.middleware(), (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: 'Non authentifié' });
  const updated = accountManager.setLeaderboardVisibility(user.id, (req.body || {}).visible);
  leaderboardCache.clear();
  res.json({ user: updated });
});

app.post('/api/auth/recovery-code', accountActionLimiter.middleware('account'), async (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: 'Non authentifié' });
  try {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await accountManager.regenerateRecoveryCode(user.id, (req.body || {}).password));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/reset-password', accountActionLimiter.middleware('account'), async (req, res) => {
  try {
    const { username, recoveryCode, newPassword } = req.body || {};
    res.setHeader('Cache-Control', 'no-store');
    res.json(await accountManager.resetPassword(username, recoveryCode, newPassword));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/delete-account', accountActionLimiter.middleware('account'), async (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: 'Non authentifié' });
  try {
    const saved = await accountManager.deleteAccount(user.id, (req.body || {}).password);
    // Le joueur peut finir la partie en cours, mais comme invité : plus rien n'est enregistré.
    roomManager.forgetAccount(user.id);
    // Le classement en cache ne doit plus afficher le compte.
    leaderboardCache.clear();
    res.json({ ok: true, saved });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Copie des données du compte. Pas de mot de passe redemandé : une session ouverte affiche
// déjà ces informations dans le profil.
app.get('/api/auth/export', exportLimiter.middleware('export'), (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: 'Non authentifié' });
  res.setHeader('Cache-Control', 'no-store');
  res.json(accountManager.exportAccount(user.id));
});

app.get('/api/auth/me', (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: 'Non authentifié' });
  res.json({ user });
});

app.post('/api/auth/avatar', (req, res) => {
  try {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Non authentifié' });
    const { avatar } = req.body || {};
    if (isPhoto(avatar)) {
      const check = photoLimiter.isAllowed(`compte:${rateLimitKey(getClientIp(req.headers, req.socket.remoteAddress))}`);
      if (!check.allowed) return res.status(429).json({ error: check.message });
    }
    const updatedUser = accountManager.updateAvatar(user.id, avatar);
    if (!updatedUser) return res.status(400).json({ error: 'Mise à jour impossible' });
    res.json({ user: updatedUser });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Le classement trie tous les comptes : il est recalculé au plus une fois toutes les 15 s
// par critère de tri, pour qu'un client en boucle ne puisse pas occuper le serveur.
const LEADERBOARD_SORTS = ['xp', 'wins', 'points', 'accuracy'];
const leaderboardCache = new Map();
app.get('/api/leaderboard', (req, res) => {
  const sort = LEADERBOARD_SORTS.includes(req.query.sort) ? req.query.sort : 'xp';
  let cached = leaderboardCache.get(sort);
  if (!cached || Date.now() - cached.at > 15000) {
    cached = { at: Date.now(), players: accountManager.getLeaderboard(sort, 20) };
    leaderboardCache.set(sort, cached);
  }
  res.setHeader('Cache-Control', 'private, max-age=15');
  res.json({ sort, players: cached.players });
});


app.get('/api/friends', (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: 'Connecte-toi pour voir tes amis.' });
  res.setHeader('Cache-Control', 'no-store');
  res.json(accountManager.getFriends(user.id));
});

app.post('/api/friends', searchLimiter.middleware(), (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: 'Connecte-toi pour ajouter des amis.' });
  try {
    res.json(accountManager.addFriend(user.id, (req.body || {}).username));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/friends/:friendId', (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: 'Non authentifié' });
  try {
    res.json(accountManager.removeFriend(user.id, req.params.friendId));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Photo d'un joueur, par son empreinte (voir utils/avatarStore). Contenu immuable : le
// navigateur la garde en cache une heure (le temps d'une partie) et ne la télécharge qu'une fois.
app.get('/api/avatar/:hash', (req, res) => {
  const photo = getPhoto(req.params.hash);
  if (!photo) return res.status(404).end();
  res.setHeader('Content-Type', photo.type);
  res.setHeader('Cache-Control', 'private, max-age=3600, immutable');
  res.send(photo.body);
});

// Pochette ou image de playlist, relayée depuis Deezer (voir services/imageRelay).
app.get('/api/image/:id', imageLimiter.middleware('image'), async (req, res) => {
  try {
    const image = await getImage(req.params.id);
    if (!image) return res.status(404).end();
    res.setHeader('Content-Type', image.type);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(image.body);
  } catch (err) {
    res.status(502).end();
  }
});

// Extrait d'un morceau d'une partie en cours, désigné par un jeton opaque : ce n'est plus
// un relais ouvert vers Deezer, et le lien ne révèle pas quel morceau est joué.
const AUDIO_HEADERS_TIMEOUT_MS = 10 * 1000;
const AUDIO_TOTAL_TIMEOUT_MS = 3 * 60 * 1000;

app.get('/api/audio/:token', audioLimiter.middleware('audio'), async (req, res) => {
  // Le téléchargement est abandonné si l'appareil s'en va, si Deezer ne répond pas ou si
  // l'envoi s'éternise : aucune connexion ne reste ouverte pour rien.
  const controller = new AbortController();
  let timer = setTimeout(() => controller.abort(), AUDIO_HEADERS_TIMEOUT_MS);
  res.on('close', () => {
    clearTimeout(timer);
    controller.abort();
  });
  try {
    const trackId = roomManager.resolveAudioToken(req.params.token);
    if (!trackId) {
      return res.status(404).send('Extrait introuvable');
    }
    const previewUrl = await getFreshTrackPreview(trackId);
    if (!isDeezerFile(previewUrl)) {
      return res.status(404).send('Extrait introuvable');
    }

    const headers = {};
    if (typeof req.headers.range === 'string' && /^bytes=\d{0,12}-\d{0,12}$/.test(req.headers.range)) {
      headers.Range = req.headers.range;
    }

    const upstream = await fetch(previewUrl, { headers, signal: controller.signal, redirect: 'error' });
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), AUDIO_TOTAL_TIMEOUT_MS);
    if (!upstream.ok && upstream.status !== 206) {
      if (upstream.body) upstream.body.cancel().catch(() => {});
      // Pas de redirection vers Deezer : elle lui donnerait l'adresse IP du joueur.
      return res.status(502).send('Extrait indisponible');
    }

    res.status(upstream.status);
    const contentType = upstream.headers.get('content-type') || '';
    res.setHeader('Content-Type', contentType.startsWith('audio/') ? contentType : 'audio/mpeg');
    const contentLength = upstream.headers.get('content-length');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    const contentRange = upstream.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);
    const acceptRanges = upstream.headers.get('accept-ranges') || 'bytes';
    res.setHeader('Accept-Ranges', acceptRanges);
    res.setHeader('Cache-Control', 'private, max-age=300');

    if (upstream.body) {
      // pipeline (et non pipe) : une coupure côté Deezer en plein transfert ferme simplement
      // la réponse. Avec pipe, l'erreur n'était pas rattrapée et arrêtait tout le serveur.
      pipeline(Readable.fromWeb(upstream.body), res, () => {});
    } else {
      res.end();
    }
  } catch (err) {
    if (res.headersSent || res.destroyed) return res.destroy();
    res.status(502).send('Erreur lors de la récupération de l\'extrait audio');
  }
});

app.get('/api/deezer/search-playlists', searchLimiter.middleware(), async (req, res) => {
  try {
    const query = typeof req.query.q === 'string' ? req.query.q : '';
    const results = await searchPlaylists(query);
    // Liens créés à l'envoi (et non mis en cache) : ils sont ainsi toujours connus du relais.
    res.json({ results: results.map(({ pictureUrl, ...p }) => ({ ...p, picture: imageLink(pictureUrl) })) });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Recherche impossible' });
  }
});

app.get('/host', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/host.html'));
});

app.get('/play', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/index.html'));
});

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Adresse inconnue' });
});

// Dernier recours : une requête invalide (JSON mal formé, trop volumineux, adresse mal encodée)
// reçoit une réponse courte. Par défaut, Express renverrait le détail de l'erreur avec les
// chemins des fichiers du serveur. Les quatre paramètres sont nécessaires à Express.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err && err.status >= 400 && err.status < 500 ? err.status : 500;
  if (status === 500) console.error('Erreur HTTP inattendue :', err);
  res.status(status).json({ error: status === 500 ? 'Erreur du serveur' : 'Requête invalide' });
});

const roomManager = new RoomManager(io);

// Réactions et sons envoyés plusieurs fois par seconde : on n'y joint jamais la photo
// (jusqu'à 150 Ko), l'écran la retrouve dans sa liste de joueurs.
function iconAvatar(avatar) {
  return typeof avatar === 'string' && !avatar.startsWith('data:') ? avatar : null;
}

function isPhoto(avatar) {
  return typeof avatar === 'string' && avatar.startsWith('data:');
}

function joinUrlFor(roomCode) {
  return `${baseUrl}/?room=${roomCode}`;
}

function makeQrCode(url) {
  return QRCode.toDataURL(url, {
    margin: 2,
    width: 280,
    color: { dark: '#1e1b4b', light: '#ffffff' }
  });
}

// Mode sans écran : qui est chef de salon, et de quoi régler la partie depuis le téléphone.
function hostlessInfo(room) {
  if (!room.hostless) return { hostless: false };
  return {
    hostless: true,
    leaderId: room.leaderId,
    themeId: room.themeId,
    themes: THEMES,
    joinUrl: joinUrlFor(room.code)
  };
}

// Débit de messages par appareil : 100 d'avance puis 25 par seconde, bien au-delà d'un usage
// normal. Le surplus est ignoré, et un appareil qui insiste est déconnecté.
const MESSAGE_BURST = 100;
const MESSAGES_PER_SECOND = 25;
const MAX_DROPPED_MESSAGES = 500;
// Connexions simultanées par adresse (une soirée entière peut partager la même box).
const MAX_SOCKETS_PER_ADDRESS = 200;
const socketsPerAddress = new Map();

io.on('connection', (socket) => {
  // Filet de sécurité : une charge invalide (null, nombre, tableau...) ou une erreur imprévue
  // dans un gestionnaire ne doit jamais arrêter le serveur. Socket.IO appelle les gestionnaires
  // hors de tout try/catch : une exception non rattrapée tuerait le processus Node.
  const socketIp = () => getClientIp(socket.handshake.headers, socket.handshake.address);
  // Clé des limiteurs : adresse IPv4 ou bloc /64 IPv6.
  const rateIp = () => rateLimitKey(socketIp());

  const addressKey = rateIp();
  const openSockets = (socketsPerAddress.get(addressKey) || 0) + 1;
  socketsPerAddress.set(addressKey, openSockets);
  socket.on('disconnect', () => {
    const left = (socketsPerAddress.get(addressKey) || 1) - 1;
    if (left > 0) socketsPerAddress.set(addressKey, left);
    else socketsPerAddress.delete(addressKey);
  });
  if (openSockets > MAX_SOCKETS_PER_ADDRESS) {
    socket.disconnect(true);
    return;
  }

  let messageBudget = MESSAGE_BURST;
  let budgetAt = Date.now();
  let dropped = 0;
  socket.use((packet, next) => {
    const now = Date.now();
    messageBudget = Math.min(MESSAGE_BURST, messageBudget + ((now - budgetAt) / 1000) * MESSAGES_PER_SECOND);
    budgetAt = now;
    if (messageBudget >= 1) {
      messageBudget -= 1;
      return next();
    }
    dropped += 1;
    if (dropped > MAX_DROPPED_MESSAGES) socket.disconnect(true);
  });

  // Anti-rafale par socket pour les actions qui rediffusent la liste complète des joueurs
  // (avec leurs photos) à tout le salon : sans limite, quelques messages par seconde
  // suffisaient à saturer le serveur et le Wi-Fi.
  const lastActionAt = new Map();
  const tooSoon = (action, minIntervalMs) => {
    const now = Date.now();
    if (now - (lastActionAt.get(action) || 0) < minIntervalMs) return true;
    lastActionAt.set(action, now);
    return false;
  };

  const on = (event, handler) => {
    socket.on(event, async (...args) => {
      try {
        await handler(...args);
      } catch (err) {
        console.error(`Erreur dans le gestionnaire « ${event} » :`, err);
      }
    });
  };

  on('create_room', async () => {
    try {
      // Un écran hôte n'ouvre qu'un salon à la fois, et la création est limitée par appareil.
      if (roomManager.getRoomBySocket(socket.id)) throw new Error('Un salon est déjà ouvert sur cet écran.');
      const rateCheck = roomLimiter.isAllowed(`rooms:${rateIp()}`);
      if (!rateCheck.allowed) throw new Error(rateCheck.message);
      const room = roomManager.createRoom(socket.id, rateIp());
      socket.join(room.code);

      const joinUrl = joinUrlFor(room.code);
      const qrDataUrl = await makeQrCode(joinUrl);
      room.qrDataUrl = qrDataUrl;

      socket.emit('room_created', {
        roomCode: room.code,
        hostToken: room.hostToken,
        joinUrl,
        qrDataUrl,
        settings: room.settings,
        themeId: room.themeId,
        themes: THEMES,
        teamScores: roomManager.getTeamScores(room)
      });
    } catch (err) {
      socket.emit('error_message', { message: err.message });
    }
  });

  // Écran hôte de retour après une coupure ou un rechargement de la page.
  // Pas de limite par adresse : le secret (128 bits) ne se devine pas, et un joueur qui partage
  // l'adresse de l'hôte pourrait sinon épuiser la limite pour l'empêcher de revenir.
  on('rejoin_host', (payload) => {
    try {
      const { roomCode, hostToken } = payload || {};
      const room = roomManager.rejoinHost(roomCode, socket.id, hostToken);
      socket.join(room.code);
      socket.emit('host_rejoined', {
        roomCode: room.code,
        hostToken: room.hostToken,
        joinUrl: joinUrlFor(room.code),
        qrDataUrl: room.qrDataUrl,
        settings: room.settings,
        themeId: room.themeId,
        themes: THEMES,
        status: room.status,
        locked: Boolean(room.locked),
        players: roomManager.getPlayersList(room),
        teamScores: roomManager.getTeamScores(room)
      });
      roomManager.restoreHostView(room);
    } catch (err) {
      socket.emit('rejoin_host_failed', { message: err.message });
    }
  });

  on('update_settings', (settings) => {
    try {
      const room = roomManager.getRoomBySocket(socket.id);
      if (room && roomManager.canControlRoom(room, socket.id)) {
        roomManager.updateSettings(room.code, settings);
        socket.emit('settings_updated', {
          settings: room.settings,
          themeId: room.themeId,
          customPlaylistId: room.customPlaylistId
        });
      }
    } catch (err) {
      socket.emit('error_message', { message: err.message });
    }
  });

  on('auth_register', async (data) => {
    try {
      const clientIp = getClientIp(socket.handshake.headers, socket.handshake.address);
      const rateCheck = registerLimiter.isAllowed(`register:${rateLimitKey(clientIp)}`);
      if (!rateCheck.allowed) {
        return socket.emit('auth_error', { message: rateCheck.message });
      }
      if (!data) throw new Error('Données manquantes');
      const result = await accountManager.register(data.username, data.password, data.avatar, { showInLeaderboard: data.showInLeaderboard });
      socket.emit('auth_success', result);
    } catch (err) {
      socket.emit('auth_error', { message: err.message || 'Erreur lors de la création du compte' });
    }
  });

  on('auth_login', async (data) => {
    try {
      const clientIp = getClientIp(socket.handshake.headers, socket.handshake.address);
      const rateCheck = authLimiter.isAllowed(`login:${rateLimitKey(clientIp)}`);
      if (!rateCheck.allowed) {
        return socket.emit('auth_error', { message: rateCheck.message });
      }
      if (!data) throw new Error('Données manquantes');
      const result = await accountManager.login(data.username, data.password, socketIp());
      socket.emit('auth_success', result);
    } catch (err) {
      socket.emit('auth_error', { message: err.message || 'Erreur de connexion' });
    }
  });

  on('auth_verify_token', (data) => {
    try {
      const token = data?.token;
      const user = accountManager.getUserByToken(token);
      if (user) {
        socket.emit('auth_verified', { user, token });
      } else {
        socket.emit('auth_invalid');
      }
    } catch (err) {
      socket.emit('auth_invalid');
    }
  });

  // Profil d'un compte : le sien (avec son jeton), ou celui d'un joueur du même salon
  // (désigné par son identifiant de joueur). Les identifiants de compte ne circulent plus :
  // impossible de consulter un profil sans avoir été dans le salon de ce joueur.
  on('get_profile', (payload) => {
    const { token, playerId } = payload || {};
    if (typeof token === 'string') {
      const me = accountManager.getUserByToken(token);
      if (me) socket.emit('profile_data', { playerId: null, user: me, achievements: accountManager.getAchievementsForUser(me.id) });
      return;
    }
    if (typeof playerId !== 'string') return;
    const room = roomManager.getRoomBySocket(socket.id);
    const target = room ? room.players.get(playerId) : null;
    const user = target && target.userId ? accountManager.getRoomProfile(target.userId) : null;
    socket.emit('profile_data', {
      playerId,
      user,
      achievements: user ? accountManager.getAchievementsForUser(target.userId) : []
    });
  });

  on('change_avatar', (payload) => {
    const avatar = payload && payload.avatar;
    if (tooSoon('avatar', 1000)) return;
    try {
      if (!avatar) return;
      if (isPhoto(avatar) && !photoLimiter.isAllowed(`salon:${rateIp()}`).allowed) return;
      const res = roomManager.updatePlayerAvatar(socket.id, avatar);
      if (res) {
        socket.emit('avatar_changed', { avatar: res.player.avatar });
      }
    } catch (err) {}
  });

  on('update_account_avatar', (payload) => {
    try {
      const { avatar, token } = payload || {};
      if (!avatar || tooSoon('account-avatar', 1000)) return;
      if (isPhoto(avatar) && !photoLimiter.isAllowed(`compte:${rateIp()}`).allowed) return;
      // L'identité vient uniquement du token : un userId envoyé par le client n'est jamais pris en compte.
      const u = accountManager.getUserByToken(token);
      if (!u) return;
      const updatedUser = accountManager.updateAvatar(u.id, avatar);
      if (updatedUser) {
        socket.emit('account_avatar_updated', { user: updatedUser });
      }
    } catch (err) {}
  });

  on('join_room', (payload) => {
    const failKey = `join:${rateIp()}`;
    const joinKey = `joins:${rateIp()}`;
    try {
      if (joinFailLimiter.isBlocked(failKey)) throw new Error(joinFailLimiter.message);
      if (joinLimiter.isBlocked(joinKey)) throw new Error(joinLimiter.message);
      const { roomCode, nickname, avatar, token, deviceId } = payload || {};
      const current = roomManager.getRoomBySocket(socket.id);
      if (current && typeof roomCode === 'string' && current.code === roomCode.toUpperCase().trim()) {
        throw new Error('Tu es déjà dans ce salon.');
      }
      // Rejoindre un autre salon : on quitte d'abord proprement l'ancien.
      if (current && !roomManager.getRoom(roomCode)) throw new Error('Salon introuvable. Vérifie le code !');
      if (current) roomManager.leaveCurrentRoom(socket.id);
      // Le compte est identifié par son jeton de session, jamais par un userId envoyé par le client.
      const account = token ? accountManager.getUserByToken(token) : null;
      const { room, player } = roomManager.joinRoom(roomCode, socket.id, nickname, avatar, account ? account.id : null, {
        deviceId,
        ip: socketIp()
      });
      socket.join(room.code);
      joinLimiter.isAllowed(joinKey);

      socket.emit('join_success', {
        roomCode: room.code,
        player: roomManager.ownPlayer(room, player),
        settings: room.settings,
        teamScores: roomManager.getTeamScores(room),
        status: room.status,
        paused: Boolean(room.paused),
        joinedMidGame: Boolean(player.joinedMidGame),
        ...hostlessInfo(room)
      });

      roomManager.emitToHost(room, 'player_joined', {
        // Liste blanche des champs : ni jeton de reconnexion, ni identifiant de compte.
        player: roomManager.publicPlayer(room, player),
        players: roomManager.getPlayersList(room),
        teamScores: roomManager.getTeamScores(room)
      });
    } catch (err) {
      if (!roomManager.getRoom(payload && payload.roomCode)) joinFailLimiter.isAllowed(failKey);
      socket.emit('join_error', { message: err.message });
    }
  });

  // Partie sans écran hôte : le salon est créé depuis un téléphone, qui en devient le chef.
  on('create_room_hostless', async (payload) => {
    try {
      const rateCheck = roomLimiter.isAllowed(`rooms:${rateIp()}`);
      if (!rateCheck.allowed) throw new Error(rateCheck.message);
      if (roomManager.getRoomBySocket(socket.id)) throw new Error('Tu es déjà dans un salon.');

      const { nickname, avatar, token } = payload || {};
      const account = token ? accountManager.getUserByToken(token) : null;
      const { room, player } = roomManager.createHostlessRoom(socket.id, nickname, avatar, account ? account.id : null, {
        deviceId: payload && payload.deviceId,
        ip: socketIp(),
        creatorKey: rateIp()
      });
      socket.join(room.code);

      socket.emit('join_success', {
        roomCode: room.code,
        player: roomManager.ownPlayer(room, player),
        settings: room.settings,
        teamScores: roomManager.getTeamScores(room),
        status: room.status,
        paused: false,
        joinedMidGame: false,
        ...hostlessInfo(room),
        qrDataUrl: await makeQrCode(joinUrlFor(room.code))
      });
      roomManager.broadcastHostlessPlayers(room);
    } catch (err) {
      socket.emit('join_error', { message: err.message });
    }
  });

  on('rejoin_room', (payload) => {
    const { roomCode, reconnectToken } = payload || {};
    const failKey = `rejoin:${rateIp()}`;
    try {
      if (rejoinFailLimiter.isBlocked(failKey)) throw new Error(rejoinFailLimiter.message);
      const { room, player, roundData } = roomManager.rejoinRoom(roomCode, socket.id, reconnectToken);
      socket.join(room.code);

      socket.emit('rejoin_success', {
        roomCode: room.code,
        player: roomManager.ownPlayer(room, player),
        settings: room.settings,
        teamScores: roomManager.getTeamScores(room),
        status: room.status,
        paused: Boolean(room.paused),
        roundData,
        ...hostlessInfo(room)
      });
      if (room.hostless) roomManager.broadcastHostlessPlayers(room);
    } catch (err) {
      rejoinFailLimiter.isAllowed(failKey);
      socket.emit('rejoin_failed', { message: err.message });
    }
  });

  on('select_team', (payload) => {
    const teamId = payload && payload.teamId;
    if (tooSoon('team', 500)) return;
    try {
      const room = roomManager.getRoomBySocket(socket.id);
      if (room && room.status === 'lobby') {
        roomManager.setPlayerTeam(room.code, socket.id, teamId);
      }
    } catch (err) {
      console.error('Erreur select_team:', err);
    }
  });

  on('balance_teams', () => {
    try {
      const room = roomManager.getRoomBySocket(socket.id);
      if (room && roomManager.canControlRoom(room, socket.id) && room.status === 'lobby') {
        roomManager.balanceTeams(room.code);
      }
    } catch (err) {
      console.error('Erreur balance_teams:', err);
    }
  });

  on('start_game', async () => {
    try {
      const room = roomManager.getRoomBySocket(socket.id);
      if (room && roomManager.canControlRoom(room, socket.id) && room.status === 'lobby') {
        if (tooSoon('start', 2000)) throw new Error('Patiente deux secondes avant de relancer.');
        const check = startLimiter.isAllowed(`start:${rateIp()}`);
        if (!check.allowed) throw new Error(check.message);
        socket.emit('game_loading', { message: 'Chargement des extraits musicaux...' });
        await roomManager.startGame(room.code);
      }
    } catch (err) {
      socket.emit('game_start_error', { message: err.message });
    }
  });

  on('submit_answer', (payload) => {
    const { optionId, clientTimestamp } = payload || {};
    try {
      const room = roomManager.getRoomBySocket(socket.id);
      if (room) {
        roomManager.submitAnswer(room.code, socket.id, optionId, clientTimestamp);
      }
    } catch (err) {
      console.error('Error submitting answer:', err);
    }
  });

  on('restart_to_lobby', () => {
    const room = roomManager.getRoomBySocket(socket.id);
    if (room && roomManager.canControlRoom(room, socket.id)) {
      roomManager.resetRoomToLobby(room.code);
    }
  });

  on('skip_round', () => {
    const room = roomManager.getRoomBySocket(socket.id);
    if (room && roomManager.canControlRoom(room, socket.id)) {
      roomManager.skipRound(room.code, socket.id);
    }
  });

  on('kick_player', (payload) => {
    const room = roomManager.getRoomBySocket(socket.id);
    if (room) roomManager.kickPlayer(room.code, socket.id, payload && payload.playerId);
  });

  on('set_room_locked', (payload) => {
    const room = roomManager.getRoomBySocket(socket.id);
    if (room) roomManager.setRoomLocked(room.code, socket.id, Boolean(payload && payload.locked));
  });

  on('pause_game', () => {
    const room = roomManager.getRoomBySocket(socket.id);
    if (room) roomManager.pauseGame(room.code, socket.id);
  });

  on('resume_game', () => {
    const room = roomManager.getRoomBySocket(socket.id);
    if (room) roomManager.resumeGame(room.code, socket.id);
  });

  on('send_emote', (payload) => {
    try {
      const emoteId = payload && typeof payload.emoteId === 'string' ? payload.emoteId.trim() : '';
      if (!emoteId) return;

      const allowedEmotes = ['flame', 'heart', 'laugh', 'party', 'bolt', 'skull'];
      if (!allowedEmotes.includes(emoteId)) return;

      const room = roomManager.getRoomBySocket(socket.id);
      if (!room) return;

      const player = room.players.get(socket.id);
      if (!player) return;

      const now = Date.now();
      const lastEmote = player.lastEmoteTime || 0;
      if (now - lastEmote < 400) return;
      player.lastEmoteTime = now;

      io.to(room.code).emit('room_emote', {
        playerId: player.id,
        nickname: player.nickname,
        avatar: iconAvatar(player.avatar),
        emoteId,
        timestamp: now
      });
    } catch (err) {
      console.error('Erreur send_emote:', err);
    }
  });

  on('send_soundboard', (payload) => {
    try {
      const soundId = payload && typeof payload.soundId === 'string' ? payload.soundId.trim() : '';
      if (!soundId) return;

      const allowedSounds = ['vineboom', 'bruh', 'bonk', 'winxp', 'wow', 'oof', 'airhorn', 'sadviolin', 'rizz', 'tacobell', 'cheh', 'ah', 'amongus', 'fart', 'huh', 'fbi', 'siuuu', 'omg', 'applause', 'metalpipe', 'eddy', 'pasfaux', 'cestfrancais', 'cetaisur', 'boulenoire', 'honteux'];
      if (!allowedSounds.includes(soundId)) return;

      const room = roomManager.getRoomBySocket(socket.id);
      if (!room || (room.status !== 'lobby' && room.status !== 'game_over')) return;

      const player = room.players.get(socket.id);
      if (!player) return;

      const now = Date.now();
      const lastSound = player.lastSoundboardTime || 0;
      if (now - lastSound < 350) return;
      player.lastSoundboardTime = now;

      if (room.hostSocketId) {
        io.to(room.hostSocketId).emit('host_soundboard', {
          playerId: player.id,
          nickname: player.nickname,
          avatar: iconAvatar(player.avatar),
          soundId,
          timestamp: now
        });
      }
    } catch (err) {
      console.error('Erreur send_soundboard:', err);
    }
  });

  on('host_quit_game', () => {
    const room = roomManager.getRoomBySocket(socket.id);
    if (room && roomManager.canControlRoom(room, socket.id)) {
      roomManager.resetRoomToLobby(room.code);
    }
  });

  on('disconnect', (reason) => {
    roomManager.removeSocket(socket.id, reason);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`\n======================================================`);
  console.log(`[MELOVIX — BLIND TEST MULTIJOUEUR EN TEMPS RÉEL]`);
  console.log(`======================================================`);
  console.log(`  Écran Hôte (TV/PC)    : http://localhost:${PORT}/host`);
  console.log(`  Manette Joueur (Mobile): ${baseUrl}`);
  if (PUBLIC_URL && !(operator && operatorContact)) {
    console.log('  ⚠️ Serveur public sans RESPONSABLE ni CONTACT : le RGPD demande de les indiquer (voir docs/RGPD.md).');
  }
  console.log(`======================================================\n`);
});
