const fs = require('fs');
const path = require('path');

const MAX_IMAGE_AVATAR_LENGTH = 150000;

// Photo d'avatar : uniquement une image encodée dans la page (selfie JPEG, PNG ou WebP).
// Les liens http(s) sont refusés : l'écran hôte et chaque téléphone chargeraient l'image
// depuis un serveur tiers, qui verrait leur adresse IP. Le SVG est refusé aussi.
const IMAGE_AVATAR_REGEX = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

// Icônes autorisées : les clés de APP_ICONS (public/js/icons.js), lues une fois au démarrage.
// Une valeur comme « __proto__ » ou « constructor » faisait planter l'affichage chez tous les joueurs.
function loadIconNames() {
  try {
    const src = fs.readFileSync(path.join(__dirname, '../../public/js/icons.js'), 'utf8');
    const block = src.slice(src.indexOf('const APP_ICONS = {'), src.indexOf('\n};'));
    const names = new Set();
    for (const match of block.matchAll(/^ {2}'?([a-z][a-z0-9_-]{0,29})'?\s*:/gm)) {
      names.add(match[1]);
    }
    return names;
  } catch (err) {
    return new Set();
  }
}

const AVATAR_ICONS = new Set(['fox', 'tiger', 'rocket', 'headphones', 'bolt', 'pizza', 'crown', 'unicorn', 'guitar', 'invader', ...loadIconNames()]);

function sanitizeAvatar(avatar, fallback = 'fox') {
  if (typeof avatar !== 'string') return fallback;
  if (avatar.startsWith('data:')) {
    return avatar.length <= MAX_IMAGE_AVATAR_LENGTH && IMAGE_AVATAR_REGEX.test(avatar) ? avatar : fallback;
  }
  const key = avatar.trim();
  return AVATAR_ICONS.has(key) ? key : fallback;
}

module.exports = { sanitizeAvatar, AVATAR_ICONS };
