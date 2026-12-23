// Vérifie la gestion des photos des joueurs : mémoire plafonnée, photo effacée quand elle ne
// sert plus (remplacée, joueur parti, salon fermé), nombre de photos limité par adresse.
const { io } = require('socket.io-client');
const { publicAvatar, getPhoto, storageInfo } = require('../src/utils/avatarStore');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const once = (socket, event) => new Promise(r => socket.once(event, r));
const wait = ms => new Promise(r => setTimeout(r, ms));

let counter = 0;
// Photo factice d'environ 100 Ko, différente à chaque appel.
function selfie(size = 75000) {
  const body = Buffer.alloc(size, 7);
  body.writeUInt32BE(++counter, 0);
  return 'data:image/jpeg;base64,' + body.toString('base64');
}

async function run() {
  console.log('--- TEST : PHOTOS DES JOUEURS ---');

  // 1. Mémoire plafonnée, et la photo encore utilisée est gardée.
  const kept = selfie();
  const keptHash = publicAvatar(kept).split('/').pop();
  for (let i = 0; i < 1000; i++) {
    publicAvatar(selfie());
    if (i % 100 === 0) publicAvatar(kept);
  }
  const info = storageInfo();
  assert(info.bytes <= info.maxBytes && info.count < 1000, `Mémoire des photos plafonnée (${Math.round(info.bytes / 1e6)} Mo)`);
  assert(getPhoto(keptHash), 'La photo encore utilisée n\'est pas évincée');
  console.log(`✅ 1 000 photos envoyées, ${Math.round(info.bytes / 1e6)} Mo gardés au plus`);

  const PORT = process.env.PORT || 3000;
  require('../src/server.js');
  await wait(800);
  const baseUrl = `http://localhost:${PORT}`;
  const connect = async () => { const s = io(baseUrl, { reconnection: false }); await once(s, 'connect'); return s; };
  const status = async link => (await fetch(baseUrl + link)).status;

  const host = await connect();
  host.emit('create_room');
  const room = await once(host, 'room_created');
  const player = await connect();
  const firstSeen = once(host, 'player_joined');
  player.emit('join_room', { roomCode: room.roomCode, nickname: 'Photo', avatar: selfie() });
  const first = (await firstSeen).player.avatar;
  assert(await status(first) === 200, 'La photo est visible pendant la partie');

  // 2. Photo remplacée : l'ancienne disparaît.
  const secondSeen = once(host, 'player_joined');
  player.emit('change_avatar', { avatar: selfie() });
  const second = (await secondSeen).players[0].avatar;
  assert(second !== first && await status(second) === 200, 'La nouvelle photo est visible');
  assert(await status(first) === 404, 'L\'ancienne photo est effacée');
  console.log('✅ Photo remplacée : l\'ancienne est effacée');

  // 3. Salon fermé : plus aucune photo de ses joueurs.
  const closed = once(player, 'room_closed');
  host.disconnect();
  await closed;
  assert(await status(second) === 404, 'La photo disparaît avec le salon');
  console.log('✅ Salon fermé : photo effacée');

  // 4. Photos en rafale : limitées par adresse.
  const { photoLimiter } = require('../src/middleware/rateLimiter');
  const accountManager = require('../src/services/accountManager');
  const account = await accountManager.register(`Photo${Math.floor(Math.random() * 10000)}`, 'uneBonnePhrase1');
  let refused = 0;
  for (let i = 0; i < photoLimiter.maxAttempts + 3; i++) {
    const res = await fetch(`${baseUrl}/api/auth/avatar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${account.token}` },
      body: JSON.stringify({ avatar: selfie(5000) })
    });
    if (res.status === 429) refused++;
  }
  assert(refused === 3, `Au-delà de la limite, les photos sont refusées (${refused})`);
  console.log('✅ Envoi de photos limité par adresse');

  player.disconnect();
  await wait(300);
  console.log('\n🎉 TEST « PHOTOS DES JOUEURS » VALIDÉ !');
}

const exitSoon = code => setTimeout(() => process.exit(code), 300);

run().then(() => exitSoon(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  exitSoon(1);
});
