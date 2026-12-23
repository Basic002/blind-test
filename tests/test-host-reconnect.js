// Vérifie qu'une coupure de l'écran hôte ne perd plus la partie : pause pendant l'absence,
// reprise au même endroit, code conservé, et salon réservé à l'écran qui l'a ouvert.
const { io } = require('socket.io-client');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const once = (socket, event) => new Promise(r => socket.once(event, r));
const wait = ms => new Promise(r => setTimeout(r, ms));
const within = (promise, ms, what) => Promise.race([promise, wait(ms).then(() => { throw new Error(`Attendu : ${what}`); })]);

async function run() {
  console.log('--- TEST : COUPURE DE L\'ÉCRAN HÔTE ---');
  const PORT = process.env.PORT || 3000;
  require('../src/server.js');
  await wait(800);
  const sockets = [];
  const connect = async () => {
    const s = io(`http://localhost:${PORT}`, { reconnection: false, forceNew: true });
    s.received = [];
    s.onAny((event, data) => s.received.push([event, data]));
    await once(s, 'connect');
    sockets.push(s);
    return s;
  };
  // Coupure réseau : le transport tombe sans message d'adieu (contrairement à disconnect()).
  const cutNetwork = s => s.io.engine.close();
  const rejoinHost = async (roomCode, hostToken) => {
    const s = await connect();
    s.emit('rejoin_host', { roomCode, hostToken });
    const ok = await within(Promise.race([
      once(s, 'host_rejoined').then(() => true),
      once(s, 'rejoin_host_failed').then(() => false)
    ]), 3000, 'une réponse à la reprise');
    return { s, ok };
  };
  const last = (s, event) => (s.received.filter(([e]) => e === event).pop() || [])[1];

  let host = await connect();
  host.emit('create_room');
  const room = await once(host, 'room_created');
  assert(/^[a-f0-9]{32}$/.test(room.hostToken), 'L\'écran hôte reçoit son secret de reprise');
  const player = await connect();
  player.emit('join_room', { roomCode: room.roomCode, nickname: 'Fidele', avatar: 'fox' });
  await once(player, 'join_success');
  assert(!JSON.stringify(player.received).includes(room.hostToken), 'Les joueurs ne reçoivent jamais ce secret');

  // 1. Coupure dans le salon d'attente : même code au retour.
  cutNetwork(host);
  await wait(200);
  const stranger = await rejoinHost(room.roomCode, 'a'.repeat(32));
  assert(!stranger.ok, 'Sans le secret, personne ne peut prendre le salon');
  let back = await rejoinHost(room.roomCode, room.hostToken);
  assert(back.ok, 'L\'écran hôte reprend son salon');
  host = back.s;
  const info = last(host, 'host_rejoined');
  assert(info.roomCode === room.roomCode && info.players.length === 1 && info.qrDataUrl === room.qrDataUrl, 'Même code, mêmes joueurs, même QR code');
  assert(!last(player, 'room_closed'), 'Le salon n\'a pas été fermé');
  console.log('✅ Salon d\'attente repris avec le même code, refusé à un inconnu');

  // 2. Coupure pendant le compte à rebours : la manche attend l'écran.
  host.emit('update_settings', { themeId: 'disney', totalRounds: 2, roundDuration: 10, revealDuration: 3 });
  await once(host, 'settings_updated');
  host.emit('start_game');
  await once(player, 'game_countdown');
  cutNetwork(host);
  await wait(4300);
  assert(!last(player, 'round_start_player'), 'La manche ne démarre pas sans écran pour la musique');
  back = await rejoinHost(room.roomCode, room.hostToken);
  host = back.s;
  const round = await within(once(player, 'round_start_player'), 6000, 'le début de la manche');
  await wait(100);
  assert(last(host, 'round_start_host'), 'L\'écran revenu reçoit la manche');
  console.log('✅ Coupure au lancement : la première manche attend l\'écran');

  // 3. Coupure en pleine manche : pause, puis reprise au même endroit.
  await wait(1500);
  const paused = once(player, 'game_paused');
  cutNetwork(host);
  assert((await within(paused, 2000, 'la pause')).reason === 'host_lost', 'Les joueurs savent pourquoi la partie s\'arrête');
  player.emit('submit_answer', { optionId: round.options[0].id });
  await wait(2500);
  assert(!last(player, 'answer_received') && !last(player, 'round_ended_player'), 'Rien ne bouge pendant l\'absence');
  const resumed = once(player, 'game_resumed');
  back = await rejoinHost(room.roomCode, room.hostToken);
  host = back.s;
  const resume = await within(resumed, 2000, 'la reprise');
  assert(resume.remainingMs > 7000 && resume.remainingMs < 8800, `Le chrono reprend où il en était (${resume.remainingMs} ms)`);
  await wait(100);
  const view = last(host, 'round_start_host');
  assert(view.restored && view.elapsedMs > 1200 && view.elapsedMs < 2500, `La musique reprend au bon endroit (${view.elapsedMs} ms)`);
  assert(last(host, 'game_resumed'), 'Le chrono de l\'écran est relancé');
  player.emit('submit_answer', { optionId: round.options[0].id });
  await within(once(player, 'answer_received'), 2000, 'une réponse acceptée après la reprise');
  console.log('✅ Coupure en pleine manche : pause, puis reprise au même endroit');

  // 4. Une pause voulue par l'hôte reste une pause après une coupure.
  host.emit('pause_game');
  await once(player, 'game_paused');
  cutNetwork(host);
  await wait(200);
  back = await rejoinHost(room.roomCode, room.hostToken);
  host = back.s;
  await wait(200);
  assert(last(host, 'game_paused') && !last(host, 'game_resumed'), 'La pause voulue est conservée');
  host.emit('resume_game');
  await within(once(player, 'game_resumed'), 2000, 'la reprise manuelle');
  console.log('✅ Pause voulue conservée après une coupure');

  // 5. L'écran revient avant que le serveur ait vu la coupure : l'ancienne connexion est remplacée.
  const replaced = once(host, 'host_replaced');
  back = await rejoinHost(room.roomCode, room.hostToken);
  await within(replaced, 2000, 'le remplacement de l\'ancien écran');
  const oldHost = host;
  host = back.s;
  oldHost.emit('skip_round');
  await wait(300);
  assert(!last(player, 'round_ended_player'), 'L\'ancien écran ne commande plus');
  oldHost.disconnect();
  await wait(200);
  assert(!last(player, 'room_closed'), 'Le départ de l\'ancien écran ne ferme pas le salon');
  console.log('✅ Ancienne connexion remplacée proprement');

  // 6. Coupures pendant la révélation, puis sur l'écran de fin.
  host.emit('skip_round');
  await once(player, 'round_ended_player');
  cutNetwork(host);
  await wait(200);
  back = await rejoinHost(room.roomCode, room.hostToken);
  host = back.s;
  await wait(200);
  assert(last(host, 'round_ended_host').track.title, 'La révélation est réaffichée');
  await within(once(player, 'round_start_player'), 6000, 'la manche 2');
  host.emit('skip_round');
  await within(once(player, 'game_over_player'), 8000, 'la fin de partie');
  cutNetwork(host);
  await wait(200);
  back = await rejoinHost(room.roomCode, room.hostToken);
  host = back.s;
  await wait(200);
  assert(last(host, 'game_over_host').podium.length === 1, 'Le podium est réaffiché');
  console.log('✅ Révélation et podium réaffichés');

  // 7. Départ volontaire : fermeture immédiate, et plus de reprise possible.
  const closed = once(player, 'room_closed');
  host.disconnect();
  await within(closed, 1000, 'la fermeture immédiate');
  assert(!(await rejoinHost(room.roomCode, room.hostToken)).ok, 'Un salon fermé ne se reprend pas');
  console.log('✅ Départ volontaire : salon fermé tout de suite');

  // 8. Écran jamais revenu : le salon finit par fermer (délai simulé).
  const RoomManager = require('../src/services/roomManager');
  const sent = [];
  const manager = new RoomManager({ to: () => ({ emit: e => sent.push(e) }), sockets: { sockets: new Map() } });
  const realSetTimeout = global.setTimeout;
  let expire = null;
  const lost = manager.createRoom('ecran');
  global.setTimeout = fn => { expire = fn; return { unref() {} }; };
  manager.removeSocket('ecran', 'ping timeout');
  global.setTimeout = realSetTimeout;
  assert(manager.rooms.has(lost.code), 'Le salon attend d\'abord son écran');
  expire();
  assert(!manager.rooms.has(lost.code) && sent.includes('room_closed'), 'Passé le délai, le salon est fermé');
  clearInterval(manager.idleSweep);
  console.log('✅ Écran jamais revenu : salon fermé après deux minutes');

  for (const s of sockets) s.disconnect();
  await wait(300);
  console.log('\n🎉 TEST « COUPURE DE L\'ÉCRAN HÔTE » VALIDÉ !');
}

const exitSoon = code => setTimeout(() => process.exit(code), 300);

run().then(() => exitSoon(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  exitSoon(1);
});
