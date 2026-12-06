const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getLevelInfo } = require('../config/levels');
const { ACHIEVEMENTS } = require('../config/achievements');
const { sanitizeAvatar } = require('../utils/sanitize');

// MELOVIX_DATA_DIR permet aux tests d'utiliser un dossier jetable au lieu des vrais comptes.
const DATA_DIR = process.env.MELOVIX_DATA_DIR
  ? path.resolve(process.env.MELOVIX_DATA_DIR)
  : path.join(__dirname, '../../data');
const ACCOUNTS_FILE = path.join(DATA_DIR, 'accounts.json');

const USERNAME_REGEX = /^[\p{L}\p{N}_\- ]{2,16}$/u;
const SAVE_DELAY_MS = 1000;
const MIN_PASSWORD_LENGTH = 8;
// Mots de passe trop courants, refusés à l'inscription.
const COMMON_PASSWORDS = new Set([
  '12345678', '123456789', '1234567890', '87654321', '11111111', '00000000', 'password', 'password1',
  'motdepasse', 'azertyui', 'azerty123', 'azertyuiop', 'qwertyui', 'qwerty123', 'qwertyuiop', 'iloveyou',
  'doudou123', 'soleil123', 'marseille', 'blindtest', 'melovix1', 'melovix123', 'abcdefgh', 'abcd1234'
]);
// Tentatives de connexion par compte (en plus de la limite par adresse IP).
const LOGIN_FAIL_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_FAIL_MAX = 10;
// Plafond global par compte, toutes adresses confondues (attaque répartie).
const LOGIN_FAIL_GLOBAL_MAX = 100;
const MAX_PASSWORD_LENGTH = 128;
// scrypt : coûteux en mémoire, donc bien plus résistant au cassage par GPU que PBKDF2 à 10 000 tours.
const SCRYPT_KEYLEN = 64;
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const DUMMY_SALT = crypto.randomBytes(16).toString('hex');
const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS_PER_USER = 5;
const MAX_FRIENDS = 50;

// Seule l'empreinte des jetons est stockée : une fuite de accounts.json ne permet pas de se connecter.
// Code de secours : 16 caractères sans ambiguïté (pas de 0/O ni 1/I), soit 80 bits d'aléa.
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRecoveryCode() {
  let raw = '';
  for (let i = 0; i < 16; i++) raw += RECOVERY_ALPHABET[crypto.randomInt(RECOVERY_ALPHABET.length)];
  return raw.match(/.{4}/g).join('-');
}

function normalizeRecoveryCode(code) {
  return typeof code === 'string' ? code.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
}

