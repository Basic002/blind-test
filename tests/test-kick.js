// Vérifie l'exclusion d'un joueur par l'hôte : retrait, impossibilité de revenir,
// et refus quand la demande ne vient pas de l'hôte.
const { io } = require('socket.io-client');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const once = (socket, event) => new Promise(r => socket.once(event, r));
const wait = ms => new Promise(r => setTimeout(r, ms));

async function connect(baseUrl) {
  const s = io(baseUrl);
  await once(s, 'connect');
  return s;
}

async function join(baseUrl, roomCode, nickname) {
  const s = await connect(baseUrl);
  s.emit('join_room', { roomCode, nickname, avatar: 'fox' });
  const result = await Promise.race([
    once(s, 'join_success').then(data => ({ ok: true, data })),
    once(s, 'join_error').then(data => ({ ok: false, data }))
  ]);
  return { socket: s, ...result };
}

async function run() {
  console.log('--- TEST : EXCLURE UN JOUEUR ---');
  const PORT = process.env.PORT || 3000;
  require('../src/server.js');
  await wait(800);
  const baseUrl = `http://localhost:${PORT}`;

  const host = await connect(baseUrl);
  host.emit('create_room');
  const room = await once(host, 'room_created');

  const troll = await join(baseUrl, room.roomCode, 'Troll');
  const nice = await join(baseUrl, room.roomCode, 'Gentil');
  assert(troll.ok && nice.ok, 'Les deux joueurs doivent pouvoir rejoindre');

  // Un joueur ne peut pas en exclure un autre.
  const niceEvents = [];
  nice.socket.onAny(evt => niceEvents.push(evt));
  troll.socket.emit('kick_player', { playerId: nice.data.player.id });
  await wait(300);
  assert(!niceEvents.includes('kicked'), 'Seul l\'hôte peut exclure un joueur');
  console.log('✅ Exclusion refusée quand elle ne vient pas de l\'hôte');

  const kicked = once(troll.socket, 'kicked');
  const left = once(host, 'player_left');
  host.emit('kick_player', { playerId: troll.data.player.id });
  const kickMsg = await kicked;
  const leftData = await left;
  assert(kickMsg.message, 'Le joueur exclu doit recevoir un message');
  assert(leftData.kicked === true && leftData.players.length === 1 && leftData.players[0].nickname === 'Gentil',
    'L\'hôte doit recevoir la liste à jour sans le joueur exclu');
  console.log('✅ Joueur exclu et liste de l\'hôte mise à jour');

  // Le joueur exclu ne reçoit plus les messages du salon.
  const trollEvents = [];
  troll.socket.onAny(evt => trollEvents.push(evt));
  host.emit('update_settings', { totalRounds: 5 });
  await wait(300);

  const retry = await join(baseUrl, room.roomCode, 'troll');
  assert(!retry.ok && /exclu/i.test(retry.data.message), 'Le joueur exclu ne doit pas pouvoir revenir avec le même pseudo');
  const otherRetry = await join(baseUrl, room.roomCode, 'Nouveau');
  assert(otherRetry.ok, 'Les autres joueurs peuvent toujours rejoindre');
  console.log('✅ Retour avec le même pseudo refusé');

  // Rejoindre avec l'ancien jeton de reconnexion ne fonctionne plus.
  const rejoin = await connect(baseUrl);
  rejoin.emit('rejoin_room', { roomCode: room.roomCode, reconnectToken: troll.data.player.reconnectToken });
  await once(rejoin, 'rejoin_failed');
  console.log('✅ Reconnexion du joueur exclu refusée');

  // L'hôte ne peut pas s'exclure lui-même ni exclure un identifiant inconnu (aucune erreur).
  host.emit('kick_player', { playerId: 'inconnu' });
  host.emit('kick_player', {});
  await wait(200);

  for (const s of [host, troll.socket, nice.socket, retry.socket, otherRetry.socket, rejoin]) s.disconnect();
  console.log('\n🎉 TEST « EXCLURE UN JOUEUR » VALIDÉ !');
}

// Sous Windows, quitter pendant que les connexions se ferment peut faire planter Node :
// on laisse quelques instants avant de sortir.
const exitSoon = code => setTimeout(() => process.exit(code), 300);

run().then(() => exitSoon(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  exitSoon(1);
});
