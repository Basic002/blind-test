const { THEMES } = require('../config/themes');
const { ANIME_CATALOG } = require('../config/animeCatalog');
const { DISNEY_CATALOG } = require('../config/disneyCatalog');
const { CINEMA_CATALOG } = require('../config/cinemaCatalog');
const { SERIES_CATALOG } = require('../config/seriesCatalog');
const { GAMING_CATALOG } = require('../config/gamingCatalog');

const playlistCache = new Map();
const trackPreviewCache = new Map();
const CACHE_TTL_MS = 1000 * 60 * 8;

let cachedAnimeData = null;
let cachedDisneyData = null;
let cachedCinemaData = null;
let cachedSeriesData = null;
let cachedGamingData = null;
const multiPlaylistCache = new Map();

// Caches bornés : au-delà de la limite, l'entrée la plus ancienne est supprimée
// (une Map garde l'ordre d'insertion). Sans borne, des identifiants envoyés en boucle
// feraient grossir la mémoire du serveur indéfiniment.
const CACHE_LIMITS = new Map([[playlistCache, 200], [trackPreviewCache, 5000], [multiPlaylistCache, 50]]);
function setBounded(cache, key, value) {
  cache.delete(key);
  cache.set(key, value);
  const max = CACHE_LIMITS.get(cache) || 500;
  while (cache.size > max) cache.delete(cache.keys().next().value);
}

// Toutes les requêtes vers l'API Deezer passent par ici : délai maximal (une réponse qui
// n'arrive jamais ne bloque plus une partie), et nombre de requêtes simultanées plafonné pour
// tout le serveur (sinon quelques clients en boucle nous feraient bloquer par Deezer).
const DEEZER_TIMEOUT_MS = 8000;
const DEEZER_MAX_PARALLEL = 8;
const DEEZER_MAX_WAITING = 200;
let activeRequests = 0;
const waitingRequests = [];

async function deezerJson(url) {
  if (activeRequests >= DEEZER_MAX_PARALLEL) {
    if (waitingRequests.length >= DEEZER_MAX_WAITING) {
      throw new Error('Deezer est trop sollicité pour le moment. Réessaie dans un instant.');
    }
    // La place est transmise directement par la requête qui se termine.
    await new Promise(resolve => waitingRequests.push(resolve));
  } else {
    activeRequests++;
  }
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(DEEZER_TIMEOUT_MS) });
    if (!response.ok) throw new Error(`Erreur Deezer API (${response.status})`);
    return await response.json();
  } catch (err) {
    if (err && err.name === 'TimeoutError') throw new Error('Deezer ne répond pas. Réessaie dans un instant.');
    throw err;
  } finally {
    const next = waitingRequests.shift();
    if (next) next();
    else activeRequests--;
  }
}

// Demandes identiques et simultanées : une seule requête, dont tout le monde partage le résultat.
const inFlight = new Map();
function shareInFlight(key, load) {
  const pending = inFlight.get(key);
  if (pending) return pending;
  const promise = Promise.resolve().then(load).finally(() => inFlight.delete(key));
  inFlight.set(key, promise);
  return promise;
}

function cleanTitle(rawTitle) {
  if (!rawTitle) return '';
  return rawTitle
    .replace(/\s*\(remaster(ed)?(\s*\d+)?\)/gi, '')
    .replace(/\s*\(version\s+[^)]+\)/gi, '')
    .replace(/\s*-\s*remaster(ed)?(\s*\d+)?/gi, '')
    .trim();
}

async function fetchPlaylistTracks(playlistId) {
  const cached = playlistCache.get(playlistId);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached;
  }
  return shareInFlight(`playlist:${playlistId}`, () => loadPlaylistTracks(playlistId));
}

async function loadPlaylistTracks(playlistId) {
  const data = await deezerJson(`https://api.deezer.com/playlist/${playlistId}`);
  if (data.error) {
    throw new Error(data.error.message || 'Erreur lors du chargement de la playlist');
  }

  if (!data.tracks || !data.tracks.data || data.tracks.data.length === 0) {
    throw new Error('La playlist ne contient aucun morceau exploitable');
  }

  const validTracks = data.tracks.data
    .filter(track => track.preview && track.preview.length > 0)
    .map(track => ({
      id: String(track.id),
      title: cleanTitle(track.title_short || track.title),
      fullTitle: track.title,
      artist: track.artist ? track.artist.name : 'Inconnu',
      preview: track.preview,
      cover: track.album ? (track.album.cover_big || track.album.cover_medium) : null
    }));

  if (validTracks.length < 4) {
    throw new Error('La playlist doit contenir au moins 4 morceaux avec extraits audio');
  }

  const result = {
    id: playlistId,
    title: data.title,
    tracks: validTracks,
    timestamp: Date.now()
  };

  setBounded(playlistCache, playlistId, result);
  return result;
}

function parsePlaylistId(input) {
  if (!input) return null;
  const str = input.toString().trim();
  const match = str.match(/playlist\/(\d{1,20})(?!\d)/i);
  if (match) return match[1];
  if (/^\d{1,20}$/.test(str)) return str;
  return null;
}

