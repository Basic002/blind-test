const MAX_IMAGE_AVATAR_LENGTH = 150000;
const MAX_ICON_AVATAR_LENGTH = 30;

// Un avatar est soit une image (data URL ou lien http(s)) de taille raisonnable,
// soit l'identifiant court d'une icône. Tout le reste retombe sur l'avatar par défaut.
function sanitizeAvatar(avatar, fallback = 'fox') {
  if (typeof avatar !== 'string') return fallback;
  const isImage = avatar.startsWith('data:image/') || avatar.startsWith('http://') || avatar.startsWith('https://');
  if (isImage) {
    return avatar.length <= MAX_IMAGE_AVATAR_LENGTH ? avatar : fallback;
  }
  const trimmed = avatar.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_ICON_AVATAR_LENGTH ? trimmed : fallback;
}

module.exports = { sanitizeAvatar };
