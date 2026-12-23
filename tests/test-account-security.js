// Vérifie la sécurité du compte côté serveur : changement de mot de passe, code de secours,
// réinitialisation du mot de passe oublié et suppression définitive du compte.
const http = require('http');
const { io } = require('socket.io-client');
const accountManager = require('../src/services/accountManager');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const once = (socket, event) => new Promise(r => socket.once(event, r));
const wait = ms => new Promise(r => setTimeout(r, ms));

let BASE = '';
function request(method, path, { token, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(`${BASE}${path}`, {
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
          resolve({ status: res.statusCode, data: JSON.parse(data), headers: res.headers });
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
  console.log('--- TEST : SÉCURITÉ DU COMPTE ---');
  const PORT = process.env.PORT || 3000;
  require('../src/server.js');
  await wait(800);
  BASE = `http://localhost:${PORT}`;
  const suffix = Math.floor(Math.random() * 10000);
  const name = `Secu${suffix}`;

  // --- Inscription : un code de secours est remis une seule fois ---
  const reg = await request('POST', '/api/auth/register', { body: { username: name, password: 'premierMotDePasse', avatar: 'fox' } });
  assert(reg.status === 200 && /^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/.test(reg.data.recoveryCode), 'Un code de secours doit être remis à l\'inscription');
  assert(reg.data.user.hasRecoveryCode === true, 'Le profil indique qu\'un code de secours existe');
  const firstCode = reg.data.recoveryCode;
  let token = reg.data.token;
  const me = await request('GET', '/api/auth/me', { token });
  assert(!JSON.stringify(me.data).includes('recovery') || !JSON.stringify(me.data).includes(firstCode.replace(/-/g, '')), 'Le code ne doit jamais être renvoyé ensuite');
  assert(!('recoveryHash' in me.data.user), 'L\'empreinte du code ne doit pas être exposée');
  console.log('✅ Code de secours remis à l\'inscription, jamais réexposé');

  // --- Changement de mot de passe ---
  const otherDevice = (await accountManager.login(name, 'premierMotDePasse')).token;
  const noAuth = await request('POST', '/api/auth/password', { body: { currentPassword: 'premierMotDePasse', newPassword: 'deuxiemeMotDePasse' } });
  assert(noAuth.status === 401, 'Changer de mot de passe exige d\'être connecté');
  const wrong = await request('POST', '/api/auth/password', { token, body: { currentPassword: 'mauvais', newPassword: 'deuxiemeMotDePasse' } });
  assert(wrong.status === 400 && /incorrect/.test(wrong.data.error), 'Le mot de passe actuel est vérifié');
  const weak = await request('POST', '/api/auth/password', { token, body: { currentPassword: 'premierMotDePasse', newPassword: 'azerty123' } });
  assert(weak.status === 400, 'Les règles de mot de passe s\'appliquent au changement');
  const changed = await request('POST', '/api/auth/password', { token, body: { currentPassword: 'premierMotDePasse', newPassword: 'deuxiemeMotDePasse' } });
  assert(changed.status === 200 && changed.data.token && changed.data.token !== token, 'Le changement renvoie une nouvelle session');
  assert((await request('GET', '/api/auth/me', { token })).status === 401, 'L\'ancienne session est révoquée');
  assert((await request('GET', '/api/auth/me', { token: otherDevice })).status === 401, 'Les sessions des autres appareils sont révoquées');
  token = changed.data.token;
  assert((await request('GET', '/api/auth/me', { token })).status === 200, 'La nouvelle session fonctionne');
  let oldLogin = null;
  try { await accountManager.login(name, 'premierMotDePasse'); } catch (err) { oldLogin = err.message; }
  assert(oldLogin, 'L\'ancien mot de passe ne fonctionne plus');
  console.log('✅ Changement de mot de passe (ancien vérifié, sessions révoquées)');

  // Le changement de mot de passe remplace le code de secours : un code créé par quelqu'un
  // qui connaissait l'ancien mot de passe ne permet plus de reprendre le compte.
  assert(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/.test(changed.data.recoveryCode || '') && changed.data.recoveryCode !== firstCode, 'Un nouveau code de secours est remis au changement de mot de passe');
  const staleAfterChange = await request('POST', '/api/auth/reset-password', { body: { username: name, recoveryCode: firstCode, newPassword: 'motDePassePirate' } });
  assert(staleAfterChange.status === 400, 'L\'ancien code de secours ne marche plus après un changement de mot de passe');
  const codeAfterChange = changed.data.recoveryCode;
  console.log('✅ Code de secours renouvelé au changement de mot de passe');

  // --- Mot de passe oublié avec le code de secours ---
  const badCode = await request('POST', '/api/auth/reset-password', { body: { username: name, recoveryCode: 'AAAA-AAAA-AAAA-AAAA', newPassword: 'troisiemeMotDePasse' } });
  const unknown = await request('POST', '/api/auth/reset-password', { body: { username: `Inconnu${suffix}`, recoveryCode: codeAfterChange, newPassword: 'troisiemeMotDePasse' } });
  assert(badCode.status === 400 && unknown.status === 400 && badCode.data.error === unknown.data.error, 'Même erreur que le pseudo existe ou non');

  // Un tiers ne peut pas bloquer le compte : faux codes en série, puis 10 mauvais mots de
  // passe depuis une autre adresse ; le titulaire se connecte et réinitialise quand même.
  for (let i = 0; i < 12; i++) {
    await accountManager.resetPassword(name, 'BBBB-BBBB-BBBB-BBBB', 'peuImporte123').catch(() => {});
  }
  for (let i = 0; i < 10; i++) {
    await accountManager.login(name, `mauvais${i}`, '203.0.113.7').catch(() => {});
  }
  const lockedOut = await accountManager.login(name, 'deuxiemeMotDePasse', '203.0.113.7').catch(err => err.message);
  assert(typeof lockedOut === 'string' && /Trop de tentatives/.test(lockedOut), 'L\'adresse qui accumule les échecs est bloquée pour ce compte');
  const victimLogin = await accountManager.login(name, 'deuxiemeMotDePasse', '198.51.100.9');
  assert(victimLogin.token, 'Le titulaire peut toujours se connecter depuis son adresse');
  console.log('✅ Pas de blocage du compte par un tiers (faux codes, échecs depuis une autre adresse)');

  const reset = await request('POST', '/api/auth/reset-password', { body: { username: name.toLowerCase(), recoveryCode: codeAfterChange.toLowerCase().replace(/-/g, ' '), newPassword: 'troisiemeMotDePasse' } });
  assert(reset.status === 200 && reset.data.token, `La réinitialisation avec le bon code doit réussir (${reset.data.error || ''})`);
  assert(reset.data.recoveryCode && reset.data.recoveryCode !== codeAfterChange, 'Un nouveau code de secours est remis');
  assert((await request('GET', '/api/auth/me', { token })).status === 401, 'Les sessions d\'avant la réinitialisation sont révoquées');
  const reuse = await request('POST', '/api/auth/reset-password', { body: { username: name, recoveryCode: codeAfterChange, newPassword: 'quatriemeMotDePasse' } });
  assert(reuse.status === 400, 'Un code de secours ne sert qu\'une fois');
  token = reset.data.token;
  const loggedIn = await accountManager.login(name, 'troisiemeMotDePasse');
  assert(loggedIn.token, 'Le nouveau mot de passe fonctionne');
  console.log('✅ Mot de passe oublié : code à usage unique, sessions révoquées');

  // --- Nouveau code de secours depuis le profil ---
  const regenWrong = await request('POST', '/api/auth/recovery-code', { token, body: { password: 'mauvais' } });
  assert(regenWrong.status === 400, 'Régénérer le code exige le mot de passe (une session volée ne suffit pas)');
  const regen = await request('POST', '/api/auth/recovery-code', { token, body: { password: 'troisiemeMotDePasse' } });
  assert(regen.status === 200 && regen.data.recoveryCode && regen.headers['cache-control'] === 'no-store', 'Nouveau code remis, non mis en cache');
  const staleCode = await request('POST', '/api/auth/reset-password', { body: { username: name, recoveryCode: reset.data.recoveryCode, newPassword: 'cinquiemeMotDePasse' } });
  assert(staleCode.status === 400, 'L\'ancien code est remplacé par le nouveau');
  console.log('✅ Code de secours régénéré depuis le profil');

  // --- Suppression du compte ---
  const friend = await accountManager.register(`Ami${suffix}`, 'motDePasseAmi', 'tiger');
  accountManager.addFriend(friend.user.id, name);
  accountManager.recordGameEnd(loggedIn.user.id, { score: 5000, rank: 1, totalPlayers: 2, roundsTotal: 5, correctCount: 4, themeId: 'disney' });
  accountManager.setLeaderboardVisibility(loggedIn.user.id, true);
  assert(accountManager.getLeaderboard('xp', 1000).some(p => p.username === name), 'Le compte figure dans le classement avant la suppression');

  const host = io(BASE, { reconnection: false });
  await once(host, 'connect');
  host.emit('create_room');
  const room = await once(host, 'room_created');
  const phone = io(BASE, { reconnection: false });
  await once(phone, 'connect');
  const selfie = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
  phone.emit('join_room', { roomCode: room.roomCode, nickname: 'Supprime', avatar: selfie, token });
  const joined = await once(phone, 'join_success');
  assert(joined.player.isRegistered && !('userId' in joined.player), 'Le joueur est rattaché à son compte avant la suppression');
  const boardBefore = await request('GET', '/api/leaderboard?sort=xp');
  assert(boardBefore.data.players.some(p => p.username === name), 'Le compte figure au classement (mis en cache) avant la suppression');
  const lobbyAfterDelete = once(phone, 'lobby_update');

  const delWrong = await request('POST', '/api/auth/delete-account', { token, body: { password: 'mauvais' } });
  assert(delWrong.status === 400, 'La suppression exige le mot de passe');
  const del = await request('POST', '/api/auth/delete-account', { token, body: { password: 'troisiemeMotDePasse' } });
  assert(del.status === 200 && del.data.ok, 'La suppression doit réussir');
  assert((await request('GET', '/api/auth/me', { token })).status === 401, 'La session du compte supprimé est invalide');
  let deletedLogin = null;
  try { await accountManager.login(name, 'troisiemeMotDePasse'); } catch (err) { deletedLogin = err.message; }
  assert(deletedLogin, 'On ne peut plus se connecter au compte supprimé');
  assert(!accountManager.getLeaderboard('xp', 1000).some(p => p.username === name), 'Le compte disparaît du classement');
  const boardAfter = await request('GET', '/api/leaderboard?sort=xp');
  assert(!boardAfter.data.players.some(p => p.username === name), 'Le classement en cache ne montre plus le compte supprimé');
  const fileData = require('fs').readFileSync(require('path').join(process.env.MELOVIX_DATA_DIR, 'accounts.json'), 'utf8');
  assert(!fileData.includes(loggedIn.user.id), 'Le compte supprimé est effacé du disque immédiatement');
  const lobbyNow = await lobbyAfterDelete;
  const mine = lobbyNow.players.find(p => p.nickname === 'Supprime');
  assert(mine && mine.avatar === 'fox' && !mine.isRegistered, 'La photo du compte supprimé disparaît des écrans du salon');
  assert(!accountManager.getFriends(friend.user.id).friends.some(f => f.username === name), 'Le compte disparaît des listes d\'amis');
  const again = await accountManager.register(name, 'nouveauCompte123', 'fox');
  assert(again.user.id !== loggedIn.user.id, 'Le pseudo est de nouveau libre');
  console.log('✅ Compte supprimé : sessions, classement, amis, pseudo libéré');

  // La manette continue la partie en invitée.
  host.emit('update_settings', { totalRounds: 1 });
  const lobby = await once(phone, 'settings_updated');
  const me2 = lobby.players.find(p => p.nickname === 'Supprime');
  assert(me2 && !me2.isRegistered, 'La manette du compte supprimé continue comme invitée');
  console.log('✅ Partie en cours poursuivie en invité');

  host.disconnect();
  phone.disconnect();
  console.log('\n🎉 TEST « SÉCURITÉ DU COMPTE » VALIDÉ !');
}

const exitSoon = code => setTimeout(() => process.exit(code), 300);

run().then(() => exitSoon(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  exitSoon(1);
});
