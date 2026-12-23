const crypto = require('crypto');
const { getTracksForTheme, getFreshTrackPreview, getCachedTrackCover } = require('./deezerService');
const { imageLink } = require('./imageRelay');
const { THEMES } = require('../config/themes');
const { sanitizeAvatar } = require('../utils/sanitize');
const { publicAvatar, forgetPhoto } = require('../utils/avatarStore');
const {
  shuffleArray,
  getTrackCategory,
  getCategoryFlags,
  getQuestionLabel,
  buildRoundOptions,
  CATEGORIES,
  DIFFICULTIES,
  getDifficulty
} = require('./gameContent');
const accountManager = require('./accountManager');

const TEAM_CONFIG = {
  red: { id: 'red', name: 'Équipe Rouge', color: '#ef4444', icon: 'flame' },
  blue: { id: 'blue', name: 'Équipe Bleue', color: '#3b82f6', icon: 'bolt' },
  green: { id: 'green', name: 'Équipe Verte', color: '#10b981', icon: 'sprout' },
  yellow: { id: 'yellow', name: 'Équipe Jaune', color: '#f59e0b', icon: 'star' }
};

const USERNAME_REGEX = /^[\p{L}\p{N}_\- ]{2,16}$/u;

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
// 5 caractères : 32^5 ≈ 33 millions de codes (contre 1 million avec 4). Avec la limite de
// 15 codes erronés par minute, deviner le code d'un salon en cours devient irréaliste.
const ROOM_CODE_LENGTH = 5;

function generateRoomCode() {
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    code += CODE_CHARS.charAt(crypto.randomInt(CODE_CHARS.length));
  }
  return code;
}

// Adresse d'un réseau local (Wi-Fi de la soirée) : chaque téléphone y a sa propre adresse,
// on peut donc bloquer celle d'un joueur exclu sans gêner les autres. Les adresses publiques
// (partie à distance) et la machine elle-même sont exclues : plusieurs personnes peuvent les partager.
function isLanAddress(ip) {
  if (typeof ip !== 'string') return false;
  const addr = ip.replace(/^::ffff:/i, '');
  return /^10\./.test(addr)
    || /^192\.168\./.test(addr)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(addr)
    || /^f[cd][0-9a-f]{2}:/i.test(addr)
    || /^fe80:/i.test(addr);
}

function cleanDeviceId(deviceId) {
  return typeof deviceId === 'string' && /^[a-f0-9]{32}$/.test(deviceId) ? deviceId : null;
}

// Nombre maximal de salons ouverts en même temps sur le serveur (protection mémoire).
const MAX_ROOMS = 1000;

// Joueurs par salon : au-delà, chaque mise à jour de la liste (envoyée à tous) devient trop lourde.
const MAX_PLAYERS_PER_ROOM = 40;

// Salons ouverts en même temps depuis une même adresse : sans cela, quelques machines
// pouvaient occuper les 1 000 places du serveur avec des écrans hôtes inactifs.
const MAX_OPEN_ROOMS_PER_ADDRESS = 5;
// Un salon resté en attente sans aucun joueur pendant ce délai est fermé.
const IDLE_LOBBY_MS = 60 * 60 * 1000;

// Mode Mix : alterne les thèmes d'une manche à l'autre (tourniquet sur un ordre tiré au sort).
function pickMixTracks(tracks, count) {
  const byTheme = new Map();
  for (const t of shuffleArray(tracks)) {
    const key = t.sourceTheme || 'autre';
    if (!byTheme.has(key)) byTheme.set(key, []);
    byTheme.get(key).push(t);
  }
  const order = shuffleArray([...byTheme.keys()]);
  const picked = [];
  const usedIds = new Set();
  let cursor = 0;
  while (picked.length < count && order.length > 0) {
    const theme = order[cursor % order.length];
    const bucket = byTheme.get(theme);
    const next = bucket.find(t => !usedIds.has(t.id));
    if (!next) {
      order.splice(cursor % order.length, 1);
      continue;
    }
    bucket.splice(bucket.indexOf(next), 1);
    usedIds.add(next.id);
    picked.push(next);
    cursor++;
  }
  return picked;
}

function createGameStats() {
  return {
    correctCount: 0,
    wrongCount: 0,
    totalAnswerTimeMs: 0,
    correctTimes: [],
    bestStreak: 0,
    lateAnswersCount: 0,
    fastestAnswerMs: Infinity
  };
}

function getThemeName(themeId) {
  const theme = THEMES.find(t => t.id === themeId);
  return theme ? theme.name : null;
}

function calculateAwards(room, finalLeaderboard) {
  const awards = [];
  const players = Array.from(room.players.values()).filter(p => p.gameStats);
  if (players.length === 0) return awards;

  let bestSpeedPlayer = null;
  let bestAvgSpeed = Infinity;

  let bestSniperPlayer = null;
  let bestSniperRatio = -1;

  let fastestAnswerPlayer = null;
  let fastestAnswerTime = Infinity;

  let bestStreakPlayer = null;
  let highestStreak = 0;

  let mostLatePlayer = null;
  let mostLateCount = 0;

  let mostWrongPlayer = null;
  let mostWrongCount = 0;

  for (const p of players) {
    const s = p.gameStats;
    if (s.correctTimes && s.correctTimes.length > 0) {
      const avg = s.correctTimes.reduce((a, b) => a + b, 0) / s.correctTimes.length;
      if (avg < bestAvgSpeed) {
        bestAvgSpeed = avg;
        bestSpeedPlayer = p;
      }
    }

    const total = (s.correctCount || 0) + (s.wrongCount || 0);
    if (total > 0) {
      const ratio = (s.correctCount || 0) / total;
      if (ratio > bestSniperRatio && (s.correctCount || 0) >= 2) {
        bestSniperRatio = ratio;
        bestSniperPlayer = p;
      }
    }

    if (s.fastestAnswerMs && s.fastestAnswerMs < fastestAnswerTime) {
      fastestAnswerTime = s.fastestAnswerMs;
      fastestAnswerPlayer = p;
    }

    if (s.bestStreak && s.bestStreak > highestStreak && s.bestStreak >= 3) {
      highestStreak = s.bestStreak;
      bestStreakPlayer = p;
    }

    if (s.lateAnswersCount && s.lateAnswersCount > mostLateCount && s.lateAnswersCount >= 1) {
      mostLateCount = s.lateAnswersCount;
      mostLatePlayer = p;
    }

    if (s.wrongCount && s.wrongCount > mostWrongCount && s.wrongCount >= 2) {
      mostWrongCount = s.wrongCount;
      mostWrongPlayer = p;
    }
  }

  if (bestSpeedPlayer && bestAvgSpeed < Infinity) {
    awards.push({
      id: 'fusee',
      title: 'La Fusée',
      icon: 'fusee',
      desc: 'Vitesse de réponse moyenne éclair',
      value: `${(bestAvgSpeed / 1000).toFixed(2)}s moy.`,
      player: { id: bestSpeedPlayer.id || '', isRegistered: Boolean(bestSpeedPlayer.userId), nickname: bestSpeedPlayer.nickname, avatar: publicAvatar(bestSpeedPlayer.avatar) }
    });
  }

  if (bestSniperPlayer && bestSniperRatio > 0 && (!bestSpeedPlayer || bestSniperPlayer.id !== bestSpeedPlayer.id)) {
    awards.push({
      id: 'sniper',
      title: 'Le Sniper',
      icon: 'sniper',
      desc: 'Précision chirurgicale sur les manches',
      value: `${Math.round(bestSniperRatio * 100)}% de réussite`,
      player: { id: bestSniperPlayer.id || '', isRegistered: Boolean(bestSniperPlayer.userId), nickname: bestSniperPlayer.nickname, avatar: publicAvatar(bestSniperPlayer.avatar) }
    });
  }

  if (fastestAnswerPlayer && fastestAnswerTime < Infinity && fastestAnswerTime <= 3000) {
    awards.push({
      id: 'eclair',
      title: 'L\'Éclair',
      icon: 'eclair',
      desc: 'Bonne réponse la plus rapide de la partie',
      value: `${(fastestAnswerTime / 1000).toFixed(2)}s chrono`,
      player: { id: fastestAnswerPlayer.id || '', isRegistered: Boolean(fastestAnswerPlayer.userId), nickname: fastestAnswerPlayer.nickname, avatar: publicAvatar(fastestAnswerPlayer.avatar) }
    });
  }

  if (bestStreakPlayer && highestStreak >= 3) {
    awards.push({
      id: 'incendiaire',
      title: 'L\'Incendiaire',
      icon: 'incendiaire',
      desc: 'Plus longue série de bonnes réponses',
      value: `Série de ${highestStreak}`,
      player: { id: bestStreakPlayer.id || '', isRegistered: Boolean(bestStreakPlayer.userId), nickname: bestStreakPlayer.nickname, avatar: publicAvatar(bestStreakPlayer.avatar) }
    });
  }

  if (mostLatePlayer && mostLateCount >= 1) {
    awards.push({
      id: 'tortue',
      title: 'La Tortue',
      icon: 'tortue',
      desc: 'A validé in extremis au buzzer',
      value: `${mostLateCount} fois in extremis`,
      player: { id: mostLatePlayer.id || '', isRegistered: Boolean(mostLatePlayer.userId), nickname: mostLatePlayer.nickname, avatar: publicAvatar(mostLatePlayer.avatar) }
    });
  }

  if (mostWrongPlayer && mostWrongCount >= 2) {
    awards.push({
      id: 'chat_noir',
      title: 'Le Chat Noir',
      icon: 'chat_noir',
      desc: 'Le joueur qui n\'a vraiment pas eu de chance',
      value: `${mostWrongCount} erreurs`,
      player: { id: mostWrongPlayer.id || '', isRegistered: Boolean(mostWrongPlayer.userId), nickname: mostWrongPlayer.nickname, avatar: publicAvatar(mostWrongPlayer.avatar) }
    });
  }

  return awards;
}

