// Vérifie le classement global : tri, exclusion des comptes sans partie et aucune donnée sensible.
const http = require('http');
const accountManager = require('../src/services/accountManager');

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
  console.log('--- TEST DU CLASSEMENT GLOBAL ---');
  const suffix = Math.floor(Math.random() * 10000);
  const champion = await accountManager.register(`Champion${suffix}`, 'secret123', 'fox', { showInLeaderboard: true });
  const regular = await accountManager.register(`Regulier${suffix}`, 'secret123', 'cat', { showInLeaderboard: true });
  const newbie = await accountManager.register(`Novice${suffix}`, 'secret123', 'owl', { showInLeaderboard: true });

  for (let i = 0; i < 3; i++) {
    accountManager.recordGameEnd(champion.user.id, { score: 8000, rank: 1, totalPlayers: 4, roundsTotal: 10, correctCount: 8, themeId: 'disney' });
  }
  accountManager.recordGameEnd(regular.user.id, { score: 30000, rank: 2, totalPlayers: 4, roundsTotal: 10, correctCount: 9, themeId: 'disney' });

  const PORT = process.env.PORT || 3000;
  require('../src/server.js');
  await new Promise(r => setTimeout(r, 800));
  const base = `http://localhost:${PORT}/api/leaderboard`;

  const byWins = await getJson(`${base}?sort=wins`);
  assert(byWins.status === 200, 'Statut 200 attendu');
  const winsNames = byWins.data.players.map(p => p.username);
  assert(winsNames[0] === `Champion${suffix}`, 'Le joueur avec le plus de victoires doit être 1er');
  assert(!winsNames.includes(`Novice${suffix}`), 'Un compte sans partie ne doit pas être classé');
  console.log(`✅ Tri par victoires : ${winsNames.join(', ')}`);

  const byPoints = await getJson(`${base}?sort=points`);
  assert(byPoints.data.players[0].username === `Regulier${suffix}`, 'Le joueur avec le plus de points cumulés doit être 1er');
  console.log('✅ Tri par points cumulés');

  const fallback = await getJson(`${base}?sort=nimporte`);
  assert(fallback.status === 200 && Array.isArray(fallback.data.players), 'Un tri inconnu doit retomber sur le niveau');

  const serialized = JSON.stringify(byWins.data);
  for (const field of ['passwordHash', 'salt', 'sessions', 'tokens']) {
    assert(!serialized.includes(field), `Le champ sensible "${field}" ne doit pas apparaître dans le classement`);
  }
  console.log('✅ Aucune donnée sensible exposée');

  console.log('\n🎉 TEST DU CLASSEMENT GLOBAL VALIDÉ !');
}

run().then(() => process.exit(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  process.exit(1);
});
