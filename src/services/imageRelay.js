const crypto = require('crypto');

// Pochettes et images de playlists : le serveur les demande à Deezer à la place des joueurs, dont
// l'adresse IP n'est donc transmise à personne. Les appareils reçoivent un lien opaque
// (/api/image/<empreinte>) : seules les images que le serveur a lui-même proposées sont servies,
// ce n'est pas un relais ouvert.
// Serveurs de fichiers de Deezer : seules adresses que les relais (images et extraits) contactent.
const DEEZER_CDN = /^https:\/\/[a-z0-9-]+\.dzcdn\.net\//;
const isDeezerFile = url => typeof url === 'string' && DEEZER_CDN.test(url);
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const FETCH_TIMEOUT_MS = 8000;
const MAX_LINKS = 5000;
const MAX_IMAGE_BYTES = 1024 * 1024;
const MAX_CACHE_BYTES = 16 * 1024 * 1024;
const MAX_PARALLEL = 16;

const links = new Map(); // empreinte -> adresse chez Deezer
const cache = new Map(); // empreinte -> { type, body }
const inFlight = new Map();
let cachedBytes = 0;

// Lien à envoyer aux appareils pour une image de Deezer (null si l'adresse n'en est pas une).
function imageLink(url) {
  if (!isDeezerFile(url)) return null;
  const id = crypto.createHash('sha256').update(url).digest('hex').slice(0, 32);
  // Remis en fin de Map : les liens les plus anciens sont oubliés en premier.
  links.delete(id);
  links.set(id, url);
  if (links.size > MAX_LINKS) links.delete(links.keys().next().value);
  return `/api/image/${id}`;
}

async function download(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: 'error' });
  const type = (res.headers.get('content-type') || '').split(';')[0].trim();
  const tooBig = Number(res.headers.get('content-length')) > MAX_IMAGE_BYTES;
  if (!res.ok || !res.body || !IMAGE_TYPES.has(type) || tooBig) {
    if (res.body) res.body.cancel().catch(() => {});
    throw new Error('Image indisponible');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > MAX_IMAGE_BYTES) throw new Error('Image trop lourde');
    chunks.push(chunk);
  }
  return { type, body: Buffer.concat(chunks) };
}

// Image d'un lien, ou null si le lien est inconnu. Tous les écrans d'un salon demandent la même
// pochette au même moment : une seule requête part vers Deezer.
async function getImage(id) {
  const known = cache.get(id);
  if (known) {
    cache.delete(id);
    cache.set(id, known);
    return known;
  }
  const url = links.get(id);
  if (!url) return null;
  if (inFlight.has(id)) return inFlight.get(id);
  if (inFlight.size >= MAX_PARALLEL) throw new Error('Trop d\'images demandées');

  const pending = download(url).then(image => {
    cache.set(id, image);
    cachedBytes += image.body.length;
    while (cachedBytes > MAX_CACHE_BYTES) {
      const [oldest, entry] = cache.entries().next().value;
      cache.delete(oldest);
      cachedBytes -= entry.body.length;
    }
    return image;
  }).finally(() => inFlight.delete(id));
  inFlight.set(id, pending);
  return pending;
}

module.exports = { imageLink, getImage, isDeezerFile };