// Liens d'extraits opaques : /api/audio/<jeton aléatoire>. L'identifiant Deezer du morceau
// n'apparaît jamais côté joueur (il permettait de retrouver la bonne réponse).
const AUDIO_TOKEN_TTL_MS = 3 * 60 * 60 * 1000;
const AUDIO_TOKEN_MAX = 20000;

// Marge après la fin du chrono pour laisser arriver les réponses de dernière seconde.
const ROUND_GRACE_MS = 500;
// Écran hôte coupé (Wi-Fi, page rechargée) : le salon l'attend ce temps-là avant de fermer.
const HOST_GRACE_MS = 2 * 60 * 1000;
// Coupures subies. Un départ volontaire ou une expulsion ferme le salon tout de suite.
const CONNECTION_LOST_REASONS = new Set(['transport close', 'transport error', 'ping timeout']);
// Mode sans écran : délai avant la révélation quand tout le monde a répondu.
const HOSTLESS_ALL_ANSWERED_DELAY_MS = 1200;

// Pochette servie par Melovix : l'appareil des joueurs ne contacte jamais Deezer.
function coverLink(track) {
  return imageLink(track.cover || getCachedTrackCover(track.id));
}

const HOST_VIEW_EVENTS = new Set(['round_start_host', 'round_ended_host', 'game_over_host']);

class RoomManager {
  constructor(io) {
    this.io = io;
    this.rooms = new Map();
    this.socketToRoom = new Map();
    this.audioTokens = new Map();
    // Appareil et adresse de chaque joueur, gardés hors de l'objet joueur pour ne jamais
    // être envoyés aux clients ; servent uniquement à faire respecter une exclusion.
    this.playerOrigins = new WeakMap();
    this.idleSweep = setInterval(() => this.sweepIdleRooms(), 5 * 60 * 1000);
    if (this.idleSweep.unref) this.idleSweep.unref();
  }

  touch(room) {
    room.lastActivityAt = Date.now();
  }

  // Un appareil est-il encore réellement connecté à ce salon ?
  hasLiveSocket(room) {
    const live = this.io.sockets.sockets;
    if (room.hostSocketId && live.has(room.hostSocketId)) return true;
    for (const id of room.players.keys()) if (live.has(id)) return true;
    return false;
  }

  // Ferme les salons restés vides trop longtemps. L'écran hôte encore ouvert est prévenu et en
  // recrée un aussitôt (nouveau code). Ferme aussi les salons où plus aucun appareil n'est
  // connecté pendant trois passages (filet de sécurité : ils ne doivent jamais s'accumuler).
  sweepIdleRooms(now = Date.now()) {
    for (const room of [...this.rooms.values()]) {
      if (this.hasLiveSocket(room)) {
        room.emptySweeps = 0;
      } else {
        room.emptySweeps = (room.emptySweeps || 0) + 1;
        if (room.emptySweeps >= 3) {
          this.destroyRoom(room);
          continue;
        }
      }
      if (room.players.size > 0) continue;
      if (now - (room.lastActivityAt || 0) < IDLE_LOBBY_MS) continue;
      if (room.hostSocketId) {
        this.io.to(room.hostSocketId).emit('room_expired', { message: 'Salon fermé après une longue inactivité.' });
        this.socketToRoom.delete(room.hostSocketId);
      }
      this.destroyRoom(room);
    }
  }

  // Lien d'extrait d'un morceau pour la partie en cours : le même lien est réutilisé
  // pour le préchargement puis la lecture.
  audioUrlFor(room, track) {
    if (!track || !/^\d+$/.test(String(track.id))) return null;
    if (!room.audioUrls) room.audioUrls = new Map();
    const known = room.audioUrls.get(track.id);
    if (known && this.audioTokens.has(known.token)) return known.url;

    const now = Date.now();
    for (const [token, entry] of this.audioTokens) {
      if (entry.expiresAt > now && this.audioTokens.size < AUDIO_TOKEN_MAX) break;
      this.audioTokens.delete(token);
    }
    const token = crypto.randomBytes(18).toString('base64url');
    this.audioTokens.set(token, { trackId: String(track.id), expiresAt: now + AUDIO_TOKEN_TTL_MS });
    const url = `/api/audio/${token}`;
    room.audioUrls.set(track.id, { token, url });
    return url;
  }

