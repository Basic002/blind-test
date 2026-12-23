// Vérifie les engagements RGPD : rien de public sans accord, rectification, durée de
// conservation, aucun tiers contacté par l'appareil des joueurs, responsable affiché.
const fs = require('fs');
const path = require('path');
process.env.RESPONSABLE = 'Camille <b>Test</b>';
process.env.CONTACT = 'contact@exemple.test';
const accountManager = require('../src/services/accountManager');
const { imageLink } = require('../src/services/imageRelay');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const refused = promise => promise.then(() => null, err => err.message);

async function run() {
  console.log('--- TEST : RGPD ---');
  const PORT = process.env.PORT || 3000;
  require('../src/server.js');
  await new Promise(r => setTimeout(r, 800));
  const base = `http://localhost:${PORT}`;
  const call = async (method, url, token, body) => {
    const res = await fetch(base + url, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  const suffix = Math.floor(Math.random() * 10000);
  const name = `Discret${suffix}`;
  const play = id => accountManager.recordGameEnd(id, { score: 9000, rank: 1, totalPlayers: 3, roundsTotal: 5, correctCount: 5, themeId: 'disney' });
  const ranked = async who => (await call('GET', '/api/leaderboard?sort=xp')).data.players.some(p => p.username === who);

  // 1. Classement public : seulement sur accord, retirable aussitôt.
  const me = (await call('POST', '/api/auth/register', null, { username: name, password: 'motDePasseDiscret', avatar: 'fox' })).data;
  play(me.user.id);
  assert(me.user.showInLeaderboard === false && !(await ranked(name)), 'Absent du classement par défaut');
  assert((await call('POST', '/api/auth/leaderboard', null, { visible: true })).status === 401, 'Choix réservé au titulaire');
  await call('POST', '/api/auth/leaderboard', me.token, { visible: true });
  assert(await ranked(name), 'Présent après accord');
  await call('POST', '/api/auth/leaderboard', me.token, { visible: false });
  assert(!(await ranked(name)), 'Retiré aussitôt, même du classement en cache');
  delete accountManager.accounts.get(me.user.id).showInLeaderboard;
  assert(!accountManager.getLeaderboard('xp', 50).some(p => p.username === name), 'Un ancien compte sans réglage n\'est pas publié');
  console.log('✅ Classement public seulement sur accord');

  // 2. Suivre quelqu'un ne donne pas accès à ses statistiques.
  const curious = await accountManager.register(`Curieux${suffix}`, 'motDePasseCurieux', 'fox');
  const seen = (await call('POST', '/api/friends', curious.token, { username: name })).data;
  const entry = seen.friends.find(f => f.username === name);
  assert(entry.isPending && !('xp' in entry) && !('gamesWon' in entry) && seen.rival === null, 'Seul le pseudo est visible sans suivi mutuel');
  await call('POST', '/api/friends', me.token, { username: curious.user.username });
  const mutual = (await call('GET', '/api/friends', curious.token)).data.friends.find(f => f.username === name);
  assert(mutual.isMutual && mutual.xp > 0, 'Les amis mutuels voient leurs scores');
  console.log('✅ Statistiques réservées aux amis mutuels');

  // 3. Rectification du pseudo.
  const newName = `Nouveau${suffix}`;
  assert((await call('POST', '/api/auth/username', me.token, { username: newName, password: 'mauvais' })).status === 400, 'Mot de passe exigé');
  assert((await call('POST', '/api/auth/username', me.token, { username: curious.user.username.toUpperCase(), password: 'motDePasseDiscret' })).status === 400, 'Pseudo déjà pris refusé');
  assert((await call('POST', '/api/auth/username', me.token, { username: '<b>', password: 'motDePasseDiscret' })).status === 400, 'Pseudo invalide refusé');
  const renamed = await call('POST', '/api/auth/username', me.token, { username: newName, password: 'motDePasseDiscret' });
  assert(renamed.status === 200 && renamed.data.user.username === newName, 'Pseudo changé');
  assert((await accountManager.login(newName, 'motDePasseDiscret')).token, 'Connexion avec le nouveau pseudo');
  assert(await refused(accountManager.login(name, 'motDePasseDiscret')), 'L\'ancien pseudo ne marche plus');
  await accountManager.changeUsername(me.user.id, 'motDePasseDiscret', newName.toUpperCase());
  assert((await accountManager.login(newName, 'motDePasseDiscret')).token, 'Changer seulement les majuscules fonctionne');
  console.log('✅ Pseudo rectifiable par son titulaire');

  // 4. Conservation : deux ans sans connexion.
  const day = 24 * 60 * 60 * 1000;
  const old = await accountManager.register(`Ancien${suffix}`, 'motDePasseAncien', 'fox');
  const recent = await accountManager.register(`Recent${suffix}`, 'motDePasseRecent', 'fox');
  accountManager.addFriend(recent.user.id, old.user.username);
  accountManager.accounts.get(old.user.id).lastLoginAt = Date.now() - 731 * day;
  accountManager.accounts.get(recent.user.id).lastLoginAt = Date.now() - 729 * day;
  accountManager.runHousekeeping();
  assert(!accountManager.accounts.has(old.user.id) && accountManager.accounts.has(recent.user.id), 'Seul le compte inactif depuis plus de deux ans est effacé');
  assert(!accountManager.accounts.get(recent.user.id).friends.includes(old.user.id), 'Il disparaît des listes d\'amis');
  const saved = fs.readFileSync(path.join(process.env.MELOVIX_DATA_DIR, 'accounts.json'), 'utf8');
  assert(!saved.includes(old.user.username), 'Il disparaît aussi du fichier');
  console.log('✅ Comptes inactifs effacés après deux ans');

  // 5. Aucun tiers contacté par le navigateur des joueurs.
  const home = await fetch(`${base}/`);
  assert(!/https?:/.test(home.headers.get('content-security-policy')), 'La politique de sécurité n\'autorise aucun serveur extérieur');
  for (const url of ['https://exemple.test/a.jpg', 'http://cdn-images.dzcdn.net/a.jpg', 'https://dzcdn.net.exemple.test/a.jpg', 'https://a@exemple.test/.dzcdn.net/', null]) {
    assert(imageLink(url) === null, `Adresse refusée par le relais : ${url}`);
  }
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const realFetch = global.fetch;
  let upstreamCalls = 0;
  global.fetch = async (url, options) => {
    if (!String(url).includes('dzcdn.net')) return realFetch(url, options);
    upstreamCalls += 1;
    const type = String(url).includes('page') ? 'text/html' : 'image/jpeg';
    return new Response(jpeg, { headers: { 'content-type': type } });
  };
  const link = imageLink('https://cdn-images.dzcdn.net/images/cover/test/500x500.jpg');
  assert(!link.includes('dzcdn'), 'Le lien envoyé aux joueurs passe par Melovix');
  const covers = await Promise.all([1, 2, 3].map(() => realFetch(base + link)));
  assert(covers.every(r => r.status === 200 && r.headers.get('content-type') === 'image/jpeg'), 'La pochette est servie par Melovix');
  assert(Buffer.from(await covers[0].arrayBuffer()).equals(jpeg) && upstreamCalls === 1, 'Une seule demande à Deezer pour tout le salon');
  assert((await realFetch(base + imageLink('https://cdn-images.dzcdn.net/page'))).status === 502, 'Un contenu qui n\'est pas une image est refusé');
  assert((await realFetch(`${base}/api/image/${'0'.repeat(32)}`)).status === 404, 'Un lien inconnu est refusé');
  global.fetch = realFetch;
  console.log('✅ Pochettes relayées : Deezer ne voit pas les joueurs');

  // 6. Information des personnes.
  for (const url of ['/legal.html', '/confidentialite']) {
    const html = await (await fetch(base + url)).text();
    assert(html.includes('contact@exemple.test') && html.includes('Camille &#60;b&#62;Test'), `${url} : responsable et contact affichés, sans HTML injecté`);
    assert(/deux ans/.test(html) && /15 ans/.test(html) && /délai d'un mois/.test(html), 'Durée, mineurs et délai de réponse annoncés');
  }
  const index = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert(/<input type="checkbox" id="auth-show-leaderboard">/.test(index), 'La case du classement n\'est pas cochée d\'avance');
  console.log('✅ Responsable, durées et mineurs annoncés, aucune case pré-cochée');

  console.log('\n🎉 TEST « RGPD » VALIDÉ !');
}

const exitSoon = code => setTimeout(() => process.exit(code), 300);

run().then(() => exitSoon(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  exitSoon(1);
});
