// Vérifie les corrections du quatrième audit : photos de comptes plafonnées, suppression non
// écrite signalée, purge groupée, reprise de l'hôte impossible à bloquer, pseudo changé non
// révélé, connexions venant d'un autre site refusées.
const fs = require('fs');
const path = require('path');
const { io } = require('socket.io-client');
const accountManager = require('../src/services/accountManager');
const { isDeezerFile } = require('../src/services/imageRelay');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const once = (socket, event) => new Promise(r => socket.once(event, r));
const wait = ms => new Promise(r => setTimeout(r, ms));

async function run() {
  console.log('--- TEST : CORRECTIONS DU QUATRIÈME AUDIT ---');
  const PORT = process.env.PORT || 3000;
  require('../src/server.js');
  await wait(800);
  const baseUrl = `http://localhost:${PORT}`;
  const sockets = [];
  const connect = async (options = {}) => {
    const s = io(baseUrl, { reconnection: false, forceNew: true, ...options });
    sockets.push(s);
    const ok = await Promise.race([once(s, 'connect').then(() => true), once(s, 'connect_error').then(() => false)]);
    return ok ? s : null;
  };
  const suffix = Math.floor(Math.random() * 10000);
  const photo = 'data:image/jpeg;base64,' + '/9j/'.repeat(37000);

  // 1. Photos de comptes.
  const phone = await connect();
  phone.emit('auth_register', { username: `Photo${suffix}`, password: 'motDePassePhoto', avatar: photo });
  const registered = await once(phone, 'auth_success');
  assert(registered.user.avatar === 'fox', 'Pas de photo dès l\'inscription');
  assert(accountManager.updateAvatar(registered.user.id, photo).avatar === photo, 'La photo s\'ajoute une fois connecté');
  const template = accountManager.accounts.get(registered.user.id);
  const fake = [];
  for (let i = 0; i < 230; i++) {
    const user = { ...template, id: `faux${i}`, username: `faux${i}`, sessions: [], friends: [] };
    fake.push(user);
    accountManager.accounts.set(user.id, user);
  }
  const late = await accountManager.register(`Tard${suffix}`, 'motDePasseTard', 'fox');
  let message = '';
  try { accountManager.updateAvatar(late.user.id, photo); } catch (err) { message = err.message; }
  assert(/place/.test(message) && accountManager.getUserById(late.user.id).avatar === 'fox', 'Au-delà du plafond, la photo est refusée');
  assert(accountManager.updateAvatar(late.user.id, 'tiger').avatar === 'tiger', 'Une icône reste possible');
  assert(accountManager.updateAvatar(registered.user.id, photo), 'Remplacer sa photo par une photo de même taille reste possible');
  console.log('✅ Photos de comptes plafonnées');

  // 2. Purge groupée : une seule écriture, quel que soit le nombre de comptes.
  const longAgo = Date.now() - 800 * 24 * 60 * 60 * 1000;
  for (const user of fake) user.lastLoginAt = longAgo;
  const writes = accountManager.flushCount;
  accountManager.runHousekeeping();
  assert(!accountManager.accounts.has('faux0') && accountManager.accounts.has(late.user.id), 'Seuls les comptes inactifs sont retirés');
  assert(accountManager.flushCount === writes + 1, 'Une seule écriture pour toute la purge');
  console.log('✅ Purge des comptes inactifs en une seule écriture');

  // 3. Suppression que le disque refuse : le joueur en est averti, puis l'écriture est rattrapée.
  const file = path.join(process.env.MELOVIX_DATA_DIR, 'accounts.json');
  const remove = (token, password) => fetch(`${baseUrl}/api/auth/delete-account`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ password })
  }).then(r => r.json());
  const serialize = accountManager.serializeAccounts;
  const consoleError = console.error;
  accountManager.serializeAccounts = () => { throw new Error('disque plein (test)'); };
  console.error = () => {};
  const failed = await remove(late.token, 'motDePasseTard');
  accountManager.serializeAccounts = serialize;
  console.error = consoleError;
  assert(failed.ok && failed.saved === false, 'L\'échec d\'écriture est signalé');
  assert(accountManager.flushStorageSync() && !fs.readFileSync(file, 'utf8').includes(`Tard${suffix}`), 'L\'effacement est rattrapé ensuite');
  assert((await remove(registered.token, 'motDePassePhoto')).saved === true, 'Une suppression normale est confirmée');
  console.log('✅ Suppression non écrite signalée au joueur');

  // 4. Changer de pseudo ne le révèle pas à ceux que l'on ne suit pas.
  const target = await accountManager.register(`Cible${suffix}`, 'motDePasseCible', 'fox');
  const stalker = await accountManager.register(`Suiveur${suffix}`, 'motDePasseSuiveur', 'fox');
  const friend = await accountManager.register(`Copain${suffix}`, 'motDePasseCopain', 'fox');
  accountManager.addFriend(stalker.user.id, target.user.username);
  accountManager.addFriend(friend.user.id, target.user.username);
  accountManager.addFriend(target.user.id, friend.user.username);
  await accountManager.changeUsername(target.user.id, 'motDePasseCible', `Autre${suffix}`);
  const names = id => accountManager.getFriends(id).friends.map(f => f.username);
  assert(names(stalker.user.id).length === 1, 'Le suiveur perd le contact et ne voit pas le nouveau pseudo');
  assert(names(friend.user.id).includes(`Autre${suffix}`), 'L\'ami mutuel le garde');
  console.log('✅ Nouveau pseudo caché aux suiveurs non mutuels');

  // 5. Reprise de l'écran hôte malgré un voisin qui épuise la limite de reconnexions.
  const host = await connect();
  host.emit('create_room');
  const room = await once(host, 'room_created');
  for (let i = 0; i < 90; i++) phone.emit('rejoin_room', { roomCode: 'ZZZZZ', reconnectToken: 'x' });
  await wait(1500);
  host.io.engine.close();
  await wait(200);
  const back = await connect();
  back.emit('rejoin_host', { roomCode: room.roomCode, hostToken: 'f'.repeat(32) });
  await once(back, 'rejoin_host_failed');
  back.emit('rejoin_host', { roomCode: room.roomCode, hostToken: room.hostToken });
  const resumed = await Promise.race([once(back, 'host_rejoined').then(() => true), once(back, 'rejoin_host_failed').then(() => false)]);
  assert(resumed, 'Le bon secret rouvre toujours le salon');
  console.log('✅ Reprise de l\'hôte impossible à bloquer par un tiers');

  // 6. Page d'un autre site.
  const warn = console.warn;
  console.warn = () => {};
  for (const transports of [['polling'], ['websocket']]) {
    assert(!(await connect({ transports, extraHeaders: { Origin: 'https://site-malveillant.example' } })), `Autre site refusé (${transports})`);
    assert(!(await connect({ transports, extraHeaders: { Origin: 'null' } })), `Origine masquée refusée (${transports})`);
    assert(await connect({ transports, extraHeaders: { Origin: baseUrl } }), `Le jeu lui-même est accepté (${transports})`);
  }
  console.warn = warn;
  console.log('✅ Connexions venant d\'un autre site refusées');

  // 7. Relais limités aux serveurs de fichiers de Deezer.
  assert(isDeezerFile('https://cdnt-preview.dzcdn.net/a.mp3'), 'Extrait Deezer accepté');
  for (const url of ['http://127.0.0.1/a.mp3', 'https://exemple.test/a.mp3', 'https://a.dzcdn.net.exemple.test/', 'https://a.dzcdn.net:22/', null]) {
    assert(!isDeezerFile(url), `Adresse refusée : ${url}`);
  }
  console.log('✅ Relais limités à Deezer');

  for (const s of sockets) s.disconnect();
  await wait(200);
  console.log('\n🎉 TEST « CORRECTIONS DU QUATRIÈME AUDIT » VALIDÉ !');
}

const exitSoon = code => setTimeout(() => process.exit(code), 300);

run().then(() => exitSoon(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  exitSoon(1);
});