function validateNewPassword(password, username) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Le mot de passe doit faire au moins ${MIN_PASSWORD_LENGTH} caractères.`);
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    throw new Error(`Le mot de passe ne peut pas dépasser ${MAX_PASSWORD_LENGTH} caractères.`);
  }
  if (COMMON_PASSWORDS.has(password.toLowerCase()) || password.toLowerCase() === String(username || '').toLowerCase()) {
    throw new Error('Ce mot de passe est trop courant : choisis-en un autre.');
  }
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function scryptAsync(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, SCRYPT_KEYLEN, SCRYPT_OPTIONS, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

function pbkdf2Async(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.pbkdf2(password, salt, 10000, 64, 'sha512', (err, key) => (err ? reject(err) : resolve(key)));
  });
}

function safeEqualHex(expectedHex, actualBuffer) {
  const expected = Buffer.from(String(expectedHex || ''), 'hex');
  return expected.length === actualBuffer.length && crypto.timingSafeEqual(expected, actualBuffer);
}

class AccountManager {
  constructor() {
    this.accounts = new Map();
    this.usernameIndex = new Map();
    this.sessions = new Map();
    this.loginFailures = new Map();
    this.saveTimer = null;
    this.writing = false;
    this.dirty = false;
    this.initStorage();
  }

  initStorage() {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
      }

      if (fs.existsSync(ACCOUNTS_FILE)) {
        const raw = fs.readFileSync(ACCOUNTS_FILE, 'utf8');
        let data;
        try {
          data = JSON.parse(raw);
        } catch (parseErr) {
          // Fichier illisible : on le met de côté au lieu de l'écraser à la prochaine sauvegarde.
          const backup = `${ACCOUNTS_FILE}.corrompu-${Date.now()}`;
          fs.copyFileSync(ACCOUNTS_FILE, backup);
          console.error(`Fichier de comptes illisible, copie conservée dans ${backup}`);
          data = [];
        }
        this.purgeOldBackups();
        if (Array.isArray(data)) {
          for (const acc of data) {
            this.accounts.set(acc.id, acc);
            this.usernameIndex.set(acc.username.toLowerCase(), acc.id);
            // Anciens jetons stockés en clair : convertis en empreintes avec une expiration.
            if (Array.isArray(acc.tokens)) {
              const issuedAt = acc.lastLoginAt || Date.now();
              acc.sessions = acc.tokens
                .filter(tok => typeof tok === 'string')
                .map(tok => ({ hash: hashToken(tok), expiresAt: issuedAt + TOKEN_TTL_MS }));
              delete acc.tokens;
              this.dirty = true;
            }
            if (!Array.isArray(acc.sessions)) acc.sessions = [];
            const now = Date.now();
            acc.sessions = acc.sessions.filter(sess => sess.expiresAt > now);
            for (const sess of acc.sessions) {
              this.sessions.set(sess.hash, { userId: acc.id, expiresAt: sess.expiresAt });
            }
          }
        }
      } else {
        fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify([], null, 2), { encoding: 'utf8', mode: 0o600 });
      }
    } catch (err) {
      console.error('Erreur initialisation stockage comptes:', err);
    }
  }

  serializeAccounts() {
    return JSON.stringify(Array.from(this.accounts.values()), null, 2);
  }

  // Sauvegarde différée : plusieurs modifications rapprochées (une par réponse de joueur)
  // donnent une seule écriture, faite en tâche de fond sans bloquer le serveur.
  saveStorage() {
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.writeStorageAsync();
    }, SAVE_DELAY_MS);
    if (this.saveTimer.unref) this.saveTimer.unref();
  }

  async writeStorageAsync() {
    if (this.writing) {
      this.saveStorage();
      return;
    }
    this.writing = true;
    this.dirty = false;
    const tmpFile = `${ACCOUNTS_FILE}.tmp`;
    try {
      await fs.promises.mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
      // Écriture dans un fichier temporaire puis renommage : un arrêt brutal
      // ne peut jamais laisser un accounts.json à moitié écrit.
      await fs.promises.writeFile(tmpFile, this.serializeAccounts(), { encoding: 'utf8', mode: 0o600 });
      await fs.promises.rename(tmpFile, ACCOUNTS_FILE);
    } catch (err) {
      this.dirty = true;
      console.error('Erreur sauvegarde comptes:', err);
    } finally {
      this.writing = false;
    }
  }

  // Écriture immédiate et synchrone, utilisée à l'arrêt du serveur.
  // Copies d'un fichier de comptes illisible : gardées 30 jours pour une éventuelle
  // réparation, puis effacées (elles peuvent contenir des comptes supprimés depuis).
  purgeOldBackups() {
    try {
      const prefix = `${path.basename(ACCOUNTS_FILE)}.corrompu-`;
      for (const name of fs.readdirSync(DATA_DIR)) {
        if (!name.startsWith(prefix)) continue;
        const stamp = Number(name.slice(prefix.length));
        if (Number.isFinite(stamp) && Date.now() - stamp > 30 * 24 * 60 * 60 * 1000) {
          fs.unlinkSync(path.join(DATA_DIR, name));
        }
      }
    } catch (err) {}
  }

  flushStorageSync() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (!this.dirty) return;
    const tmpFile = `${ACCOUNTS_FILE}.tmp`;
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
      fs.writeFileSync(tmpFile, this.serializeAccounts(), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpFile, ACCOUNTS_FILE);
      this.dirty = false;
    } catch (err) {
      console.error('Erreur sauvegarde comptes:', err);
    }
  }

  // Calculé hors du fil principal : un login ne bloque plus les autres joueurs.
  async hashPassword(password, salt) {
    return (await scryptAsync(password, salt)).toString('hex');
  }

  // Les comptes créés avant scrypt (sans passwordAlgo) sont vérifiés en PBKDF2 puis migrés.
  async verifyPassword(user, password) {
    if (user.passwordAlgo === 'scrypt') {
      return safeEqualHex(user.passwordHash, await scryptAsync(password, user.salt));
    }
    const ok = safeEqualHex(user.passwordHash, await pbkdf2Async(password, user.salt));
    if (ok) {
      user.salt = crypto.randomBytes(16).toString('hex');
      user.passwordHash = await this.hashPassword(password, user.salt);
      user.passwordAlgo = 'scrypt';
    }
    return ok;
  }

  generateToken() {
    return crypto.randomBytes(24).toString('hex');
  }

  // Crée une session valable 30 jours ; au-delà de 5 sessions, les plus anciennes sont révoquées.
  issueToken(user) {
    const token = this.generateToken();
    const session = { hash: hashToken(token), expiresAt: Date.now() + TOKEN_TTL_MS };
    if (!Array.isArray(user.sessions)) user.sessions = [];
    user.sessions.push(session);
    while (user.sessions.length > MAX_SESSIONS_PER_USER) {
      const removed = user.sessions.shift();
      this.sessions.delete(removed.hash);
    }
    this.sessions.set(session.hash, { userId: user.id, expiresAt: session.expiresAt });
    return token;
  }

  sanitizeUser(user) {
    if (!user) return null;
    const levelInfo = getLevelInfo(user.progression?.xp || 0);
    return {
      id: user.id,
      username: user.username,
      avatar: user.avatar,
      createdAt: user.createdAt,
      hasRecoveryCode: Boolean(user.recoveryHash),
      stats: user.stats,
      progression: {
        xp: user.progression.xp,
        level: levelInfo.level,
        title: levelInfo.title,
        badge: levelInfo.badge,
        color: levelInfo.color,
        levelInfo
      },
      achievements: user.achievements
    };
  }

  async register(username, password, avatar = 'fox') {
    if (typeof username !== 'string') {
      throw new Error('Le pseudo est invalide.');
    }
    const cleanUsername = username.trim();
    if (!cleanUsername || cleanUsername.length < 2 || cleanUsername.length > 16) {
      throw new Error('Le pseudo doit contenir entre 2 et 16 caractères.');
    }
    if (!USERNAME_REGEX.test(cleanUsername)) {
      throw new Error('Le pseudo ne peut contenir que des lettres, chiffres, espaces, tirets et underscores.');
    }

    validateNewPassword(password, cleanUsername);

    const cleanAvatar = sanitizeAvatar(avatar);

    const lower = cleanUsername.toLowerCase();
    if (this.usernameIndex.has(lower)) {
      throw new Error('Ce pseudonyme est déjà utilisé.');
    }

    const id = 'usr_' + crypto.randomBytes(8).toString('hex');
    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = await this.hashPassword(password, salt);
    // Le pseudo a pu être pris pendant le calcul du hash.
    if (this.usernameIndex.has(lower)) {
      throw new Error('Ce pseudonyme est déjà utilisé.');
    }
    const user = {
      id,
      username: cleanUsername,
      passwordHash,
      passwordAlgo: 'scrypt',
      salt,
      avatar: cleanAvatar,
      sessions: [],
      createdAt: Date.now(),
      lastLoginAt: Date.now(),
      stats: {
        gamesPlayed: 0,
        gamesWon: 0,
        podiums: 0,
        totalPoints: 0,
        totalCorrectAnswers: 0,
        totalAnswers: 0,
        bestStreak: 0,
        fastestAnswerMs: null,
        themeStats: {}
      },
      progression: {
        xp: 0,
        level: 1,
        title: 'Novice de la Musique'
      },
      achievements: {}
    };

    this.accounts.set(id, user);
    this.usernameIndex.set(lower, id);
    const token = this.issueToken(user);
    const recoveryCode = this.setRecoveryCode(user);
    this.saveStorage();

    return {
      user: this.sanitizeUser(user),
      token,
      // Affiché une seule fois : seule son empreinte est conservée.
      recoveryCode
    };
  }

  // Compteurs d'échecs, chacun sous sa propre clé :
  //  - « login:<pseudo>|<ip> » : 10 échecs depuis une même adresse bloquent cette adresse
  //    pour ce compte, sans empêcher le vrai joueur de se connecter depuis la sienne ;
  //  - « login:<pseudo> » : plafond global plus large, contre une attaque répartie sur
  //    beaucoup d'adresses ;
  //  - « action:<id> » : mot de passe redemandé à un joueur déjà connecté (seul le titulaire
  //    de la session peut le faire augmenter).
  // La réinitialisation par code de secours n'a pas de verrou par compte : le code (80 bits)
  // ne se devine pas, la limite par adresse suffit, et un tiers ne peut donc pas empêcher
  // le titulaire de récupérer son compte.
  isLocked(key, max = LOGIN_FAIL_MAX) {
    const now = Date.now();
    const fails = (this.loginFailures.get(key) || []).filter(t => now - t < LOGIN_FAIL_WINDOW_MS);
    return fails.length >= max;
  }

  recordFailure(key) {
    const now = Date.now();
    const fails = (this.loginFailures.get(key) || []).filter(t => now - t < LOGIN_FAIL_WINDOW_MS);
    fails.push(now);
    this.loginFailures.delete(key);
    this.loginFailures.set(key, fails);
    // Table bornée : les entrées les plus anciennes sont oubliées au-delà de 10 000.
    while (this.loginFailures.size > 10000) this.loginFailures.delete(this.loginFailures.keys().next().value);
  }

  clearLoginFailures(name) {
    for (const key of [...this.loginFailures.keys()]) {
      if (key === `login:${name}` || key.startsWith(`login:${name}|`)) this.loginFailures.delete(key);
    }
  }

  async login(username, password, ip = 'local') {
    if (typeof username !== 'string' || typeof password !== 'string') {
      throw new Error('Identifiant ou mot de passe incorrect.');
    }
    // Pseudos de 16 caractères au plus : rien de plus long n'est gardé en mémoire.
    if (password.length > MAX_PASSWORD_LENGTH || username.length > 32) {
      throw new Error('Identifiant ou mot de passe incorrect.');
    }

    const cleanUsername = username.trim().toLowerCase();
    if (cleanUsername.length > 16) throw new Error('Identifiant ou mot de passe incorrect.');
    // Limite par compte et par adresse, plus un plafond global par compte (voir isLocked).
    // Appliquée aussi aux pseudos inconnus, pour ne pas révéler lesquels existent.
    const pairKey = `login:${cleanUsername}|${String(ip).slice(0, 64)}`;
    const globalKey = `login:${cleanUsername}`;
    if (this.isLocked(pairKey) || this.isLocked(globalKey, LOGIN_FAIL_GLOBAL_MAX)) {
      throw new Error('Trop de tentatives sur ce compte. Réessaie dans 15 minutes.');
    }
    const fail = () => { this.recordFailure(pairKey); this.recordFailure(globalKey); };
    const id = this.usernameIndex.get(cleanUsername);
    const user = id ? this.accounts.get(id) : null;
    if (!user) {
      // Même coût qu'un vrai essai : le temps de réponse ne révèle pas si le pseudo existe.
      await this.hashPassword(password, DUMMY_SALT);
      fail();
      throw new Error('Identifiant ou mot de passe incorrect.');
    }

    if (!(await this.verifyPassword(user, password))) {
      fail();
      throw new Error('Identifiant ou mot de passe incorrect.');
    }
    this.loginFailures.delete(pairKey);

    const token = this.issueToken(user);
    user.lastLoginAt = Date.now();
    this.saveStorage();

    return {
      user: this.sanitizeUser(user),
      token
    };
  }

  getUserByToken(token) {
    if (!token || typeof token !== 'string' || token.length !== 48) return null;
    const hash = hashToken(token);
    const session = this.sessions.get(hash);
    if (!session) return null;
    const user = this.accounts.get(session.userId);
    if (!user || session.expiresAt <= Date.now()) {
      this.sessions.delete(hash);
      if (user && Array.isArray(user.sessions)) {
        user.sessions = user.sessions.filter(sess => sess.hash !== hash);
        this.saveStorage();
      }
      return null;
    }
    return this.sanitizeUser(user);
  }

  // Déconnexion : le jeton est révoqué côté serveur (un jeton volé ne reste pas valable
  // 30 jours après une déconnexion). allDevices révoque toutes les sessions du compte.
  revokeToken(token, { allDevices = false } = {}) {
    if (!token || typeof token !== 'string' || token.length !== 48) return false;
    const hash = hashToken(token);
    const session = this.sessions.get(hash);
    if (!session) return false;
    const user = this.accounts.get(session.userId);
    const revoked = allDevices && user && Array.isArray(user.sessions)
      ? user.sessions.map(sess => sess.hash)
      : [hash];
    for (const h of revoked) this.sessions.delete(h);
    if (user && Array.isArray(user.sessions)) {
      user.sessions = user.sessions.filter(sess => !revoked.includes(sess.hash));
      this.saveStorage();
    }
    return true;
  }

  // ===== Sécurité du compte =====
  // Pas d'adresse e-mail dans Melovix : la réinitialisation passe par un code de secours,
  // remis à l'inscription (ou régénéré depuis le profil) et utilisable une seule fois.
  setRecoveryCode(user) {
    const code = generateRecoveryCode();
    user.recoveryHash = hashToken(normalizeRecoveryCode(code));
    user.recoveryCreatedAt = Date.now();
    return code;
  }

  // Vérifie le mot de passe d'un compte connecté. Compteur propre au compte connecté :
  // les échecs de connexion d'un tiers ne l'empêchent pas de gérer ou supprimer son compte.
  async checkPasswordForAction(user, password) {
    const key = `action:${user.id}`;
    if (this.isLocked(key)) {
      throw new Error('Trop de tentatives. Réessaie dans 15 minutes.');
    }
    if (typeof password !== 'string' || password.length > MAX_PASSWORD_LENGTH || !(await this.verifyPassword(user, password))) {
      this.recordFailure(key);
      throw new Error('Mot de passe actuel incorrect.');
    }
    this.loginFailures.delete(key);
  }

  // Nouveau mot de passe : toutes les sessions existantes sont révoquées (un éventuel
  // voleur de session est déconnecté) et une nouvelle session est ouverte.
  async applyNewPassword(user, newPassword) {
    validateNewPassword(newPassword, user.username);
    user.salt = crypto.randomBytes(16).toString('hex');
    user.passwordHash = await this.hashPassword(newPassword, user.salt);
    user.passwordAlgo = 'scrypt';
    for (const sess of user.sessions || []) this.sessions.delete(sess.hash);
    user.sessions = [];
    user.passwordChangedAt = Date.now();
    return this.issueToken(user);
  }

  async changePassword(userId, currentPassword, newPassword) {
    const user = this.accounts.get(userId);
    if (!user) throw new Error('Compte introuvable.');
    await this.checkPasswordForAction(user, currentPassword);
    if (currentPassword === newPassword) throw new Error('Le nouveau mot de passe doit être différent de l\'ancien.');
    const token = await this.applyNewPassword(user, newPassword);
    // L'ancien code de secours est remplacé : quelqu'un qui avait appris l'ancien mot de passe
    // et s'était créé un code ne peut plus reprendre le compte.
    const recoveryCode = this.setRecoveryCode(user);
    this.clearLoginFailures(user.username.toLowerCase());
    this.saveStorage();
    return { user: this.sanitizeUser(user), token, recoveryCode };
  }

  async regenerateRecoveryCode(userId, password) {
    const user = this.accounts.get(userId);
    if (!user) throw new Error('Compte introuvable.');
    await this.checkPasswordForAction(user, password);
    const recoveryCode = this.setRecoveryCode(user);
    this.saveStorage();
    return { recoveryCode };
  }

  hasRecoveryCode(userId) {
    const user = this.accounts.get(userId);
    return Boolean(user && user.recoveryHash);
  }

  // Mot de passe oublié : pseudo + code de secours. Même message d'erreur que le pseudo
  // existe ou non. Pas de verrou par compte (voir isLocked) : la limite par adresse suffit.
  async resetPassword(username, recoveryCode, newPassword) {
    if (typeof username !== 'string' || username.length > 32) throw new Error('Pseudo ou code de secours incorrect.');
    const name = username.trim().toLowerCase();
    const id = this.usernameIndex.get(name);
    const user = id ? this.accounts.get(id) : null;
    const given = Buffer.from(hashToken(normalizeRecoveryCode(recoveryCode)), 'hex');
    const expected = Buffer.from(user && user.recoveryHash ? user.recoveryHash : hashToken(DUMMY_SALT), 'hex');
    const codeOk = normalizeRecoveryCode(recoveryCode).length === 16 && crypto.timingSafeEqual(given, expected);
    if (!user || !user.recoveryHash || !codeOk) {
      throw new Error('Pseudo ou code de secours incorrect.');
    }
    // Code consommé avant le calcul du mot de passe : deux demandes simultanées avec le
    // même code ne peuvent pas aboutir toutes les deux.
    user.recoveryHash = null;
    let token;
    try {
      token = await this.applyNewPassword(user, newPassword);
    } catch (err) {
      user.recoveryHash = expected.toString('hex');
      throw err;
    }
    // Code à usage unique : un nouveau code est remis.
    const newRecoveryCode = this.setRecoveryCode(user);
    this.clearLoginFailures(name);
    user.lastLoginAt = Date.now();
    this.saveStorage();
    return { user: this.sanitizeUser(user), token, recoveryCode: newRecoveryCode };
  }

  // Suppression définitive (droit à l'effacement, RGPD) : compte, sessions, photo,
  // statistiques, et présence dans les listes d'amis des autres joueurs.
  async deleteAccount(userId, password) {
    const user = this.accounts.get(userId);
    if (!user) throw new Error('Compte introuvable.');
    await this.checkPasswordForAction(user, password);
    for (const sess of user.sessions || []) this.sessions.delete(sess.hash);
    this.accounts.delete(userId);
    this.usernameIndex.delete(user.username.toLowerCase());
    for (const other of this.accounts.values()) {
      if (Array.isArray(other.friends) && other.friends.includes(userId)) {
        other.friends = other.friends.filter(id => id !== userId);
      }
    }
    this.clearLoginFailures(user.username.toLowerCase());
    this.loginFailures.delete(`action:${userId}`);
    // Écrit tout de suite sur le disque : un arrêt du serveur juste après ne fait pas
    // réapparaître le compte.
    this.saveStorage();
    this.flushStorageSync();
    return true;
  }

  // Profil montré aux autres joueurs du salon : sans identifiant de compte ni réglages de sécurité.
  // Liste blanche : un champ ajouté plus tard au compte n'est pas montré par défaut.
  getRoomProfile(userId) {
    const user = this.getUserById(userId);
    if (!user) return null;
    const { username, avatar, createdAt, progression, stats, achievements } = user;
    return { username, avatar, createdAt, progression, stats, achievements };
  }

  getUserById(userId) {
    if (!userId || typeof userId !== 'string') return null;
    const user = this.accounts.get(userId);
    return user ? this.sanitizeUser(user) : null;
  }

  updateAvatar(userId, newAvatar) {
    const user = this.accounts.get(userId);
    if (!user) return null;
    const cleanAvatar = sanitizeAvatar(newAvatar);
    user.avatar = cleanAvatar;
    this.saveStorage();
    return this.sanitizeUser(user);
  }

  checkAchievements(user, context = {}) {
    const newlyUnlocked = [];
    if (!user.achievements) user.achievements = {};

    for (const ach of ACHIEVEMENTS) {
      if (user.achievements[ach.id]) continue;

      let unlocked = false;
      try {
        unlocked = ach.check(user, context);
      } catch (e) {
        console.warn(`Erreur check succes ${ach.id}:`, e);
      }

      if (unlocked) {
        user.achievements[ach.id] = {
          unlockedAt: Date.now()
        };
        user.progression.xp = (user.progression.xp || 0) + ach.xpReward;
        newlyUnlocked.push({
          id: ach.id,
          name: ach.name,
          description: ach.description,
          icon: ach.icon,
          xpReward: ach.xpReward
        });
      }
    }

    const levelInfo = getLevelInfo(user.progression.xp);
    user.progression.level = levelInfo.level;
    user.progression.title = levelInfo.title;

    return newlyUnlocked;
  }

  recordRoundAnswer(userId, { isCorrect, responseTimeMs, streak, themeId }) {
    const user = this.accounts.get(userId);
    if (!user) return null;

    if (!user.stats) user.stats = {};
    if (!user.stats.themeStats) user.stats.themeStats = {};

    user.stats.totalAnswers = (user.stats.totalAnswers || 0) + 1;
    if (isCorrect) {
      user.stats.totalCorrectAnswers = (user.stats.totalCorrectAnswers || 0) + 1;
      user.stats.bestStreak = Math.max(user.stats.bestStreak || 0, streak || 0);

      if (responseTimeMs) {
        if (!user.stats.fastestAnswerMs || responseTimeMs < user.stats.fastestAnswerMs) {
          user.stats.fastestAnswerMs = responseTimeMs;
        }
      }

      if (themeId) {
        if (!user.stats.themeStats[themeId]) {
          user.stats.themeStats[themeId] = { correct: 0, total: 0 };
        }
        user.stats.themeStats[themeId].correct += 1;
      }
    }

    if (themeId) {
      if (!user.stats.themeStats[themeId]) {
        user.stats.themeStats[themeId] = { correct: 0, total: 0 };
      }
      user.stats.themeStats[themeId].total += 1;
    }

    let xpGained = 0;
    if (isCorrect) {
      xpGained += 25;
      if (responseTimeMs && responseTimeMs <= 3000) {
        xpGained += 15;
      }
      if (streak && streak >= 3) {
        xpGained += 20;
      }
    }

    const prevLevel = user.progression.level || 1;
    user.progression.xp = (user.progression.xp || 0) + xpGained;

    const newlyUnlocked = this.checkAchievements(user, {
      isCorrect,
      responseTimeMs,
      streak,
      themeId
    });

    const levelInfo = getLevelInfo(user.progression.xp);
    user.progression.level = levelInfo.level;
    user.progression.title = levelInfo.title;

    const wasLevelUp = levelInfo.level > prevLevel;
    this.saveStorage();

    return {
      xpGained,
      newAchievements: newlyUnlocked,
      levelInfo,
      wasLevelUp
    };
  }

  recordGameEnd(userId, { score, rank, totalPlayers, roundsTotal, correctCount, themeId }) {
    const user = this.accounts.get(userId);
    if (!user) return null;

    if (!user.stats) user.stats = {};

    user.stats.gamesPlayed = (user.stats.gamesPlayed || 0) + 1;
    user.stats.totalPoints = (user.stats.totalPoints || 0) + (score || 0);

    // Victoire, podium et bonus de classement n'ont de sens que face à d'autres joueurs :
    // une partie jouée seul ne doit pas gonfler les victoires ni l'XP du classement global.
    const competitive = (Number(totalPlayers) || 0) >= 2;
    if (competitive && rank === 1) {
      user.stats.gamesWon = (user.stats.gamesWon || 0) + 1;
    }
    if (competitive && rank <= 3) {
      user.stats.podiums = (user.stats.podiums || 0) + 1;
    }

    let endXp = 50;
    if (competitive) {
      if (rank === 1) endXp += 250;
      else if (rank === 2) endXp += 150;
      else if (rank === 3) endXp += 80;
    }

    endXp += Math.floor((score || 0) / 1000) * 10;

    const prevLevel = user.progression.level || 1;
    user.progression.xp = (user.progression.xp || 0) + endXp;

    const newlyUnlocked = this.checkAchievements(user, {
      isGameEnd: true,
      score,
      rank,
      totalPlayers,
      roundsTotal,
      correctCount,
      themeId
    });

    const levelInfo = getLevelInfo(user.progression.xp);
    user.progression.level = levelInfo.level;
    user.progression.title = levelInfo.title;

    const wasLevelUp = levelInfo.level > prevLevel;
    this.saveStorage();

    return {
      xpGained: endXp,
      newAchievements: newlyUnlocked,
      levelInfo,
      wasLevelUp,
      stats: user.stats
    };
  }

  // Classement global des comptes ayant joué au moins une partie.
  // sort : xp (progression), wins (victoires), points (total cumulé), accuracy (précision, 20 réponses minimum).
  getLeaderboard(sort = 'xp', limit = 20) {
    const MIN_ANSWERS_FOR_ACCURACY = 20;
    const accuracyOf = u => {
      const total = u.stats?.totalAnswers || 0;
      return total > 0 ? (u.stats.totalCorrectAnswers || 0) / total : 0;
    };
    const sorters = {
      xp: u => u.progression?.xp || 0,
      wins: u => u.stats?.gamesWon || 0,
      points: u => u.stats?.totalPoints || 0,
      accuracy: u => accuracyOf(u)
    };
    const key = sorters[sort] ? sort : 'xp';
    const valueOf = sorters[key];
    const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));

    return Array.from(this.accounts.values())
      .filter(u => (u.stats?.gamesPlayed || 0) > 0)
      .filter(u => key !== 'accuracy' || (u.stats?.totalAnswers || 0) >= MIN_ANSWERS_FOR_ACCURACY)
      .sort((a, b) => valueOf(b) - valueOf(a) || (b.progression?.xp || 0) - (a.progression?.xp || 0))
      .slice(0, safeLimit)
      .map((u, idx) => {
        const { id, ...summary } = this.publicSummary(u);
        return { rank: idx + 1, ...summary };
      });
  }

  // Résumé public d'un compte (classements, amis) : aucune donnée sensible.
  // Résumé public d'un compte. Les selfies ne sont pas publiés dans le classement global
  // (visible par n'importe qui) : seule l'icône par défaut y apparaît, sauf showPhoto
  // (soi-même, ou amis qui se suivent mutuellement).
  publicSummary(u, { showPhoto = false } = {}) {
    const levelInfo = getLevelInfo(u.progression?.xp || 0);
    const totalAnswers = u.stats?.totalAnswers || 0;
    const isPhoto = typeof u.avatar === 'string' && u.avatar.startsWith('data:');
    return {
      id: u.id,
      username: u.username,
      avatar: isPhoto && !showPhoto ? 'headphones' : u.avatar,
      level: levelInfo.level,
      title: levelInfo.title,
      xp: u.progression?.xp || 0,
      gamesPlayed: u.stats?.gamesPlayed || 0,
      gamesWon: u.stats?.gamesWon || 0,
      totalPoints: u.stats?.totalPoints || 0,
      accuracy: totalAnswers > 0 ? Math.round(((u.stats.totalCorrectAnswers || 0) / totalAnswers) * 100) : 0
    };
  }

  // ===== Amis & rivaux =====
  // Un joueur suit jusqu'à MAX_FRIENDS autres comptes (sans validation : c'est un suivi
  // à sens unique, comme un abonnement). "Mutuel" quand les deux se suivent.
  addFriend(userId, username) {
    const user = this.accounts.get(userId);
    if (!user) throw new Error('Compte introuvable.');
    const cleanName = typeof username === 'string' ? username.trim().toLowerCase() : '';
    const friendId = cleanName ? this.usernameIndex.get(cleanName) : null;
    if (!friendId) throw new Error('Aucun joueur ne porte ce pseudo.');
    if (friendId === userId) throw new Error('Tu ne peux pas t\'ajouter toi-même.');
    if (!Array.isArray(user.friends)) user.friends = [];
    if (!user.friends.includes(friendId)) {
      if (user.friends.length >= MAX_FRIENDS) throw new Error(`${MAX_FRIENDS} amis maximum.`);
      user.friends.push(friendId);
      this.saveStorage();
    }
    return this.getFriends(userId);
  }

  removeFriend(userId, friendId) {
    const user = this.accounts.get(userId);
    if (!user) throw new Error('Compte introuvable.');
    if (Array.isArray(user.friends) && user.friends.includes(friendId)) {
      user.friends = user.friends.filter(id => id !== friendId);
      this.saveStorage();
    }
    return this.getFriends(userId);
  }

  // Classement du joueur parmi ses amis (par XP) et son rival : l'ami juste devant lui,
  // ou, s'il est en tête, celui qui le talonne.
  getFriends(userId) {
    const user = this.accounts.get(userId);
    if (!user) throw new Error('Compte introuvable.');
    const friendIds = (Array.isArray(user.friends) ? user.friends : []).filter(id => this.accounts.has(id));
    if (Array.isArray(user.friends) && friendIds.length !== user.friends.length) {
      user.friends = friendIds;
      this.saveStorage();
    }

    const ranking = [user, ...friendIds.map(id => this.accounts.get(id))]
      .map(u => {
        const isMe = u.id === userId;
        const isMutual = !isMe && Array.isArray(u.friends) && u.friends.includes(userId);
        return { ...this.publicSummary(u, { showPhoto: isMe || isMutual }), isMe, isMutual };
      })
      .sort((a, b) => b.xp - a.xp || b.gamesWon - a.gamesWon)
      .map((entry, idx) => ({ rank: idx + 1, ...entry }));

    const myIndex = ranking.findIndex(e => e.isMe);
    let rival = null;
    if (ranking.length > 1) {
      const rivalEntry = myIndex > 0 ? ranking[myIndex - 1] : ranking[myIndex + 1];
      rival = {
        id: rivalEntry.id,
        username: rivalEntry.username,
        ahead: myIndex > 0,
        xpGap: Math.abs(rivalEntry.xp - ranking[myIndex].xp)
      };
    }

    return { friends: ranking, rival, myRank: myIndex + 1, maxFriends: MAX_FRIENDS };
  }

  getAchievementsForUser(userId) {
    const user = this.accounts.get(userId);
    const userAchs = user?.achievements || {};

    return ACHIEVEMENTS.map(ach => ({
      id: ach.id,
      name: ach.name,
      description: ach.description,
      icon: ach.icon,
      category: ach.category,
      xpReward: ach.xpReward,
      isUnlocked: Boolean(userAchs[ach.id]),
      unlockedAt: userAchs[ach.id]?.unlockedAt || null
    }));
  }
}

const accountManager = new AccountManager();

// Aucune modification en attente ne doit être perdue quand le serveur s'arrête.
process.on('exit', () => accountManager.flushStorageSync());
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => process.exit(0));
}

module.exports = accountManager;