  resolveAudioToken(token) {
    if (typeof token !== 'string') return null;
    const entry = this.audioTokens.get(token);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.audioTokens.delete(token);
      return null;
    }
    return entry.trackId;
  }

  createRoom(hostSocketId, creatorKey = null) {
    if (this.rooms.size >= MAX_ROOMS) {
      throw new Error('Le serveur est complet pour le moment. Réessaie dans quelques minutes.');
    }
    if (creatorKey) {
      let open = 0;
      for (const r of this.rooms.values()) if (r.creatorKey === creatorKey) open++;
      if (open >= MAX_OPEN_ROOMS_PER_ADDRESS) {
        throw new Error('Trop de salons ouverts depuis cette adresse. Ferme un salon avant d\'en ouvrir un autre.');
      }
    }
    let roomCode = null;
    for (let attempt = 0; attempt < 50 && !roomCode; attempt++) {
      const candidate = generateRoomCode();
      if (!this.rooms.has(candidate)) roomCode = candidate;
    }
    if (!roomCode) throw new Error('Impossible de créer un salon pour le moment.');

    const room = {
      code: roomCode,
      hostSocketId,
      // Secret remis à l'écran hôte : lui seul peut reprendre le salon après une coupure.
      hostToken: hostSocketId ? crypto.randomBytes(16).toString('hex') : null,
      creatorKey,
      lastActivityAt: Date.now(),
      status: 'lobby',
      themeId: 'disney',
      customPlaylistId: null,
      settings: {
        gameMode: 'classic',
        difficulty: 'normal',
        survivalLives: 3,
        teamCount: 2,
        totalRounds: 10,
        roundDuration: 25,
        revealDuration: 6
      },
      players: new Map(),
      tracksPool: [],
      gameTracks: [],
      playedTrackIds: new Set(),
      lastThemeId: 'disney',
      currentRoundIndex: 0,
      currentRound: null,
      roundTimer: null
    };

    this.rooms.set(roomCode, room);
    if (hostSocketId) this.socketToRoom.set(hostSocketId, roomCode);
    return room;
  }

  // ===== Mode sans écran hôte =====
  // Le salon est créé depuis un téléphone : son créateur devient « chef de salon »
  // (réglages, lancement, pause) et chaque téléphone joue lui-même l'extrait.
  createHostlessRoom(socketId, nickname, avatar, userId, origin = {}) {
    const room = this.createRoom(null, origin.creatorKey || null);
    room.hostless = true;
    room.leaderId = socketId;
    try {
      const { player } = this.joinRoom(room.code, socketId, nickname, avatar, userId, origin);
      return { room, player };
    } catch (err) {
      this.rooms.delete(room.code);
      throw err;
    }
  }

  emitToHost(room, event, payload) {
    if (!room) return;
    // Dernier grand écran affiché, à redonner à un hôte qui revient après une coupure.
    if (HOST_VIEW_EVENTS.has(event)) room.hostView = { event, payload };
    if (room.hostSocketId) {
      this.io.to(room.hostSocketId).emit(event, payload);
      return;
    }
    if (!room.hostless) return;
    if (event === 'player_joined' || event === 'player_left') {
      this.broadcastHostlessPlayers(room);
    }
  }

  // Le chef de salon doit être connecté : sinon la main passe au premier joueur présent.
  ensureLeader(room) {
    if (!room.hostless) return;
    const leader = room.players.get(room.leaderId);
    if (leader && leader.connected !== false) return;
    const next = Array.from(room.players.values()).find(p => p.connected !== false);
    if (next) room.leaderId = next.id;
  }

  broadcastHostlessPlayers(room) {
    if (!room.hostless) return;
    this.ensureLeader(room);
    this.io.to(room.code).emit('room_players', {
      leaderId: room.leaderId,
      players: Array.from(room.players.values()).map(p => ({
        id: p.id,
        nickname: p.nickname,
        connected: p.connected !== false
      }))
    });
  }

  destroyRoom(room) {
    this.clearRoomTimer(room);
    if (room.countdownTimer) clearTimeout(room.countdownTimer);
    if (room.hostAwayTimer) clearTimeout(room.hostAwayTimer);
    for (const p of room.players.values()) {
      if (p.disconnectTimer) clearTimeout(p.disconnectTimer);
      this.socketToRoom.delete(p.id);
    }
    this.rooms.delete(room.code);
    for (const p of room.players.values()) this.releasePhoto(p.avatar);
  }

  // Photo devenue inutile (joueur parti, photo remplacée, salon fermé) : retirée du serveur,
  // sauf si un autre joueur utilise exactement la même.
  releasePhoto(avatar) {
    if (typeof avatar !== 'string' || !avatar.startsWith('data:')) return;
    for (const room of this.rooms.values()) {
      for (const p of room.players.values()) if (p.avatar === avatar) return;
    }
    forgetPhoto(avatar);
  }

  // Compte supprimé : ses manettes encore en jeu continuent comme invitées (aucune
  // statistique ni XP ne sera plus enregistrée pour ce compte), et sa photo disparaît
  // aussitôt des écrans du salon.
  forgetAccount(userId) {
    const photos = new Set();
    for (const room of this.rooms.values()) {
      let changed = false;
      for (const player of room.players.values()) {
        if (player.userId !== userId) continue;
        player.userId = null;
        if (typeof player.avatar === 'string' && player.avatar.startsWith('data:')) {
          photos.add(player.avatar);
          player.avatar = 'fox';
        }
        changed = true;
      }
      if (changed) {
        this.io.to(room.code).emit('lobby_update', {
          players: this.getPlayersList(room),
          teamScores: this.getTeamScores(room),
          settings: room.settings
        });
      }
    }
    for (const avatar of photos) this.releasePhoto(avatar);
  }

  // Retire immédiatement un socket de son salon actuel (sans délai de reconnexion).
  // Utilisé avant de rejoindre ou de créer un autre salon : un même socket ne peut pas
  // rester « connecté » dans deux salons à la fois.
  leaveCurrentRoom(socketId) {
    const room = this.getRoomBySocket(socketId);
    if (!room) return;
    if (room.hostSocketId === socketId) {
      this.removeSocket(socketId);
      return;
    }
    const player = room.players.get(socketId);
    this.socketToRoom.delete(socketId);
    const socket = this.io.sockets.sockets.get(socketId);
    if (socket) socket.leave(room.code);
    if (!player) return;
    if (player.disconnectTimer) clearTimeout(player.disconnectTimer);
    this.noteDeparture(room, player);
    room.players.delete(socketId);
    this.releasePhoto(player.avatar);
    this.touch(room);
    if (room.hostless && room.players.size === 0) {
      this.destroyRoom(room);
      return;
    }
    this.emitToHost(room, 'player_left', {
      playerId: socketId,
      nickname: player.nickname,
      players: this.getPlayersList(room)
    });
    if (room.status === 'playing') this.checkAllPlayersAnswered(room);
  }

  getRoom(roomCode) {
    if (typeof roomCode !== 'string' || !roomCode) return null;
    return this.rooms.get(roomCode.toUpperCase().trim());
  }

  getRoomBySocket(socketId) {
    const code = this.socketToRoom.get(socketId);
    return code ? this.rooms.get(code) : null;
  }

  joinRoom(roomCode, socketId, nickname, avatar = 'fox', userId = null, origin = {}) {
    const room = this.getRoom(roomCode);
    if (!room) {
      throw new Error('Salon introuvable. Vérifie le code !');
    }

    const rawNick = typeof nickname === 'string' ? nickname : 'Joueur';
    const cleanNick = rawNick.trim().substring(0, 16);
    if (!cleanNick || cleanNick.length < 2 || cleanNick.length > 16) {
      throw new Error('Le pseudo doit contenir entre 2 et 16 caractères.');
    }
    if (!USERNAME_REGEX.test(cleanNick)) {
      throw new Error('Le pseudo ne peut contenir que des lettres, chiffres, espaces, tirets et underscores.');
    }
    const deviceId = cleanDeviceId(origin.deviceId);
    const ip = typeof origin.ip === 'string' ? origin.ip : null;
    if (this.isKicked(room, cleanNick, userId, deviceId, ip)) {
      throw new Error('Tu as été exclu de ce salon par l\'hôte.');
    }
    // Salon verrouillé par l'hôte : plus aucune nouvelle arrivée (les joueurs déjà présents
    // peuvent toujours se reconnecter avec leur jeton). C'est la seule parade fiable contre un
    // joueur exclu qui revient depuis un autre appareil ou une autre adresse.
    if (room.locked) {
      throw new Error('Ce salon est verrouillé : l\'hôte n\'accepte plus de nouveaux joueurs.');
    }
    if (room.players.size >= MAX_PLAYERS_PER_ROOM) {
      throw new Error(`Ce salon est complet (${MAX_PLAYERS_PER_ROOM} joueurs au maximum).`);
    }
    for (const player of room.players.values()) {
      if (player.nickname.toLowerCase() === cleanNick.toLowerCase()) {
        throw new Error('Ce pseudo est déjà pris dans ce salon.');
      }
    }

    const cleanAvatar = sanitizeAvatar(avatar);

    let userLevel = 1;
    let userTitle = 'Novice';
    let userBadge = 'music';
    let registeredUserId = null;

    if (userId && typeof userId === 'string') {
      const user = accountManager.getUserById(userId);
      if (user) {
        // Un compte ne joue qu'une fois par salon : plusieurs manettes sur le même compte
        // lui donneraient plusieurs places au classement (et autant d'XP).
        for (const other of room.players.values()) {
          if (other.userId === user.id && other.connected !== false) {
            throw new Error('Ce compte joue déjà dans ce salon.');
          }
        }
        registeredUserId = user.id;
        userLevel = user.progression.level;
        userTitle = user.progression.title;
        userBadge = user.progression.badge;
      }
    }

    const assignedTeam = this.getNextBalancedTeam(room);

    // Arrivée en cours de partie : le joueur attend la manche suivante, avec 0 point
    // pour les manches déjà jouées. En survie, il arrive en spectateur (pas de vies gratuites).
    const roundInProgress = room.status === 'playing' || room.status === 'round_result';
    const roundsAlreadyEnded = room.status === 'round_result'
      ? room.currentRoundIndex + 1
      : (room.status === 'playing' ? room.currentRoundIndex : 0);
    const lateSurvivalJoin = roundInProgress && room.settings.gameMode === 'survival';

    const player = {
      id: socketId,
      reconnectToken: crypto.randomBytes(16).toString('hex'),
      connected: true,
      disconnectTimer: null,
      userId: registeredUserId,
      nickname: cleanNick,
      avatar: cleanAvatar,
      score: 0,
      streak: 0,
      level: userLevel,
      title: userTitle,
      badge: userBadge,
      correctAnswersCount: 0,
      hasAnswered: false,
      lastAnswer: null,
      lives: lateSurvivalJoin ? 0 : (room.settings.survivalLives || 3),
      isEliminated: lateSurvivalJoin,
      eliminatedAtRound: null,
      teamId: assignedTeam,
      teamScoreContributed: 0,
      scoreHistory: new Array(roundsAlreadyEnded + 1).fill(0),
      pendingNextRound: room.status === 'playing',
      joinedMidGame: roundInProgress,
      gameStats: createGameStats()
    };

    room.players.set(socketId, player);
    this.socketToRoom.set(socketId, room.code);
    this.playerOrigins.set(player, { deviceId, ip });
    this.touch(room);

    return { room, player };
  }

  rejoinRoom(roomCode, newSocketId, reconnectToken) {
    // Un seul message pour tous les refus : il ne doit pas révéler quels codes de salon existent.
    const refused = 'Reconnexion impossible : la session n\'est plus valable.';
    const room = this.getRoom(roomCode);
    if (!room || !reconnectToken || typeof reconnectToken !== 'string') throw new Error(refused);

    let foundOldId = null;
    let foundPlayer = null;
    for (const [id, p] of room.players.entries()) {
      if (p.reconnectToken === reconnectToken) {
        foundOldId = id;
        foundPlayer = p;
        break;
      }
    }

    if (!foundPlayer) {
      throw new Error(refused);
    }

    // Ce socket est peut-être déjà ailleurs (autre salon, ou autre joueur de ce salon) : il en
    // sort d'abord, sinon il resterait compté à deux endroits et le salon ne se fermerait jamais.
    if (foundOldId !== newSocketId && this.getRoomBySocket(newSocketId)) this.leaveCurrentRoom(newSocketId);

    if (foundPlayer.disconnectTimer) {
      clearTimeout(foundPlayer.disconnectTimer);
      foundPlayer.disconnectTimer = null;
    }

    if (foundOldId && foundOldId !== newSocketId) {
      room.players.delete(foundOldId);
      this.socketToRoom.delete(foundOldId);
      // Même joueur ouvert ailleurs : l'ancien appareil est prévenu et ne reçoit plus rien du salon.
      const oldSocket = this.io.sockets.sockets.get(foundOldId);
      if (oldSocket) {
        oldSocket.leave(room.code);
        oldSocket.emit('room_closed', { message: 'Ta partie continue dans un autre onglet.' });
      }
    }
    this.touch(room);

    foundPlayer.id = newSocketId;
    foundPlayer.connected = true;
    if (room.hostless && room.leaderId === foundOldId) room.leaderId = newSocketId;
    room.players.set(newSocketId, foundPlayer);
    this.socketToRoom.set(newSocketId, room.code);

    let roundData = null;
    if (room.status === 'playing' && room.currentRound && !foundPlayer.pendingNextRound) {
      const round = room.currentRound;
      const elapsedSec = ((room.paused ? room.paused.since : Date.now()) - round.startedAt) / 1000;
      const remainingDuration = Math.max(1, Math.ceil(round.duration - elapsedSec));
      const questionLabel = getQuestionLabel(round.category);

      roundData = {
        roundIndex: room.currentRoundIndex + 1,
        totalRounds: room.gameTotalRounds || room.settings.totalRounds,
        gameMode: room.settings.gameMode,
        difficulty: room.settings.difficulty || 'normal',
        lives: foundPlayer.lives !== undefined ? foundPlayer.lives : (room.settings.survivalLives || 3),
        isEliminated: Boolean(foundPlayer.isEliminated),
        teamId: foundPlayer.teamId || 'red',
        teamScores: this.getTeamScores(room),
        isAnime: round.isAnime,
        isDisney: round.isDisney,
        isCinema: round.isCinema,
        isSeries: round.isSeries,
        isGaming: round.isGaming,
        questionLabel,
        options: round.options.map((opt, idx) => ({
          id: opt.id,
          index: idx,
          title: opt.title,
          artist: opt.artist
        })),
        duration: remainingDuration,
        ...(room.hostless ? {
          audioPreview: this.audioUrlFor(room, round.track)
        } : {}),
        hasAnswered: Boolean(foundPlayer.hasAnswered),
        lastOptionId: foundPlayer.lastAnswer ? foundPlayer.lastAnswer.optionId : null
      };
    }

    return { room, player: foundPlayer, roundData };
  }

  // L'écran hôte a perdu la connexion : la partie est mise en pause et le salon l'attend.
  holdForHost(room) {
    room.hostSocketId = null;
    room.hostAway = true;
    if (!room.paused && this.suspendGame(room, 'host_lost')) room.pausedByHostLoss = true;
    room.hostAwayTimer = setTimeout(() => {
      if (!this.rooms.has(room.code) || !room.hostAway) return;
      this.io.to(room.code).emit('room_closed', { message: 'L\'écran hôte ne s\'est pas reconnecté.' });
      this.destroyRoom(room);
    }, HOST_GRACE_MS);
    if (room.hostAwayTimer.unref) room.hostAwayTimer.unref();
  }

  // Retour de l'écran hôte. Le serveur n'a pas forcément encore remarqué la coupure :
  // l'ancienne connexion est alors remplacée.
  rejoinHost(roomCode, socketId, hostToken) {
    const room = this.getRoom(roomCode);
    if (!room || !room.hostToken || typeof hostToken !== 'string' || room.hostToken !== hostToken) {
      throw new Error('Ce salon n\'est plus ouvert.');
    }
    if (room.hostSocketId === socketId) return room;
    if (this.getRoomBySocket(socketId)) this.leaveCurrentRoom(socketId);
    if (room.hostSocketId) {
      this.socketToRoom.delete(room.hostSocketId);
      const old = this.io.sockets.sockets.get(room.hostSocketId);
      if (old) {
        old.leave(room.code);
        old.emit('host_replaced');
      }
    }
    if (room.hostAwayTimer) clearTimeout(room.hostAwayTimer);
    room.hostAwayTimer = null;
    room.hostAway = false;
    room.hostSocketId = socketId;
    this.socketToRoom.set(socketId, room.code);
    this.touch(room);
    return room;
  }

  // Remet l'écran hôte là où en est la partie, puis la relance si la coupure l'avait suspendue.
  restoreHostView(room) {
    if (room.startWhenHostBack) {
      room.startWhenHostBack = false;
      this.beginCountdown(room);
      return;
    }
    const inGame = ['playing', 'round_result', 'game_over'].includes(room.status);
    if (!inGame || !room.hostView) return;

    const { event, payload } = room.hostView;
    const round = room.currentRound;
    const now = room.paused ? room.paused.since : Date.now();
    const elapsedMs = room.status === 'playing' ? Math.max(0, now - round.startedAt) : 0;
    const fresh = { ...payload, restored: true, elapsedMs };
    if (room.status === 'playing') {
      fresh.players = this.getPlayersList(room);
      fresh.allAnswered = this.haveAllPlayersAnswered(room);
    } else if (room.status === 'round_result') {
      fresh.leaderboard = this.getPlayersList(room);
    }
    this.io.to(room.hostSocketId).emit(event, fresh);
    if (room.status === 'game_over') return;

    if (room.paused && room.pausedByHostLoss) {
      this.continueGame(room);
    } else if (room.paused) {
      this.io.to(room.hostSocketId).emit('game_paused', { phase: room.paused.phase });
    } else if (room.status === 'playing') {
      this.io.to(room.hostSocketId).emit('game_resumed', {
        phase: 'playing',
        remainingMs: Math.max(0, round.duration * 1000 - elapsedMs),
        duration: round.duration
      });
    }
  }

  removeSocket(socketId, reason = '') {
    const roomCode = this.socketToRoom.get(socketId);
    if (!roomCode) return null;

    const room = this.rooms.get(roomCode);
    this.socketToRoom.delete(socketId);
    if (!room) return null;

    if (room.hostSocketId === socketId) {
      if (CONNECTION_LOST_REASONS.has(reason)) {
        this.holdForHost(room);
        return { type: 'host_away', roomCode };
      }
      this.io.to(room.code).emit('room_closed', { message: 'L\'hôte a quitté la partie.' });
      this.destroyRoom(room);
      return { type: 'host_left', roomCode };
    }

    if (room.players.has(socketId)) {
      const player = room.players.get(socketId);
      player.connected = false;
      if (room.hostless) this.broadcastHostlessPlayers(room);
      if (room.status === 'playing') {
        this.checkAllPlayersAnswered(room);
      }
      const graceMs = room.status === 'lobby' ? 15000 : 180000;

      if (player.disconnectTimer) clearTimeout(player.disconnectTimer);
      player.disconnectTimer = setTimeout(() => {
        if (!this.rooms.has(room.code)) return;
        const current = room.players.get(player.id);
        if (!current || current.connected) return;
        this.noteDeparture(room, player);
        room.players.delete(player.id);
        this.socketToRoom.delete(player.id);
        this.releasePhoto(player.avatar);
        this.touch(room);

        // Salon sans écran devenu vide : il est supprimé.
        if (room.hostless && room.players.size === 0) {
          this.destroyRoom(room);
          return;
        }

        this.emitToHost(room, 'player_left', {
          playerId: player.id,
          nickname: player.nickname,
          players: this.getPlayersList(room)
        });

        if (room.status === 'playing') {
          this.checkAllPlayersAnswered(room);
        }
      }, graceMs);

      return { type: 'player_disconnected', roomCode, player };
    }

    return null;
  }

  getActiveTeamIds(room) {
    const count = room.settings.teamCount === 4 ? 4 : 2;
    return ['red', 'blue', 'green', 'yellow'].slice(0, count);
  }

  getNextBalancedTeam(room) {
    const activeIds = this.getActiveTeamIds(room);
    const counts = {};
    activeIds.forEach(id => { counts[id] = 0; });
    for (const player of room.players.values()) {
      if (player.teamId && counts[player.teamId] !== undefined) {
        counts[player.teamId] += 1;
      }
    }
    let minId = activeIds[0];
    let minCount = Infinity;
    for (const id of activeIds) {
      if (counts[id] < minCount) {
        minCount = counts[id];
        minId = id;
      }
    }
    return minId;
  }

  getTeamScores(room) {
    const activeIds = this.getActiveTeamIds(room);
    return activeIds.map(tid => {
      const members = Array.from(room.players.values()).filter(p => p.teamId === tid);
      const totalScore = members.reduce((sum, p) => sum + (p.score || 0), 0);
      const answeredCount = members.filter(p => p.hasAnswered).length;
      return {
        ...TEAM_CONFIG[tid],
        score: totalScore,
        playerCount: members.length,
        answeredCount,
        // Sans avatar : ces scores partent à chaque réponse, les photos les rendraient très lourds.
        players: members.map(m => ({
          id: m.id,
          nickname: m.nickname,
          score: m.score,
          streak: m.streak,
          hasAnswered: m.hasAnswered
        }))
      };
    }).sort((a, b) => b.score - a.score);
  }

  setPlayerTeam(roomCode, socketId, teamId) {
    const room = this.getRoom(roomCode);
    if (!room || room.status !== 'lobby') return;
    const player = room.players.get(socketId);
    if (!player) return;
    const activeIds = this.getActiveTeamIds(room);
    if (!activeIds.includes(teamId)) return;
    player.teamId = teamId;
    this.io.to(room.code).emit('lobby_update', {
      players: this.getPlayersList(room),
      teamScores: this.getTeamScores(room),
      settings: room.settings
    });
    this.emitToHost(room, 'player_joined', {
      players: this.getPlayersList(room),
      teamScores: this.getTeamScores(room)
    });
  }

  updatePlayerAvatar(socketId, newAvatar) {
    const targetRoom = this.getRoomBySocket(socketId);
    const targetPlayer = targetRoom ? targetRoom.players.get(socketId) : null;
    if (!targetRoom || !targetPlayer) return null;
    const cleanAvatar = sanitizeAvatar(newAvatar);
    const previousAvatar = targetPlayer.avatar;
    targetPlayer.avatar = cleanAvatar;
    if (previousAvatar !== cleanAvatar) this.releasePhoto(previousAvatar);
    this.io.to(targetRoom.code).emit('lobby_update', {
      players: this.getPlayersList(targetRoom),
      teamScores: this.getTeamScores(targetRoom),
      settings: targetRoom.settings
    });
    this.emitToHost(targetRoom, 'player_joined', {
      players: this.getPlayersList(targetRoom),
      teamScores: this.getTeamScores(targetRoom)
    });
    return { room: targetRoom, player: targetPlayer };
  }

  balanceTeams(roomCode) {
    const room = this.getRoom(roomCode);
    if (!room || room.status !== 'lobby') return;
    const activeIds = this.getActiveTeamIds(room);
    const playersList = Array.from(room.players.values());
    playersList.forEach((p, idx) => {
      p.teamId = activeIds[idx % activeIds.length];
    });
    this.io.to(room.code).emit('lobby_update', {
      players: this.getPlayersList(room),
      teamScores: this.getTeamScores(room),
      settings: room.settings
    });
    this.emitToHost(room, 'player_joined', {
      players: this.getPlayersList(room),
      teamScores: this.getTeamScores(room)
    });
  }

  // Fiche d'un joueur telle que la voient les autres appareils : liste blanche des champs
  // (jamais de jeton de reconnexion ni d'identifiant de compte), photo remplacée par un lien.
  publicPlayer(room, p) {
    return {
      id: p.id,
      isRegistered: Boolean(p.userId),
      nickname: p.nickname,
      avatar: publicAvatar(p.avatar),
      score: p.score,
      streak: p.streak,
      level: p.level || 1,
      title: p.title || 'Novice',
      badge: p.badge || 'music',
      hasAnswered: p.hasAnswered,
      lives: p.lives !== undefined ? p.lives : (room.settings.survivalLives || 3),
      isEliminated: Boolean(p.isEliminated),
      teamId: p.teamId || 'red',
      connected: p.connected !== false,
      pendingNextRound: Boolean(p.pendingNextRound),
      joinedMidGame: Boolean(p.joinedMidGame)
    };
  }

  // Fiche envoyée au joueur lui-même : la même que pour les autres, avec sa propre photo et son
  // jeton de reconnexion. Rien sur la justesse de sa réponse en cours.
  ownPlayer(room, p) {
    return { ...this.publicPlayer(room, p), avatar: p.avatar, reconnectToken: p.reconnectToken };
  }

  getPlayersList(room) {
    return Array.from(room.players.values()).map(p => this.publicPlayer(room, p)).sort((a, b) => {
      if (room.settings.gameMode === 'survival') {
        if (a.isEliminated !== b.isEliminated) {
          return a.isEliminated ? 1 : -1;
        }
        if (b.lives !== a.lives) {
          return b.lives - a.lives;
        }
      }
      return b.score - a.score;
    });
  }

  updateSettings(roomCode, settings) {
    const room = this.getRoom(roomCode);
    if (!room || room.status !== 'lobby') return;
    if (!settings || typeof settings !== 'object') return;

    if (settings.gameMode &&['classic', 'survival', 'teams'].includes(settings.gameMode)) {
      room.settings.gameMode = settings.gameMode;
      if (settings.gameMode === 'teams') {
        const activeIds = this.getActiveTeamIds(room);
        const playersList = Array.from(room.players.values());
        playersList.forEach((p, idx) => {
          if (!p.teamId || !activeIds.includes(p.teamId)) {
            p.teamId = activeIds[idx % activeIds.length];
          }
        });
      }
    }
    if (typeof settings.difficulty === 'string' && Object.hasOwn(DIFFICULTIES, settings.difficulty)) {
      room.settings.difficulty = settings.difficulty;
    }
    if (settings.survivalLives) {
      room.settings.survivalLives = [1, 3, 5].includes(Number(settings.survivalLives)) ? Number(settings.survivalLives) : 3;
      for (const p of room.players.values()) {
        p.lives = room.settings.survivalLives;
      }
    }
    if (settings.teamCount) {
      room.settings.teamCount = [2, 4].includes(Number(settings.teamCount)) ? Number(settings.teamCount) : 2;
      const activeIds = this.getActiveTeamIds(room);
      for (const p of room.players.values()) {
        if (!activeIds.includes(p.teamId)) {
          p.teamId = activeIds[0];
        }
      }
    }

    const clampInt = (value, min, max, fallback) => {
      const n = Math.round(Number(value));
      return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    };
    if (settings.totalRounds !== undefined) room.settings.totalRounds = clampInt(settings.totalRounds, 1, 30, room.settings.totalRounds);
    if (settings.roundDuration !== undefined) room.settings.roundDuration = clampInt(settings.roundDuration, 5, 45, room.settings.roundDuration);
    if (settings.revealDuration !== undefined) room.settings.revealDuration = clampInt(settings.revealDuration, 1, 15, room.settings.revealDuration);
    if (typeof settings.themeId === 'string' && THEMES.some(t => t.id === settings.themeId)) {
      room.themeId = settings.themeId;
    }
    if (settings.customPlaylistId !== undefined) {
      room.customPlaylistId = typeof settings.customPlaylistId === 'string'
        ? settings.customPlaylistId.trim().substring(0, 200)
        : null;
    }

    this.io.to(room.code).emit('settings_updated', {
      settings: room.settings,
      themeId: room.themeId,
      customPlaylistId: room.customPlaylistId,
      teamScores: this.getTeamScores(room),
      players: this.getPlayersList(room)
    });

    return room;
  }

  async startGame(roomCode) {
    const room = this.getRoom(roomCode);
    if (!room) throw new Error('Salon introuvable');
    // Double-clic ou relance en pleine partie : on ignore sans erreur pour ne pas perturber l'écran hôte.
    if (room.status !== 'lobby') return;
    if (room.players.size === 0) throw new Error('Il faut au moins 1 joueur pour lancer !');

    // Verrou pendant le chargement des morceaux : empêche un double lancement.
    room.status = 'loading';
    this.touch(room);
    // Numéro de ce lancement : si l'hôte annule puis relance pendant le chargement, l'ancien
    // lancement s'arrête au lieu de démarrer une deuxième partie en parallèle.
    const launchId = (room.launchId || 0) + 1;
    room.launchId = launchId;
    let tracks;
    try {
      tracks = await getTracksForTheme(room.themeId, room.customPlaylistId);
    } catch (err) {
      if (room.launchId !== launchId) return;
      if (this.rooms.has(room.code) && room.status === 'loading') room.status = 'lobby';
      throw err;
    }
    // L'hôte a pu quitter ou annuler pendant le chargement.
    if (!this.rooms.has(room.code) || room.status !== 'loading' || room.launchId !== launchId) return;
    room.tracksPool = tracks;

    // Nombre de manches effectif pour cette partie, sans écraser le réglage de l'hôte.
    const totalRounds = Math.min(room.settings.totalRounds, tracks.length);
    room.gameTotalRounds = totalRounds;

    if (!room.playedTrackIds || room.lastThemeId !== room.themeId) {
      room.playedTrackIds = new Set();
      room.lastThemeId = room.themeId;
    }

    let availableTracks = room.tracksPool.filter(t => !room.playedTrackIds.has(t.id));
    if (availableTracks.length < totalRounds) {
      room.playedTrackIds.clear();
      availableTracks = room.tracksPool;
    }

    room.gameTracks = room.themeId === 'mix'
      ? pickMixTracks(availableTracks, totalRounds)
      : shuffleArray(availableTracks).slice(0, totalRounds);
    room.gameTotalRounds = room.gameTracks.length;
    for (const t of room.gameTracks) {
      room.playedTrackIds.add(t.id);
    }
    room.currentRoundIndex = 0;
    room.roundHistory = [];
    room.departed = new Map();
    room.audioUrls = new Map();

    for (const player of room.players.values()) {
      player.roundResults = [];
      player.score = 0;
      player.streak = 0;
      player.correctAnswersCount = 0;
      player.hasAnswered = false;
      player.lastAnswer = null;
      player.lives = room.settings.survivalLives || 3;
      player.isEliminated = false;
      player.eliminatedAtRound = null;
      player.teamScoreContributed = 0;
      player.scoreHistory = [0];
      if (!player.teamId) {
        player.teamId = this.getNextBalancedTeam(room);
      }
      player.gameStats = {
        correctCount: 0,
        wrongCount: 0,
        totalAnswerTimeMs: 0,
        correctTimes: [],
        bestStreak: 0,
        lateAnswersCount: 0,
        fastestAnswerMs: Infinity
      };
    }

    // Le lien d'extrait du 1er morceau est demandé à Deezer pendant le compte à rebours.
    this.warmTrackPreview(room.gameTracks[0]);

    room.status = 'countdown';
    this.beginCountdown(room);
  }

  beginCountdown(room) {
    this.io.to(room.code).emit('game_countdown', { duration: 3 });
    if (room.countdownTimer) {
      clearTimeout(room.countdownTimer);
    }
    room.countdownTimer = setTimeout(() => {
      room.countdownTimer = null;
      if (room.status !== 'countdown') return;
      // Pas d'écran hôte pour jouer la musique : la première manche attend son retour.
      if (room.hostAway) {
        room.startWhenHostBack = true;
        return;
      }
      this.startRound(room);
    }, 3800);
  }

  startRound(room) {
    this.clearRoomTimer(room);

    const currentTrack = room.gameTracks[room.currentRoundIndex];
    if (!currentTrack) {
      this.endGame(room);
      return;
    }

    const category = getTrackCategory(currentTrack, room.themeId);
    const { isAnime, isDisney, isCinema, isSeries, isGaming } = getCategoryFlags(category);
    // En Mix, les leurres viennent du même thème que le morceau joué.
    const optionsPool = currentTrack.sourceTheme
      ? room.tracksPool.filter(t => t.sourceTheme === currentTrack.sourceTheme)
      : room.tracksPool;
    // Chaque proposition reçoit un identifiant aléatoire propre à la manche : l'identifiant
    // Deezer (ou « fb_... » pour un leurre de secours) trahissait la bonne réponse.
    const shuffledOptions = buildRoundOptions(currentTrack, optionsPool, category, room.settings.difficulty)
      .map(opt => ({ ...opt, sourceId: opt.id, id: crypto.randomBytes(8).toString('hex') }));
    const correctOption = shuffledOptions.find(opt => String(opt.sourceId) === String(currentTrack.id));
    const audioUrl = this.audioUrlFor(room, currentTrack);
    const themeLabel = getThemeName(currentTrack.sourceTheme || room.themeId);

    for (const player of room.players.values()) {
      player.hasAnswered = false;
      player.lastAnswer = null;
      player.pendingNextRound = false;
    }

    const duration = room.settings.roundDuration;
    const startedAt = Date.now();

    room.currentRound = {
      track: currentTrack,
      options: shuffledOptions,
      correctId: correctOption ? correctOption.id : null,
      startedAt,
      duration,
      category,
      isAnime,
      isDisney,
      isCinema,
      isSeries,
      isGaming,
      answers: new Map()
    };

    room.status = 'playing';

    this.emitToHost(room, 'round_start_host', {
      roundIndex: room.currentRoundIndex + 1,
      totalRounds: room.gameTotalRounds,
      gameMode: room.settings.gameMode,
      difficulty: room.settings.difficulty || 'normal',
      teamScores: this.getTeamScores(room),
      survivorsCount: Array.from(room.players.values()).filter(p => !p.isEliminated).length,
      audioPreview: audioUrl,
      themeLabel,
      isAnime,
      isDisney,
      isCinema,
      isSeries,
      isGaming,
      duration,
      players: this.getPlayersList(room)
    });

    const questionLabel = getQuestionLabel(category);

    for (const [socketId, player] of room.players) {
      this.io.to(socketId).emit('round_start_player', {
        roundIndex: room.currentRoundIndex + 1,
        totalRounds: room.gameTotalRounds,
        gameMode: room.settings.gameMode,
        difficulty: room.settings.difficulty || 'normal',
        lives: player.lives !== undefined ? player.lives : (room.settings.survivalLives || 3),
        isEliminated: Boolean(player.isEliminated),
        teamId: player.teamId || 'red',
        teamScores: this.getTeamScores(room),
        isAnime,
        isDisney,
        isCinema,
        isSeries,
        isGaming,
        questionLabel,
        options: shuffledOptions.map((opt, idx) => ({
          id: opt.id,
          index: idx,
          title: opt.title,
          artist: opt.artist
        })),
        duration,
        ...(room.hostless ? {
          audioPreview: audioUrl
        } : {})
      });
    }

    this.scheduleRoomTimer(room, duration * 1000 + ROUND_GRACE_MS, () => this.endRound(room));
  }

  // Minuteur unique du salon (fin de manche, fin de révélation) : on mémorise son échéance
  // et son action pour pouvoir le suspendre puis le reprendre (pause de la partie).
  scheduleRoomTimer(room, delayMs, action) {
    if (room.roundTimer) clearTimeout(room.roundTimer);
    room.roundTimerEndsAt = Date.now() + delayMs;
    room.roundTimerAction = action;
    room.roundTimer = setTimeout(() => {
      room.roundTimer = null;
      room.roundTimerAction = null;
      action();
    }, delayMs);
  }

  clearRoomTimer(room) {
    if (room.roundTimer) clearTimeout(room.roundTimer);
    room.roundTimer = null;
    room.roundTimerAction = null;
    room.paused = null;
    room.pausedByHostLoss = false;
  }

  setRoomLocked(roomCode, socketId, locked) {
    const room = this.getRoom(roomCode);
    if (!room || !this.canControlRoom(room, socketId)) return false;
    room.locked = Boolean(locked);
    this.io.to(room.code).emit('room_lock_changed', { locked: room.locked });
    return true;
  }

  // Exclusion par l'hôte : le joueur est retiré et ne peut plus revenir dans ce salon,
  // ni avec le même pseudo, ni avec le même compte, ni depuis le même appareil (identifiant
  // gardé par le navigateur), ni, sur un réseau local, depuis la même adresse IP.
  kickPlayer(roomCode, socketId, playerId) {
    const room = this.getRoom(roomCode);
    if (!this.canControlRoom(room, socketId) || typeof playerId !== 'string' || playerId === socketId) return null;
    const player = room.players.get(playerId);
    if (!player) return null;

    if (player.disconnectTimer) clearTimeout(player.disconnectTimer);
    this.noteDeparture(room, player);
    room.players.delete(playerId);
    this.socketToRoom.delete(playerId);
    this.releasePhoto(player.avatar);

    if (!room.kicked) room.kicked = { nicknames: new Set(), userIds: new Set(), devices: new Set(), ips: new Set() };
    room.kicked.nicknames.add(player.nickname.toLowerCase());
    if (player.userId) room.kicked.userIds.add(player.userId);
    const origin = this.playerOrigins.get(player) || {};
    if (origin.deviceId) room.kicked.devices.add(origin.deviceId);
    if (isLanAddress(origin.ip)) room.kicked.ips.add(origin.ip.replace(/^::ffff:/i, ''));

    this.io.to(playerId).emit('kicked', { message: 'L\'hôte t\'a exclu du salon.' });
    const kickedSocket = this.io.sockets.sockets.get(playerId);
    if (kickedSocket) kickedSocket.leave(room.code);

    this.emitToHost(room, 'player_left', {
      playerId,
      nickname: player.nickname,
      kicked: true,
      players: this.getPlayersList(room),
      teamScores: this.getTeamScores(room)
    });
    if (room.status === 'playing') this.checkAllPlayersAnswered(room);
    return player;
  }

  isKicked(room, nickname, userId, deviceId = null, ip = null) {
    const k = room.kicked;
    if (!k) return false;
    return k.nicknames.has(String(nickname).toLowerCase())
      || Boolean(userId && k.userIds.has(userId))
      || Boolean(deviceId && k.devices.has(deviceId))
      || Boolean(isLanAddress(ip) && k.ips.has(ip.replace(/^::ffff:/i, '')));
  }

  canControlRoom(room, socketId) {
    if (!room || !socketId) return false;
    return room.hostSocketId === socketId || Boolean(room.hostless && room.leaderId === socketId);
  }

  // Pause : possible pendant une manche ou la révélation. Le temps restant est conservé
  // et les réponses sont refusées jusqu'à la reprise.
  pauseGame(roomCode, socketId) {
    const room = this.getRoom(roomCode);
    if (!this.canControlRoom(room, socketId) || room.paused) return false;
    return this.suspendGame(room);
  }

  suspendGame(room, reason = null) {
    if (room.status !== 'playing' && room.status !== 'round_result') return false;
    if (!room.roundTimerAction) return false;

    const remainingMs = Math.max(0, room.roundTimerEndsAt - Date.now());
    clearTimeout(room.roundTimer);
    room.roundTimer = null;
    room.paused = { since: Date.now(), remainingMs, action: room.roundTimerAction, phase: room.status };
    this.io.to(room.code).emit('game_paused', { phase: room.status, reason });
    return true;
  }

  resumeGame(roomCode, socketId) {
    const room = this.getRoom(roomCode);
    if (!this.canControlRoom(room, socketId) || !room.paused) return false;
    return this.continueGame(room);
  }

  continueGame(room) {
    const { since, remainingMs, action, phase } = room.paused;
    room.paused = null;
    room.pausedByHostLoss = false;
    // Le temps de pause ne compte pas dans le temps de réponse (ni dans les points de rapidité).
    if (phase === 'playing' && room.currentRound) {
      room.currentRound.startedAt += Date.now() - since;
    }
    this.scheduleRoomTimer(room, remainingMs, action);
    this.io.to(room.code).emit('game_resumed', {
      phase,
      remainingMs: phase === 'playing' ? Math.max(0, remainingMs - ROUND_GRACE_MS) : remainingMs,
      duration: room.currentRound ? room.currentRound.duration : null
    });
    return true;
  }

  submitAnswer(roomCode, socketId, optionId, clientTimestamp) {
    const room = this.getRoom(roomCode);
    if (!room || room.status !== 'playing' || !room.currentRound || room.paused) return;

    const player = room.players.get(socketId);
    // Un joueur arrivé pendant la manche n'a pas reçu les propositions : il joue à la suivante.
    if (!player || player.hasAnswered || player.pendingNextRound) return;

    const round = room.currentRound;
    const now = Date.now();
    const responseTimeMs = Math.max(100, now - round.startedAt);
    if (typeof optionId !== 'string' || !round.options.some(opt => opt.id === optionId)) return;
    const isCorrect = Boolean(round.correctId) && optionId === round.correctId;

    const isSurvival = room.settings.gameMode === 'survival';
    const isSpectator = isSurvival && Boolean(player.isEliminated);

    let pointsEarned = 0;
    if (isCorrect && !isSpectator) {
      const totalTimeMs = round.duration * 1000;
      const speedFactor = Math.max(0, 1 - (responseTimeMs / totalTimeMs));
      const multiplier = getDifficulty(room.settings.difficulty).pointsMultiplier;
      const basePoints = Math.round((500 + (500 * speedFactor)) * multiplier);
      const streakBonus = Math.min(200, player.streak * 50);
      pointsEarned = basePoints + streakBonus;
    }

    // Seul le choix est enregistré ici. Score, série, vies et XP ne changent qu'à la révélation
    // (settleAnswer) : sinon ils trahiraient la bonne réponse pendant que d'autres cherchent encore.
    player.hasAnswered = true;
    player.lastAnswer = {
      isCorrect,
      pointsEarned,
      responseTimeMs,
      optionId,
      isSpectator
    };

    round.answers.set(socketId, player.lastAnswer);

    this.io.to(socketId).emit('answer_received', { hasAnswered: true, isSpectator });

    const activePlayers = this.getActivePlayers(room);

    // Pas de liste complète des joueurs ici : elle contient les avatars (jusqu'à 150 Ko chacun)
    // et l'hôte n'en a pas besoin à chaque réponse.
    this.emitToHost(room, 'player_answered', {
      playerId: socketId,
      answeredCount: round.answers.size,
      totalPlayers: room.players.size,
      activePlayersCount: activePlayers.length,
      allAnswered: this.haveAllPlayersAnswered(room),
      teamScores: this.getTeamScores(room)
    });
    if (room.hostless) this.checkAllPlayersAnswered(room);
  }

  // Applique la réponse d'un joueur à la fin de la manche : points, série, vies, statistiques, XP.
  settleAnswer(room, player) {
    const answer = player.lastAnswer;
    // Les éliminés (spectateurs) ne comptent pas dans les stats ni les récompenses.
    if (!answer || answer.settled || answer.isSpectator) return null;
    answer.settled = true;
    const { isCorrect, pointsEarned, responseTimeMs } = answer;

    if (isCorrect) {
      player.score += pointsEarned;
      player.streak += 1;
      player.correctAnswersCount = (player.correctAnswersCount || 0) + 1;
      if (room.settings.gameMode === 'teams') {
        player.teamScoreContributed = (player.teamScoreContributed || 0) + pointsEarned;
      }
    } else {
      player.streak = 0;
      if (room.settings.gameMode === 'survival') this.loseLife(room, player);
    }

    if (!player.gameStats) player.gameStats = createGameStats();
    const stats = player.gameStats;
    stats.totalAnswerTimeMs += responseTimeMs;
    if (responseTimeMs > (room.currentRound.duration - 4) * 1000) stats.lateAnswersCount += 1;
    if (isCorrect) {
      stats.correctCount += 1;
      stats.correctTimes.push(responseTimeMs);
      stats.fastestAnswerMs = Math.min(stats.fastestAnswerMs, responseTimeMs);
    } else {
      stats.wrongCount += 1;
    }
    stats.bestStreak = Math.max(stats.bestStreak, player.streak);

    if (!player.userId) return null;
    const progression = accountManager.recordRoundAnswer(player.userId, {
      isCorrect,
      responseTimeMs,
      streak: player.streak,
      themeId: room.themeId
    });
    if (progression && progression.levelInfo) {
      player.level = progression.levelInfo.level;
      player.title = progression.levelInfo.title;
      player.badge = progression.levelInfo.badge;
    }
    return progression;
  }

  loseLife(room, player) {
    player.lives = Math.max(0, (player.lives || 1) - 1);
    if (player.lives === 0) {
      player.isEliminated = true;
      player.eliminatedAtRound = room.currentRoundIndex + 1;
    }
  }

  // ===== Joueurs ayant vraiment participé (pour les victoires du classement global) =====
  // Il faut avoir répondu à au moins un tiers des manches jouées (une seule réponse suffit à un
  // joueur éliminé en survie) : un figurant qui répond une fois ne fabrique pas une victoire.
  // Un joueur parti en cours de route compte encore : son départ n'annule pas la victoire.
  noteDeparture(room, player) {
    if (!room.departed || room.status === 'lobby' || room.status === 'game_over') return;
    const identity = this.identityOf(player);
    const answered = this.answeredCount(player) + ((room.departed.get(identity) || {}).answered || 0);
    room.departed.set(identity, { answered, isEliminated: Boolean(player.isEliminated) });
  }

  identityOf(player) {
    const origin = this.playerOrigins.get(player) || {};
    return player.userId || origin.deviceId || player.reconnectToken;
  }

  answeredCount(player) {
    return player.gameStats ? player.gameStats.correctCount + player.gameStats.wrongCount : 0;
  }

  getParticipants(room) {
    const roundsPlayed = (room.roundHistory && room.roundHistory.length) || room.gameTotalRounds || 1;
    const needed = Math.max(1, Math.ceil(roundsPlayed / 3));
    const totals = new Map(room.departed || []);
    for (const player of room.players.values()) {
      const identity = this.identityOf(player);
      const before = totals.get(identity);
      totals.set(identity, {
        answered: this.answeredCount(player) + (before ? before.answered : 0),
        isEliminated: Boolean(player.isEliminated)
      });
    }
    const participants = new Set();
    for (const [identity, { answered, isEliminated }] of totals) {
      if (answered >= (isEliminated ? 1 : needed)) participants.add(identity);
    }
    return participants;
  }

  skipRound(roomCode, socketId) {
    const room = this.getRoom(roomCode);
    if (!room || room.status !== 'playing' || !this.canControlRoom(room, socketId)) return;
    this.endRound(room);
  }

  // Mémorise le résumé de la manche pour le récapitulatif de fin de partie.
  recordRoundHistory(room, round) {
    const track = round.track;
    const category = round.category ? CATEGORIES[round.category] : null;
    let correctCount = 0;
    let answeredCount = 0;
    let fastest = null;
    for (const player of room.players.values()) {
      if (player.pendingNextRound) continue;
      if (!Array.isArray(player.roundResults)) player.roundResults = [];
      const answer = player.lastAnswer;
      player.roundResults.push({
        round: room.currentRoundIndex + 1,
        answered: Boolean(answer),
        isCorrect: Boolean(answer && answer.isCorrect),
        points: answer ? answer.pointsEarned : 0
      });
      if (!answer) continue;
      answeredCount += 1;
      if (answer.isCorrect) {
        correctCount += 1;
        if (!fastest || answer.responseTimeMs < fastest.ms) {
          fastest = { nickname: player.nickname, ms: answer.responseTimeMs };
        }
      }
    }
    if (!Array.isArray(room.roundHistory)) room.roundHistory = [];
    room.roundHistory.push({
      round: room.currentRoundIndex + 1,
      answer: category ? track[category.field] : null,
      answerLabel: category ? category.optionLabel : null,
      title: track.title,
      artist: track.artist,
      cover: coverLink(track),
      deezerUrl: /^\d+$/.test(String(track.id)) ? `https://www.deezer.com/track/${track.id}` : null,
      correctCount,
      answeredCount,
      fastest
    });
  }

  // Met en cache le lien d'extrait Deezer d'un morceau à l'avance (sans attendre le résultat).
  warmTrackPreview(track) {
    if (!track || !/^\d+$/.test(String(track.id))) return;
    getFreshTrackPreview(track.id).catch(() => {});
  }

  // Joueurs attendus pour la manche : connectés, et non éliminés en mode survie.
  getActivePlayers(room) {
    const isSurvival = room.settings.gameMode === 'survival';
    return Array.from(room.players.values())
      .filter(p => p.connected !== false && !p.pendingNextRound && !(isSurvival && p.isEliminated));
  }

  haveAllPlayersAnswered(room) {
    const active = this.getActivePlayers(room);
    return active.length > 0 && active.every(p => p.hasAnswered);
  }

  // Appelé quand un joueur part : il ne doit plus bloquer l'affichage du bouton « passer ».
  checkAllPlayersAnswered(room) {
    if (!room.currentRound || room.status !== 'playing') return;
    if (this.haveAllPlayersAnswered(room)) {
      if (room.hostless && !room.paused) {
        this.scheduleRoomTimer(room, HOSTLESS_ALL_ANSWERED_DELAY_MS, () => this.endRound(room));
      }
      this.emitToHost(room, 'all_players_answered');
    }
  }

  endRound(room) {
    this.clearRoomTimer(room);

    room.status = 'round_result';
    const round = room.currentRound;
    const correctTrack = round.track;

    const progressions = new Map();
    for (const [socketId, player] of room.players) {
      const progression = this.settleAnswer(room, player);
      if (progression) progressions.set(socketId, progression);
      if (room.settings.gameMode === 'survival' && !player.isEliminated && !player.hasAnswered && !player.pendingNextRound) {
        this.loseLife(room, player);
      }
    }

    for (const player of room.players.values()) {
      if (!Array.isArray(player.scoreHistory)) {
        player.scoreHistory = [0];
      }
      player.scoreHistory.push(player.score);
    }

    this.recordRoundHistory(room, round);

    const leaderboard = this.getPlayersList(room);
    const survivors = Array.from(room.players.values()).filter(p => !p.isEliminated);
    const wasMultiplayer = room.players.size >= 2;
    const isBattleRoyaleOver = room.settings.gameMode === 'survival' && wasMultiplayer && (survivors.length <= 1);
    if (room.currentRound) {
      room.currentRound.isBattleRoyaleOver = isBattleRoyaleOver;
    }

    // Morceau suivant : le serveur prépare son lien et l'hôte le télécharge pendant la révélation.
    const hasNextRound = !isBattleRoyaleOver && room.currentRoundIndex + 1 < room.gameTotalRounds;
    const nextTrack = hasNextRound ? room.gameTracks[room.currentRoundIndex + 1] : null;
    this.warmTrackPreview(nextTrack);

    this.emitToHost(room, 'round_ended_host', {
      track: {
        id: correctTrack.id,
        title: correctTrack.title,
        artist: correctTrack.artist,
        anime: correctTrack.anime || null,
        disney: correctTrack.disney || null,
        cinema: correctTrack.cinema || null,
        series: correctTrack.series || null,
        gaming: correctTrack.gaming || null,
        isAnime: Boolean(correctTrack.isAnime || round.isAnime),
        isDisney: Boolean(correctTrack.isDisney || round.isDisney),
        isCinema: Boolean(correctTrack.isCinema || round.isCinema),
        isSeries: Boolean(correctTrack.isSeries || round.isSeries),
        isGaming: Boolean(correctTrack.isGaming || round.isGaming),
        cover: coverLink(correctTrack)
      },
      leaderboard,
      teamScores: this.getTeamScores(room),
      survivorsCount: survivors.length,
      totalSurvivorsStart: room.players.size,
      isBattleRoyaleOver,
      revealDuration: room.settings.revealDuration,
      gameMode: room.settings.gameMode,
      nextAudioPreview: nextTrack ? this.audioUrlFor(room, nextTrack) : null
    });

    for (const [socketId, player] of room.players) {
      // Arrivé pendant cette manche : rien à révéler, il reste sur l'écran d'attente.
      if (player.pendingNextRound) continue;
      const answer = player.lastAnswer || { isCorrect: false, pointsEarned: 0 };
      const rank = leaderboard.findIndex(p => p.id === socketId) + 1;

      this.io.to(socketId).emit('round_ended_player', {
        isCorrect: answer.isCorrect,
        pointsEarned: answer.pointsEarned,
        totalScore: player.score,
        streak: player.streak,
        lives: player.lives,
        isEliminated: Boolean(player.isEliminated),
        rank,
        teamId: player.teamId,
        teamScores: this.getTeamScores(room),
        gameMode: room.settings.gameMode,
        ...(room.hostless ? {
          cover: coverLink(correctTrack),
          nextAudioPreview: nextTrack ? this.audioUrlFor(room, nextTrack) : null
        } : {}),
        correctTrack: {
          title: correctTrack.title,
          artist: correctTrack.artist,
          anime: correctTrack.anime || null,
          disney: correctTrack.disney || null,
          cinema: correctTrack.cinema || null,
          series: correctTrack.series || null,
          gaming: correctTrack.gaming || null,
          isAnime: Boolean(correctTrack.isAnime || round.isAnime),
          isDisney: Boolean(correctTrack.isDisney || round.isDisney),
          isCinema: Boolean(correctTrack.isCinema || round.isCinema),
          isSeries: Boolean(correctTrack.isSeries || round.isSeries),
          isGaming: Boolean(correctTrack.isGaming || round.isGaming)
        }
      });
      const progression = progressions.get(socketId);
      if (progression) this.io.to(socketId).emit('round_progression_update', progression);
    }

    this.scheduleRoomTimer(room, room.settings.revealDuration * 1000, () => {
      room.currentRoundIndex += 1;
      if (isBattleRoyaleOver || room.currentRoundIndex >= room.gameTotalRounds) {
        this.endGame(room);
      } else {
        this.startRound(room);
      }
    });
  }

  endGame(room) {
    this.clearRoomTimer(room);

    room.status = 'game_over';
    this.touch(room);
    const finalLeaderboard = this.getPlayersList(room);
    const awards = calculateAwards(room, finalLeaderboard);
    const teamScores = this.getTeamScores(room);
    const winningTeam = teamScores.length > 0 ? teamScores[0] : null;
    const survivors = Array.from(room.players.values()).filter(p => !p.isEliminated);

    let mvpPlayer = null;
    if (room.settings.gameMode === 'teams' && finalLeaderboard.length > 0) {
      mvpPlayer = finalLeaderboard[0];
    }

    const maxRoundsPlayed = Math.max(1, ...Array.from(room.players.values()).map(p => (Array.isArray(p.scoreHistory) ? p.scoreHistory.length - 1 : 1)));
    const roundLabels = ['Départ'];
    for (let r = 1; r <= maxRoundsPlayed; r++) {
      roundLabels.push(`M${r}`);
    }

    const playersScoreHistory = Array.from(room.players.values()).map(p => {
      let scores = Array.isArray(p.scoreHistory) ? [...p.scoreHistory] : [0, p.score];
      while (scores.length < maxRoundsPlayed + 1) {
        scores.push(scores[scores.length - 1] || 0);
      }
      return {
        id: p.id,
        nickname: p.nickname,
        avatar: publicAvatar(p.avatar),
        teamId: p.teamId || null,
        scores,
        finalScore: p.score
      };
    }).sort((a, b) => b.finalScore - a.finalScore);

    let teamsScoreHistory = null;
    if (room.settings.gameMode === 'teams') {
      const teamColorMap = { red: '#ef4444', blue: '#3b82f6', green: '#10b981', yellow: '#f59e0b' };
      const teamNameMap = { red: 'Rouge', blue: 'Bleue', green: 'Verte', yellow: 'Jaune' };
      teamsScoreHistory = ['red', 'blue', 'green', 'yellow'].map(teamId => {
        const members = playersScoreHistory.filter(p => p.teamId === teamId);
        if (members.length === 0) return null;
        const scores = [];
        for (let r = 0; r <= maxRoundsPlayed; r++) {
          const sum = members.reduce((acc, m) => acc + (m.scores[r] || 0), 0);
          scores.push(sum);
        }
        return {
          id: teamId,
          name: `Équipe ${teamNameMap[teamId]}`,
          color: teamColorMap[teamId],
          scores,
          finalScore: scores[scores.length - 1] || 0
        };
      }).filter(Boolean).sort((a, b) => b.finalScore - a.finalScore);
    }

    const scoreHistory = {
      rounds: roundLabels,
      players: playersScoreHistory,
      teams: teamsScoreHistory
    };

    this.emitToHost(room, 'game_over_host', {
      podium: finalLeaderboard.slice(0, 3),
      leaderboard: finalLeaderboard,
      awards,
      gameMode: room.settings.gameMode,
      teamScores,
      winningTeam,
      mvpPlayer,
      survivorsCount: survivors.length,
      scoreHistory,
      recap: room.roundHistory || []
    });

    const participants = this.getParticipants(room);

    for (const [socketId, player] of room.players) {
      const rank = finalLeaderboard.findIndex(p => p.id === socketId) + 1;
      let gameProgression = null;

      if (player.userId) {
        gameProgression = accountManager.recordGameEnd(player.userId, {
          score: player.score,
          rank,
          // Sans avoir vraiment joué soi-même, pas de victoire ni de podium.
          totalPlayers: participants.has(this.identityOf(player)) ? participants.size : 1,
          roundsTotal: room.gameTotalRounds,
          correctCount: player.correctAnswersCount || 0,
          themeId: room.themeId
        });
      }

      const playerAward = awards.find(a => a.player.id === socketId) || null;
      const isWinnerTeam = Boolean(winningTeam && winningTeam.id === player.teamId);

      this.io.to(socketId).emit('game_over_player', {
        rank,
        score: player.score,
        totalPlayers: room.players.size,
        progression: gameProgression,
        award: playerAward,
        gameMode: room.settings.gameMode,
        lives: player.lives,
        isEliminated: Boolean(player.isEliminated),
        teamId: player.teamId,
        teamScores,
        winningTeam,
        isWinnerTeam,
        scoreHistory,
        recap: room.roundHistory || [],
        myRounds: player.roundResults || []
      });
    }
  }

  resetRoomToLobby(roomCode) {
    const room = this.getRoom(roomCode);
    if (!room) return;

    this.clearRoomTimer(room);
    if (room.countdownTimer) clearTimeout(room.countdownTimer);
    room.status = 'lobby';
    room.hostView = null;
    room.startWhenHostBack = false;
    this.touch(room);
    room.currentRoundIndex = 0;
    room.currentRound = null;
    room.gameTracks = [];

    for (const player of room.players.values()) {
      player.score = 0;
      player.streak = 0;
      player.hasAnswered = false;
      player.lastAnswer = null;
      player.lives = room.settings.survivalLives || 3;
      player.isEliminated = false;
      player.eliminatedAtRound = null;
      player.teamScoreContributed = 0;
      player.scoreHistory = [0];
      player.gameStats = {
        correctCount: 0,
        wrongCount: 0,
        totalAnswerTimeMs: 0,
        correctTimes: [],
        bestStreak: 0,
        lateAnswersCount: 0,
        fastestAnswerMs: Infinity
      };
    }

    this.io.to(room.code).emit('back_to_lobby', {
      players: this.getPlayersList(room),
      settings: room.settings,
      teamScores: this.getTeamScores(room)
    });
  }
}

module.exports = RoomManager;
