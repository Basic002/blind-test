// Vérifie la recherche de playlists Deezer exposée à l'écran hôte.
const http = require('http');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(body) });
        } catch (err) {
          reject(err);
        }
      });
    }).on('error', reject);
  });
}

async function run() {
  console.log('--- TEST DE LA RECHERCHE DE PLAYLISTS ---');
  const PORT = process.env.PORT || 3000;
  require('../src/server.js');
  await new Promise(r => setTimeout(r, 800));
  const base = `http://localhost:${PORT}/api/deezer/search-playlists`;

  const ok = await getJson(`${base}?q=${encodeURIComponent('disney')}`);
  assert(ok.status === 200, `Statut 200 attendu, reçu ${ok.status}`);
  assert(Array.isArray(ok.data.results) && ok.data.results.length > 0, 'Des playlists Disney devraient être trouvées');
  const first = ok.data.results[0];
  assert(/^\d+$/.test(first.id) && first.title && first.nbTracks >= 4, 'Chaque résultat doit avoir un id, un titre et au moins 4 titres');
  console.log(`✅ ${ok.data.results.length} playlists trouvées (ex : "${first.title}", ${first.nbTracks} titres)`);

  const tooShort = await getJson(`${base}?q=a`);
  assert(tooShort.status === 400, 'Une recherche d\'un seul caractère doit être refusée');
  console.log('✅ Recherche trop courte refusée');

  console.log('\n🎉 TEST DE LA RECHERCHE DE PLAYLISTS VALIDÉ !');
}

// Sous Windows, quitter pendant que les connexions fetch (Deezer) se ferment peut faire planter Node :
// on laisse quelques instants avant de sortir.
const exitSoon = code => setTimeout(() => process.exit(code), 300);

run().then(() => exitSoon(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  exitSoon(1);
});
