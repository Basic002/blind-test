// Vérifie que les salons résistent aux clients malveillants : reconnexion dans un autre salon,
// parties lancées en boucle, inondation de messages, réglages piégés, salons abandonnés.
// Deezer est remplacé par une réponse locale pour compter les requêtes.
const { io } = require('socket.io-client');
const RoomManager = require('../src/services/roomManager');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const once = (socket, event) => new Promise(r => socket.once(event, r));
const wait = ms => new Promise(r => setTimeout(r, ms));

let deezerCalls = 0;
const realFetch = global.fetch;
global.fetch = async (url, options) => {
  if (!String(url).startsWith('https://api.deezer.com/')) return realFetch(url, options);
  deezerCalls++;
  await wait(30);
  const base = deezerCalls * 1000;
  const data = Array.from({ length: 10 }, (_, i) => ({
    id: base + i, title: `Titre ${base + i}`, title_short: `Titre ${base + i}`, preview: 'https://example.test/a.mp3', artist: { name: `Artiste ${base + i}` }
  }));
  return new Response(JSON.stringify({ title: 'Liste', tracks: { data }, preview: 'https://example.test/a.mp3' }), { status: 200 });
};

async function run() {
  console.log('--- TEST : ABUS DE SALONS ---');
  const PORT = process.env.PORT || 3000;
  require('../src/server.js');
  await wait(800);
  const baseUrl = `http://localhost:${PORT}`;
  const sockets = [];
  const connect = async () => {
    const s = io(baseUrl, { reconnection: false, forceNew: true });
    await once(s, 'connect');
    sockets.push(s);
    return s;
  };
  const hostless = async nickname => {
    const s = await connect();
    s.emit('create_room_hostless', { nickname, avatar: 'fox' });
    return { s, data: await once(s, 'join_success') };
  };
  const rejoin = (s, payload) => {
    s.emit('rejoin_room', payload);
    return Promise.race([
      once(s, 'rejoin_success').then(data => ({ ok: true, data })),
      once(s, 'rejoin_failed').then(data => ({ ok: false, data }))
    ]);
  };

  // 1. Un message d'erreur unique : impossible de savoir si un code de salon existe.
  const a = await hostless('Alice');
  const prober = await connect();
  const unknownRoom = await rejoin(prober, { roomCode: 'ZZZZZ', reconnectToken: 'x' });
  const wrongToken = await rejoin(prober, { roomCode: a.data.roomCode, reconnectToken: 'x' });
  assert(!unknownRoom.ok && !wrongToken.ok && unknownRoom.data.message === wrongToken.data.message, 'Même message que le salon existe ou non');
  console.log('✅ La reconnexion ne révèle pas les codes de salon');

  // 2. Reprendre sa place dans un salon fait quitter l'autre, qui se ferme s'il est vide.
  const b = await hostless('Bruno');
  const moved = await rejoin(b.s, { roomCode: a.data.roomCode, reconnectToken: a.data.player.reconnectToken });
  assert(moved.ok, 'La reconnexion avec un bon jeton réussit');
  const late = await connect();
  late.emit('join_room', { roomCode: b.data.roomCode, nickname: 'Tardif', avatar: 'fox' });
  const orphan = await Promise.race([once(late, 'join_success').then(() => 'ouvert'), once(late, 'join_error').then(e => e.message)]);
  assert(/introuvable/.test(orphan), `L'ancien salon devenu vide doit être fermé (${orphan})`);
  console.log('✅ Aucun salon fantôme après un changement de salon par reconnexion');

  // 3. Lancer / annuler en boucle : presque aucune requête vers Deezer.
  const c = await hostless('Chloe');
  c.s.emit('update_settings', { themeId: 'mix', totalRounds: 2, roundDuration: 5 });
  await once(c.s, 'settings_updated');
  const errors = [];
  c.s.on('game_start_error', e => errors.push(e.message));
  deezerCalls = 0;
  for (let i = 0; i < 40; i++) {
    c.s.emit('start_game');
    c.s.emit('restart_to_lobby');
  }
  await wait(1000);
  assert(deezerCalls <= 20, `Une rafale de lancements ne doit pas inonder Deezer (${deezerCalls} requêtes)`);
  assert(errors.length === 39, `Les lancements trop rapprochés sont refusés avec un message (${errors.length})`);
  console.log(`✅ 40 lancements en rafale = ${deezerCalls} requêtes vers Deezer`);

  // 4. Réglage piégé.
  c.s.emit('update_settings', { difficulty: 'constructor', totalRounds: 3 });
  const settings = await once(c.s, 'settings_updated');
  assert(settings.settings.difficulty === 'normal' && settings.settings.totalRounds === 3, 'Une difficulté inconnue est ignorée');
  console.log('✅ Réglage piégé ignoré');

  // 5. Inondation de messages : appareil déconnecté, serveur toujours réactif.
  const flooder = await hostless('Deluge');
  const cut = once(flooder.s, 'disconnect');
  for (let i = 0; i < 5000; i++) flooder.s.emit('update_settings', { totalRounds: 1 + (i % 20) });
  const startedAt = Date.now();
  assert((await fetch(`${baseUrl}/api/themes`)).status === 200, 'Le serveur répond pendant l\'inondation');
  const delay = Date.now() - startedAt;
  assert(await Promise.race([cut.then(() => true), wait(5000).then(() => false)]), 'L\'appareil qui inonde est déconnecté');
  assert(delay < 1000, `Le serveur reste réactif (${delay} ms)`);
  console.log(`✅ 5 000 messages d'un coup : appareil déconnecté, serveur réactif (${delay} ms)`);

  // 6. Vérifications directes : lancement annulé puis relancé, salons sans appareil connecté.
  const sent = [];
  const fakeIo = { to: () => ({ emit: evt => sent.push(evt) }), sockets: { sockets: new Map() } };
  const manager = new RoomManager(fakeIo);
  const room = manager.createRoom('ecran');
  manager.joinRoom(room.code, 'joueur', 'Joueur', 'fox');
  room.themeId = 'rock';
  const firstLaunch = manager.startGame(room.code);
  manager.resetRoomToLobby(room.code);
  const secondLaunch = manager.startGame(room.code);
  await Promise.all([firstLaunch, secondLaunch]);
  assert(sent.filter(e => e === 'game_countdown').length === 1, 'Un lancement annulé puis relancé ne démarre qu\'une partie');
  manager.resetRoomToLobby(room.code);
  for (let i = 0; i < 3; i++) manager.sweepIdleRooms();
  assert(manager.rooms.size === 0, 'Un salon sans aucun appareil connecté finit par être fermé');
  clearInterval(manager.idleSweep);
  console.log('✅ Pas de double partie, pas de salon abandonné');

  for (const s of sockets) s.disconnect();
  await wait(500);
  console.log('\n🎉 TEST « ABUS DE SALONS » VALIDÉ !');
}

const exitSoon = code => setTimeout(() => process.exit(code), 300);

run().then(() => exitSoon(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  exitSoon(1);
});
