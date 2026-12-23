// Vérifie « Télécharger mes données » : copie complète, réservée au titulaire, sans aucun secret.
const accountManager = require('../src/services/accountManager');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function run() {
  console.log('--- TEST : TÉLÉCHARGER MES DONNÉES ---');
  const PORT = process.env.PORT || 3000;
  require('../src/server.js');
  await new Promise(r => setTimeout(r, 800));
  const ask = token => fetch(`http://localhost:${PORT}/api/auth/export`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });

  const suffix = Math.floor(Math.random() * 10000);
  const selfie = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
  const friendSelfie = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAg==';
  const me = await accountManager.register(`Export${suffix}`, 'motDePasseExport', 'fox');
  const friend = await accountManager.register(`Ami${suffix}`, 'motDePasseAmi', 'fox');
  accountManager.updateAvatar(me.user.id, selfie);
  accountManager.updateAvatar(friend.user.id, friendSelfie);
  accountManager.addFriend(me.user.id, friend.user.username);
  accountManager.recordGameEnd(me.user.id, { score: 4200, rank: 1, totalPlayers: 3, roundsTotal: 5, correctCount: 4, themeId: 'disney' });

  // 1. Contenu.
  const res = await ask(me.token);
  const text = await res.text();
  const data = JSON.parse(text);
  assert(res.status === 200 && res.headers.get('cache-control') === 'no-store', 'Copie servie et jamais mise en cache');
  assert(data.compte.pseudo === me.user.username && data.compte.avatar === selfie && data.compte.creeLe, 'Le profil et la photo sont dans la copie');
  assert(data.statistiques.gamesWon === 1 && data.progression.xp > 0, 'Les statistiques et la progression aussi');
  assert(data.succes.length > 0 && data.succes.every(s => s.nom), 'Les succès aussi');
  assert(data.amis.join() === friend.user.username, 'Les amis sont listés par leur pseudo');
  console.log('✅ Copie complète : profil, photo, statistiques, succès, amis');

  // 2. Aucun secret, et rien sur les amis au-delà de leur pseudo.
  const stored = accountManager.accounts.get(me.user.id);
  const secrets = [stored.passwordHash, stored.salt, stored.recoveryHash, me.token, me.recoveryCode, ...stored.sessions.map(s => s.hash)];
  assert(secrets.every(s => typeof s === 'string' && s.length > 10), 'Le test connaît bien les secrets à chercher');
  assert(!secrets.some(s => text.includes(s)), 'Aucun secret, même haché');
  assert(!text.includes(friend.user.id) && !text.includes(friendSelfie), 'Ni identifiant ni photo des amis');
  console.log('✅ Aucun secret, aucune donnée privée des amis');

  // 3. Un nouveau champ du compte doit être exporté, ou écarté ici en connaissance de cause.
  const exported = ['id', 'username', 'avatar', 'createdAt', 'lastLoginAt', 'passwordChangedAt', 'recoveryCreatedAt', 'sessions', 'showInLeaderboard', 'stats', 'progression', 'achievements', 'friends'];
  const secret = ['passwordHash', 'passwordAlgo', 'salt', 'recoveryHash'];
  const unknown = Object.keys(stored).filter(k => !exported.includes(k) && !secret.includes(k));
  assert(unknown.length === 0, `Champs du compte absents de la copie : ${unknown.join(', ')}`);
  console.log('✅ Tous les champs du compte sont pris en compte');

  // 4. Accès.
  assert((await ask(null)).status === 401 && (await ask('jeton-invente')).status === 401, 'Refusé sans session valide');
  const other = JSON.parse(await (await ask(friend.token)).text());
  assert(other.compte.pseudo === friend.user.username && other.amis.length === 0, 'Chacun ne reçoit que ses propres données');
  accountManager.revokeToken(me.token);
  assert((await ask(me.token)).status === 401, 'Refusé après déconnexion');
  let limited = false;
  for (let i = 0; i < 20 && !limited; i++) limited = (await ask(friend.token)).status === 429;
  assert(limited, 'Demandes en boucle limitées');
  console.log('✅ Réservé au titulaire connecté, demandes en boucle limitées');

  console.log('\n🎉 TEST « TÉLÉCHARGER MES DONNÉES » VALIDÉ !');
}

const exitSoon = code => setTimeout(() => process.exit(code), 300);

run().then(() => exitSoon(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  exitSoon(1);
});