async function fetchAnimeCatalog() {
  if (cachedAnimeData) return cachedAnimeData;
  cachedAnimeData = ANIME_CATALOG.map(item => ({
    id: String(item.id),
    anime: item.anime,
    title: item.title,
    fullTitle: `${item.title} (${item.anime})`,
    artist: item.artist,
    isAnime: true
  }));
  return cachedAnimeData;
}

async function fetchDisneyCatalog() {
  if (cachedDisneyData) return cachedDisneyData;
  cachedDisneyData = DISNEY_CATALOG.map(item => ({
    id: String(item.id),
    disney: item.disney,
    title: item.title,
    fullTitle: `${item.title} (${item.disney})`,
    artist: item.artist,
    isDisney: true
  }));
  return cachedDisneyData;
}

async function fetchCinemaCatalog() {
  if (cachedCinemaData) return cachedCinemaData;
  cachedCinemaData = CINEMA_CATALOG.map(item => ({
    id: String(item.id),
    cinema: item.cinema,
    title: item.title,
    fullTitle: `${item.title} (${item.cinema})`,
    artist: item.artist,
    cover: item.cover || null,
    isCinema: true
  }));
  return cachedCinemaData;
}

async function fetchSeriesCatalog() {
  if (cachedSeriesData) return cachedSeriesData;
  cachedSeriesData = SERIES_CATALOG.map(item => ({
    id: String(item.id),
    series: item.series,
    title: item.title,
    fullTitle: `${item.title} (${item.series})`,
    artist: item.artist,
    cover: item.cover || null,
    isSeries: true
  }));
  return cachedSeriesData;
}

async function fetchGamingCatalog() {
  if (cachedGamingData) return cachedGamingData;
  cachedGamingData = GAMING_CATALOG.map(item => ({
    id: String(item.id),
    gaming: item.gaming,
    title: item.title,
    fullTitle: `${item.title} (${item.gaming})`,
    artist: item.artist,
    cover: item.cover || null,
    isGaming: true
  }));
  return cachedGamingData;
}

// Fusionne plusieurs playlists Deezer en un seul pool, sans doublons (même id ou même titre/artiste).
async function fetchMergedPlaylists(cacheKey, playlistIds, errorMessage) {
  const cached = multiPlaylistCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.tracks;
  }
  return shareInFlight(`merged:${cacheKey}`, () => loadMergedPlaylists(cacheKey, playlistIds, errorMessage));
}

async function loadMergedPlaylists(cacheKey, playlistIds, errorMessage) {
  const responses = await Promise.all(
    playlistIds.map(id => deezerJson(`https://api.deezer.com/playlist/${id}`).catch(() => null))
  );

  const seenIds = new Set();
  const seenKeys = new Set();
  const tracks = [];

  for (const p of responses) {
    if (!p || !p.tracks || !p.tracks.data) continue;
    for (const t of p.tracks.data) {
      if (!t.preview || t.preview.length === 0) continue;
      if (seenIds.has(t.id)) continue;

      const title = cleanTitle(t.title_short || t.title);
      const artist = t.artist ? t.artist.name : 'Inconnu';
      const key = `${artist.toLowerCase()}:::${title.toLowerCase()}`.replace(/\s+/g, ' ').trim();
      if (seenKeys.has(key)) continue;

      seenIds.add(t.id);
      seenKeys.add(key);

      tracks.push({
        id: String(t.id),
        title,
        fullTitle: t.title,
        artist,
        preview: t.preview,
        cover: t.album ? (t.album.cover_big || t.album.cover_medium) : null
      });
    }
  }

  if (tracks.length < 4) {
    throw new Error(errorMessage);
  }

  setBounded(multiPlaylistCache, cacheKey, { tracks, timestamp: Date.now() });
  return tracks;
}

const RAP_FR_PLAYLISTS = [
  '1999435002',
  '11355471784',
  '10692649262',
  '9563400362',
  '3272614282'
];

function fetchRapFrTracks() {
  return fetchMergedPlaylists('rap-fr', RAP_FR_PLAYLISTS, 'Impossible de charger les morceaux de Rap Français');
}

const ROCK_PLAYLISTS = [
  '1306931615',
  '2655390504',
  '61217294'
];

function fetchRockTracks() {
  return fetchMergedPlaylists('rock', ROCK_PLAYLISTS, 'Impossible de charger les morceaux de Rock/Métal');
}

async function getFreshTrackPreview(trackId) {
  if (!trackId) return null;
  const strId = String(trackId);
  const cached = trackPreviewCache.get(strId);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.url;
  }
  return shareInFlight(`track:${strId}`, () => loadTrackPreview(strId));
}

async function loadTrackPreview(strId) {
  try {
    const data = await deezerJson(`https://api.deezer.com/track/${strId}`);
    if (!data.preview) return null;

    setBounded(trackPreviewCache, strId, {
      url: data.preview,
      cover: data.album ? (data.album.cover_big || data.album.cover_medium || null) : null,
      expiresAt: Date.now() + 1000 * 60 * 8
    });
    return data.preview;
  } catch (err) {
    return null;
  }
}

