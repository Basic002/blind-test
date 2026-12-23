// Vérifie les amis & rivaux : ajout, rival, suivi mutuel, retrait et authentification obligatoire.
const http = require('http');
const accountManager = require('../src/services/accountManager');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function request(method, url, { token, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(url, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {})
      }
    }, res => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(data) });
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function run() {
  console.log('--- TEST DES AMIS & RIVAUX ---');
  const suffix = Math.floor(Math.random() * 10000);
  const me = await accountManager.register(`Moi${suffix}`, 'secret123', 'fox');
  const ahead = await accountManager.register(`Devant${suffix}`, 'secret123', 'tiger', { showInLeaderboard: true });
  const behind = await accountManager.register(`Derriere${suffix}`, 'secret123', 'rocket', { showInLeaderboard: true });

  accountManager.recordGameEnd(ahead.user.id, { score: 9000, rank: 1, totalPlayers: 2, roundsTotal: 10, correctCount: 9, themeId: 'disney' });
  accountManager.recordGameEnd(ahead.user.id, { score: 9000, rank: 1, totalPlayers: 2, roundsTotal: 10, correctCount: 9, themeId: 'disney' });
  accountManager.recordGameEnd(me.user.id, { score: 5000, rank: 1, totalPlayers: 2, roundsTotal: 10, correctCount: 5, themeId: 'disney' });

  const PORT = process.env.PORT || 3000;
  require('../src/server.js');
  await new Promise(r => setTimeout(r, 800));
  const base = `http://localhost:${PORT}/api/friends`;

  const anonymous = await request('GET', base);
  assert(anonymous.status === 401, 'Sans jeton, la liste d\'amis doit être refusée');
  const forged = await request('GET', base, { token: 'x'.repeat(48) });
  assert(forged.status === 401, 'Un faux jeton doit être refusé');
  console.log('✅ Authentification obligatoire');

  const empty = await request('GET', base, { token: me.token });
  assert(empty.status === 200 && empty.data.friends.length === 1 && empty.data.rival === null, 'Sans ami, seul le joueur apparaît et il n\'a pas de rival');

  const added = await request('POST', base, { token: me.token, body: { username: `devant${suffix}` } });
  assert(added.status === 200, `Ajout par pseudo (insensible à la casse) attendu, reçu ${added.status}`);
  await request('POST', base, { token: me.token, body: { username: `Derriere${suffix}` } });
  const again = await request('POST', base, { token: me.token, body: { username: `Derriere${suffix}` } });
  assert(again.data.friends.length === 3, 'Ajouter deux fois le même ami ne doit pas créer de doublon');
  console.log('✅ Ajout d\'amis par pseudo, sans doublon');

  const self = await request('POST', base, { token: me.token, body: { username: `Moi${suffix}` } });
  assert(self.status === 400, 'On ne peut pas s\'ajouter soi-même');
  const unknown = await request('POST', base, { token: me.token, body: { username: 'PersonneIci' } });
  assert(unknown.status === 400, 'Un pseudo inconnu doit être refusé');
  console.log('✅ Ajouts invalides refusés');

  const list = again.data;
  assert(list.friends[0].username === `Devant${suffix}`, 'Le classement entre amis doit être trié par XP');
  assert(list.rival && list.rival.username === `Devant${suffix}` && list.rival.ahead, 'Le rival doit être l\'ami juste devant');
  assert(list.myRank === 2, 'Le joueur doit être 2e parmi ses amis');
  for (const field of ['passwordHash', 'salt', 'sessions', 'friends"']) {
    assert(!JSON.stringify(list.friends).includes(field), `Le champ sensible ${field} ne doit pas être exposé`);
  }
  console.log(`✅ Rival : ${list.rival.username} (${list.rival.xpGap} XP d'écart)`);

  await request('POST', base, { token: ahead.token, body: { username: `Moi${suffix}` } });
  const mutual = await request('GET', base, { token: me.token });
  assert(mutual.data.friends.find(f => f.username === `Devant${suffix}`).isMutual, 'Le suivi réciproque doit être signalé');
  assert(!mutual.data.friends.find(f => f.username === `Derriere${suffix}`).isMutual, 'Un suivi à sens unique n\'est pas mutuel');
  console.log('✅ Amitié mutuelle détectée');

  const removed = await request('DELETE', `${base}/${ahead.user.id}`, { token: me.token });
  assert(removed.data.friends.length === 2 && removed.data.rival.username === `Derriere${suffix}` && !removed.data.rival.ahead,
    'Après retrait, le rival devient celui qui talonne');
  console.log('✅ Retrait d\'un ami');

  // Déconnexion : le jeton est révoqué côté serveur et le jeton dans l'URL n'est plus accepté.
  const viaQuery = await request('GET', `http://localhost:${PORT}/api/auth/me?token=${behind.token}`);
  assert(viaQuery.status === 401, 'Le jeton ne doit plus être accepté dans l\'URL');
  const logout = await request('POST', `http://localhost:${PORT}/api/auth/logout`, { token: me.token });
  assert(logout.status === 200, 'La déconnexion doit réussir');
  const afterLogout = await request('GET', base, { token: me.token });
  assert(afterLogout.status === 401, 'Après déconnexion, le jeton doit être refusé');
  const second = await accountManager.login(`Derriere${suffix}`, 'secret123');
  await request('POST', `http://localhost:${PORT}/api/auth/logout`, { token: second.token, body: { allDevices: true } });
  const otherDevice = await request('GET', base, { token: behind.token });
  assert(otherDevice.status === 401, '« Tous les appareils » doit révoquer les autres sessions');
  console.log('✅ Déconnexion révoquée côté serveur (un appareil ou tous)');

  console.log('\n🎉 TEST DES AMIS & RIVAUX VALIDÉ !');
}

run().then(() => process.exit(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  process.exit(1);
});
