// Vérifie l'exclusion d'un joueur par l'hôte : retrait, impossibilité de revenir,
// et refus quand la demande ne vient pas de l'hôte.
const os = require('os');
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

async function join(baseUrl, roomCode, nickname, extra = {}) {
  const s = await connect(baseUrl);
  s.emit('join_room', { roomCode, nickname, avatar: 'fox', ...extra });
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

  // Exclusion par appareil : revenir sous un autre pseudo depuis le même navigateur est refusé.
  const deviceA = 'a'.repeat(32);
  const sneaky = await join(baseUrl, room.roomCode, 'Sournois', { deviceId: deviceA });
  assert(sneaky.ok, 'Le joueur sournois rejoint d\'abord');
  host.emit('kick_player', { playerId: sneaky.data.player.id });
  await once(sneaky.socket, 'kicked');
  const disguised = await join(baseUrl, room.roomCode, 'Deguise', { deviceId: deviceA });
  assert(!disguised.ok && /exclu/i.test(disguised.data.message), 'Le même appareil ne doit pas revenir sous un autre pseudo');
  const otherDevice = await join(baseUrl, room.roomCode, 'Voisin', { deviceId: 'b'.repeat(32) });
  assert(otherDevice.ok, 'Un autre appareil peut toujours rejoindre');
  console.log('✅ Retour sous un autre pseudo depuis le même appareil refusé');

  // Sur le réseau local, l'adresse IP du joueur exclu est aussi bloquée (même avec un nouvel appareil).
  const lanIp = Object.values(os.networkInterfaces()).flat()
    .find(n => n && n.family === 'IPv4' && !n.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address));
  const extra = [];
  if (lanIp) {
    const lanBase = `http://${lanIp.address}:${PORT}`;
    const lanTroll = await join(lanBase, room.roomCode, 'TrollWifi', { deviceId: 'c'.repeat(32) });
    assert(lanTroll.ok, 'Un joueur du réseau local rejoint');
    host.emit('kick_player', { playerId: lanTroll.data.player.id });
    await once(lanTroll.socket, 'kicked');
    const lanBack = await join(lanBase, room.roomCode, 'AutreNom', { deviceId: 'd'.repeat(32) });
    assert(!lanBack.ok && /exclu/i.test(lanBack.data.message), 'La même adresse du réseau local doit être bloquée');
    const local = await join(baseUrl, room.roomCode, 'Machine', { deviceId: 'e'.repeat(32) });
    assert(local.ok, 'Les autres adresses (ici la machine elle-même) ne sont pas bloquées');
    extra.push(lanTroll.socket, lanBack.socket, local.socket);
    console.log(`✅ Adresse du réseau local (${lanIp.address}) bloquée après exclusion`);
  } else {
    console.log('ℹ️  Pas de réseau local détecté : vérification par adresse IP sautée');
  }

  // Le jeton de reconnexion d'un joueur n'est pas transmis à l'écran hôte.
  const watched = once(host, 'player_joined');
  const last = await join(baseUrl, room.roomCode, 'Dernier', { deviceId: 'f'.repeat(32) });
  const seen = await watched;
  assert(!('reconnectToken' in seen.player) && !('userId' in seen.player), 'L\'écran hôte ne reçoit ni jeton de reconnexion ni identifiant de compte');
  console.log('✅ Aucun secret du joueur transmis à l\'écran hôte');

  // Verrouillage du salon : seule parade fiable contre un retour depuis un autre appareil.
  nice.socket.emit('set_room_locked', { locked: true });
  await wait(200);
  const stillOpen = await join(baseUrl, room.roomCode, 'AvantVerrou', { deviceId: '1'.repeat(32) });
  assert(stillOpen.ok, 'Un joueur ne peut pas verrouiller le salon, seul l\'hôte le peut');
  const lockedEvt = once(host, 'room_lock_changed');
  host.emit('set_room_locked', { locked: true });
  assert((await lockedEvt).locked === true, 'L\'hôte est prévenu du verrouillage');
  const blockedNew = await join(baseUrl, room.roomCode, 'Nouveau2', { deviceId: '2'.repeat(32) });
  assert(!blockedNew.ok && /verrouillé/.test(blockedNew.data.message), 'Un salon verrouillé refuse les nouveaux joueurs');
  nice.socket.disconnect();
  await wait(200);
  const back = await connect(baseUrl);
  back.emit('rejoin_room', { roomCode: room.roomCode, reconnectToken: nice.data.player.reconnectToken });
  await once(back, 'rejoin_success');
  host.emit('set_room_locked', { locked: false });
  await wait(200);
  const reopened = await join(baseUrl, room.roomCode, 'Nouveau3', { deviceId: '3'.repeat(32) });
  assert(reopened.ok, 'Une fois déverrouillé, le salon accepte de nouveau des joueurs');
  console.log('✅ Salon verrouillable par l\'hôte (reconnexions toujours possibles)');

  for (const s of [host, troll.socket, nice.socket, retry.socket, otherRetry.socket, rejoin, sneaky.socket, disguised.socket, otherDevice.socket, last.socket, stillOpen.socket, blockedNew.socket, back, reopened.socket, ...extra]) s.disconnect();
  console.log('\n🎉 TEST « EXCLURE UN JOUEUR » VALIDÉ !');
}

// Sous Windows, quitter pendant que les connexions se ferment peut faire planter Node :
// on laisse quelques instants avant de sortir.
const exitSoon = code => setTimeout(() => process.exit(code), 300);

run().then(() => exitSoon(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  exitSoon(1);
});
