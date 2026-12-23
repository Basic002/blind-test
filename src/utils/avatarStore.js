const crypto = require('crypto');

// Photos des joueurs (selfies) : elles ne sont plus recopiées dans chaque liste de joueurs.
// Les listes contiennent un lien court (/api/avatar/<empreinte>) et chaque appareil ne
// télécharge une photo qu'une fois (mise en cache par le navigateur). Sans cela, une liste
// de N joueurs pesait N × 150 Ko et partait à N destinataires à chaque changement d'équipe.
const PHOTO_TTL_MS = 6 * 60 * 60 * 1000;
// Mémoire totale plafonnée (et non un simple nombre de photos) : au-delà, la photo utilisée
// il y a le plus longtemps est oubliée. Si elle sert encore, elle est remise en mémoire à la
// prochaine liste de joueurs envoyée.
const MAX_PHOTO_BYTES = 64 * 1024 * 1024;
const DATA_URL_REGEX = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

const byHash = new Map(); // empreinte -> { data, lastUsed }
const hashOf = new Map(); // data URL -> empreinte
let totalBytes = 0;

function forget(hash) {
  const entry = byHash.get(hash);
  if (!entry) return;
  hashOf.delete(entry.data);
  byHash.delete(hash);
  totalBytes -= entry.data.length;
}

// Photo remplacée, compte supprimé ou salon fermé : le lien ne répond plus aussitôt.
function forgetPhoto(avatar) {
  if (typeof avatar !== 'string') return;
  const hash = hashOf.get(avatar);
  if (hash) forget(hash);
}

function storageInfo() {
  return { count: byHash.size, bytes: totalBytes, maxBytes: MAX_PHOTO_BYTES };
}

// Avatar tel qu'il est envoyé aux autres appareils : icône inchangée, photo remplacée par son lien.
function publicAvatar(avatar) {
  if (typeof avatar !== 'string' || !avatar.startsWith('data:')) return avatar;
  let hash = hashOf.get(avatar);
  if (!hash) {
    hash = crypto.createHash('sha256').update(avatar).digest('hex').slice(0, 32);
    hashOf.set(avatar, hash);
    byHash.set(hash, { data: avatar, lastUsed: Date.now() });
    totalBytes += avatar.length;
    while (totalBytes > MAX_PHOTO_BYTES && byHash.size > 1) forget(byHash.keys().next().value);
  } else {
    // Remise en fin de Map : l'ordre de la Map est celui de la dernière utilisation.
    const entry = byHash.get(hash);
    entry.lastUsed = Date.now();
    byHash.delete(hash);
    byHash.set(hash, entry);
  }
  return `/api/avatar/${hash}`;
}

// Photo à servir pour un lien /api/avatar/<empreinte>, ou null si elle est inconnue ou expirée.
// La consulter ne prolonge pas sa durée de vie : sinon il suffirait de rappeler le lien en
// boucle pour la garder en ligne après la partie.
function getPhoto(hash) {
  if (typeof hash !== 'string' || !/^[a-f0-9]{32}$/.test(hash)) return null;
  const entry = byHash.get(hash);
  if (!entry) return null;
  const match = DATA_URL_REGEX.exec(entry.data);
  if (!match) return null;
  return { type: match[1], body: Buffer.from(match[2], 'base64') };
}

const sweep = setInterval(() => {
  const now = Date.now();
  for (const [hash, entry] of byHash) {
    if (now - entry.lastUsed > PHOTO_TTL_MS) forget(hash);
  }
}, 10 * 60 * 1000);
if (sweep.unref) sweep.unref();

module.exports = { publicAvatar, getPhoto, forgetPhoto, storageInfo };
