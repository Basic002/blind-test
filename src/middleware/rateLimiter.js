const { getClientIp, rateLimitKey } = require('../utils/clientIp');

class SimpleRateLimiter {
  constructor(windowMs = 60000, maxAttempts = 10, message = 'Trop de requêtes, veuillez réessayer plus tard.') {
    this.windowMs = windowMs;
    this.maxAttempts = maxAttempts;
    this.message = message;
    this.records = new Map();

    this.cleanupTimer = setInterval(() => {
      this.cleanup();
    }, 120000);

    if (this.cleanupTimer.unref) {
      this.cleanupTimer.unref();
    }
  }

  cleanup() {
    const now = Date.now();
    for (const [key, timestamps] of this.records.entries()) {
      const valid = timestamps.filter(t => now - t < this.windowMs);
      if (valid.length === 0) {
        this.records.delete(key);
      } else {
        this.records.set(key, valid);
      }
    }
  }

  // Vérifie sans compter de tentative (pour ne compter que les échecs, par exemple).
  isBlocked(key) {
    const now = Date.now();
    const valid = (this.records.get(key) || []).filter(t => now - t < this.windowMs);
    return valid.length >= this.maxAttempts;
  }

  isAllowed(key) {
    const now = Date.now();
    const timestamps = this.records.get(key) || [];
    const valid = timestamps.filter(t => now - t < this.windowMs);

    if (valid.length >= this.maxAttempts) {
      const oldest = valid[0];
      const retryAfterSeconds = Math.ceil((oldest + this.windowMs - now) / 1000);
      return { allowed: false, retryAfterSeconds, message: this.message };
    }

    valid.push(now);
    this.records.set(key, valid);
    return { allowed: true, remaining: this.maxAttempts - valid.length };
  }

  // keyPrefix permet de partager le compteur avec l'équivalent Socket.IO (ex. « login »).
  middleware(keyPrefix) {
    return (req, res, next) => {
      const ip = rateLimitKey(getClientIp(req.headers, req.socket?.remoteAddress));
      const key = `${keyPrefix || req.path}:${ip}`;
      const check = this.isAllowed(key);
      if (!check.allowed) {
        res.setHeader('Retry-After', check.retryAfterSeconds);
        return res.status(429).json({
          error: check.message,
          retryAfter: check.retryAfterSeconds
        });
      }
      next();
    };
  }
}

const authLimiter = new SimpleRateLimiter(
  5 * 60 * 1000,
  10,
  'Trop de tentatives de connexion. Veuillez patienter 5 minutes avant de réessayer.'
);

const registerLimiter = new SimpleRateLimiter(
  10 * 60 * 1000,
  5,
  'Trop de créations de compte récentes depuis cette adresse. Veuillez patienter 10 minutes.'
);

// Recherche de playlists : évite de surcharger l'API Deezer depuis un même appareil.
const searchLimiter = new SimpleRateLimiter(
  60 * 1000,
  30,
  'Trop de recherches, patiente quelques secondes.'
);

// Écoute des extraits : large (40 joueurs sur la même box en mode sans écran), mais bornée.
const audioLimiter = new SimpleRateLimiter(
  60 * 1000,
  600,
  'Trop d\'extraits demandés. Patiente une minute.'
);

// Pochettes et images de playlists relayées : une par manche et par écran, plus les recherches.
const imageLimiter = new SimpleRateLimiter(
  60 * 1000,
  900,
  'Trop d\'images demandées. Patiente une minute.'
);

// Nouvelles photos d'avatar (les icônes ne sont pas comptées) : jusqu'à 150 Ko chacune.
const photoLimiter = new SimpleRateLimiter(
  60 * 1000,
  20,
  'Trop de photos envoyées. Patiente une minute.'
);

// Actions sensibles sur un compte (changer ou réinitialiser le mot de passe, code de secours,
// suppression) : elles testent un secret, en plus du verrouillage par compte.
const accountActionLimiter = new SimpleRateLimiter(
  5 * 60 * 1000,
  20,
  'Trop de tentatives. Patiente quelques minutes avant de réessayer.'
);

// Copie des données d'un compte : jusqu'à 150 Ko avec une photo.
const exportLimiter = new SimpleRateLimiter(
  5 * 60 * 1000,
  20,
  'Trop de téléchargements. Patiente quelques minutes.'
);

// Création de salons (écran hôte et mode sans écran) : un salon coûte de la mémoire et un QR code.
const roomLimiter = new SimpleRateLimiter(
  10 * 60 * 1000,
  20,
  'Trop de salons créés depuis cet appareil. Patiente quelques minutes.'
);

// Arrivées réussies dans un salon : un seul appareil ne peut pas remplir un salon de faux joueurs.
const joinLimiter = new SimpleRateLimiter(
  60 * 1000,
  30,
  'Trop d\'arrivées depuis cette adresse. Patiente une minute.'
);

// Codes de salon erronés : empêche de deviner les codes des salons en cours.
const joinFailLimiter = new SimpleRateLimiter(
  60 * 1000,
  15,
  'Trop de codes erronés. Patiente une minute avant de réessayer.'
);

// Reconnexions refusées : large, car tous les téléphones d'une soirée partagent la même adresse
// et peuvent se reconnecter ensemble après une coupure.
const rejoinFailLimiter = new SimpleRateLimiter(
  60 * 1000,
  80,
  'Trop de reconnexions refusées. Patiente une minute.'
);

// Lancements de partie : chacun peut demander des playlists à Deezer.
const startLimiter = new SimpleRateLimiter(
  5 * 60 * 1000,
  30,
  'Trop de parties lancées depuis cette adresse. Patiente quelques minutes.'
);

module.exports = {
  SimpleRateLimiter,
  roomLimiter,
  audioLimiter,
  imageLimiter,
  photoLimiter,
  rejoinFailLimiter,
  startLimiter,
  accountActionLimiter,
  exportLimiter,
  joinFailLimiter,
  joinLimiter,
  authLimiter,
  registerLimiter,
  searchLimiter
};