// Thèmes tirés au sort par le mode « Mix Surprise ».
const MIX_SOURCE_THEMES = ['disney', 'anime', 'cinema', 'series', 'gaming', 'rap-fr', '80s-fr', '2000s', 'pop-hits', 'rock'];

// Regroupe les morceaux de plusieurs thèmes ; chaque morceau garde son thème d'origine (sourceTheme)
// pour que ses leurres soient tirés dans le même thème.
async function fetchMixTracks() {
  const results = await Promise.allSettled(MIX_SOURCE_THEMES.map(id => getTracksForTheme(id)));
  const tracks = [];
  const loadedThemes = [];
  results.forEach((result, idx) => {
    if (result.status !== 'fulfilled' || !Array.isArray(result.value) || result.value.length < 4) return;
    const sourceTheme = MIX_SOURCE_THEMES[idx];
    loadedThemes.push(sourceTheme);
    for (const t of result.value) tracks.push({ ...t, sourceTheme });
  });
  if (loadedThemes.length < 2) {
    throw new Error('Impossible de charger assez de thèmes pour le Mix');
  }
  return tracks;
}

const playlistSearchCache = new Map();
const SEARCH_CACHE_TTL_MS = 1000 * 60 * 5;

// Recherche de playlists publiques Deezer par mots-clés (pour l'écran hôte).
async function searchPlaylists(query) {
  const q = String(query || '').trim();
  if (q.length < 2 || q.length > 80) {
    throw new Error('La recherche doit contenir entre 2 et 80 caractères');
  }
  const key = q.toLowerCase();
  const cached = playlistSearchCache.get(key);
  if (cached && Date.now() - cached.timestamp < SEARCH_CACHE_TTL_MS) {
    return cached.results;
  }

  const data = await deezerJson(`https://api.deezer.com/search/playlist?q=${encodeURIComponent(q)}&limit=12`);
  if (data.error) {
    throw new Error(data.error.message || 'Recherche Deezer impossible');
  }

  const results = (Array.isArray(data.data) ? data.data : [])
    .filter(p => p && p.id && p.nb_tracks >= 4)
    .map(p => ({
      id: String(p.id),
      title: String(p.title || 'Sans titre').slice(0, 120),
      nbTracks: Number(p.nb_tracks) || 0,
      picture: typeof p.picture_medium === 'string' && p.picture_medium.startsWith('https://') ? p.picture_medium : null,
      owner: p.user && p.user.name ? String(p.user.name).slice(0, 60) : null
    }));

  playlistSearchCache.set(key, { results, timestamp: Date.now() });
  if (playlistSearchCache.size > 200) {
    playlistSearchCache.delete(playlistSearchCache.keys().next().value);
  }
  return results;
}

// Pochette connue grâce à un appel précédent à getFreshTrackPreview (utile pour les catalogues
// Disney, animés… qui n'ont pas de pochette enregistrée).
function getCachedTrackCover(trackId) {
  const cached = trackPreviewCache.get(String(trackId));
  return cached ? cached.cover || null : null;
}

async function getTracksForTheme(themeId, customPlaylistId = null) {
  if (themeId === 'mix') {
    return await fetchMixTracks();
  }
  if (themeId === 'anime') {
    return await fetchAnimeCatalog();
  }
  if (themeId === 'disney') {
    return await fetchDisneyCatalog();
  }
  if (themeId === 'cinema') {
    return await fetchCinemaCatalog();
  }
  if (themeId === 'series') {
    return await fetchSeriesCatalog();
  }
  if (themeId === 'gaming') {
    return await fetchGamingCatalog();
  }
  if (themeId === 'rap-fr') {
    return await fetchRapFrTracks();
  }
  if (themeId === 'rock') {
    return await fetchRockTracks();
  }

  let targetPlaylistId = null;

  if (themeId === 'custom' && customPlaylistId) {
    targetPlaylistId = parsePlaylistId(customPlaylistId);
    if (!targetPlaylistId) {
      throw new Error('ID ou URL de playlist Deezer invalide');
    }
  } else {
    const theme = THEMES.find(t => t.id === themeId);
    if (!theme) {
      throw new Error(`Thème introuvable : ${themeId}`);
    }
    targetPlaylistId = theme.playlistId;
  }

  const playlist = await fetchPlaylistTracks(targetPlaylistId);
  return playlist.tracks;
}

module.exports = {
  fetchPlaylistTracks,
  fetchAnimeCatalog,
  fetchDisneyCatalog,
  fetchCinemaCatalog,
  fetchSeriesCatalog,
  fetchGamingCatalog,
  fetchRapFrTracks,
  fetchRockTracks,
  getFreshTrackPreview,
  getCachedTrackCover,
  searchPlaylists,
  parsePlaylistId,
  getTracksForTheme,
  cleanTitle
};
