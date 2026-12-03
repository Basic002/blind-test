// Vérifie qu'un joueur peut rejoindre une partie déjà lancée et jouer à partir de la manche suivante.
const { io } = require('socket.io-client');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const once = (socket, event) => new Promise(r => socket.once(event, r));

async function connect(baseUrl) {
  const s = io(baseUrl);
  await once(s, 'connect');
  return s;
}

async function run() {
  console.log('--- TEST : REJOINDRE EN COURS DE PARTIE ---');
  const PORT = process.env.PORT || 3000;
  require('../src/server.js');
  await new Promise(r => setTimeout(r, 800));
  const baseUrl = `http://localhost:${PORT}`;

  // Partie classique
  const host = await connect(baseUrl);
  host.emit('create_room');
  const room = await once(host, 'room_created');

  const p1 = await connect(baseUrl);
  p1.emit('join_room', { roomCode: room.roomCode, nickname: 'Pionnier', avatar: 'fox' });
  await once(p1, 'join_success');

  host.emit('update_settings', { themeId: 'disney', totalRounds: 2, roundDuration: 5, revealDuration: 1 });
  await once(host, 'settings_updated');
  host.emit('start_game');
  await once(host, 'round_start_host');

  const late = await connect(baseUrl);
  const lateEvents = [];
  late.onAny(event => lateEvents.push(event));
  late.emit('join_room', { roomCode: room.roomCode, nickname: 'Retardataire', avatar: 'owl' });
  const lateJoin = await once(late, 'join_success');
  assert(lateJoin.joinedMidGame === true, 'Le joueur arrivé en cours de partie doit être signalé');
  assert(lateJoin.status === 'playing', 'Le statut de la partie doit être transmis');
  console.log('✅ Arrivée acceptée pendant la manche 1');

  // Une réponse envoyée pendant la manche en cours est ignorée.
  late.emit('submit_answer', { optionId: 'nimporte', clientTimestamp: Date.now() });

  const round2 = once(late, 'round_start_player');
  host.emit('skip_round');
  const round2Data = await round2;
  assert(round2Data.roundIndex === 2, 'Le retardataire doit jouer la manche 2');
  assert(!lateEvents.includes('round_ended_player'), 'Pas de résultat de manche 1 pour le retardataire');
  assert(!lateEvents.includes('answer_received'), 'La réponse pendant la manche 1 aurait dû être ignorée');
  console.log('✅ Le retardataire joue à partir de la manche 2');

  late.emit('submit_answer', { optionId: round2Data.options[0].id, clientTimestamp: Date.now() });
  await once(late, 'answer_received');
  const gameOver = once(host, 'game_over_host');
  host.emit('skip_round');
  const result = await gameOver;
  const histories = result.scoreHistory.players;
  const lateHistory = histories.find(p => p.nickname === 'Retardataire');
  assert(lateHistory, 'Le retardataire doit apparaître dans l\'historique des scores');
  assert(histories.every(p => p.scores.length === lateHistory.scores.length), 'Historiques de scores de même longueur attendus');
  assert(lateHistory.scores[1] === 0, '0 point attendu pour la manche manquée');
  console.log('✅ Historique des scores complété avec 0 pour la manche manquée');

  // Mode survie : arrivée en spectateur
  host.emit('restart_to_lobby');
  await once(host, 'back_to_lobby');
  host.emit('update_settings', { gameMode: 'survival', totalRounds: 2, roundDuration: 5, revealDuration: 1 });
  await once(host, 'settings_updated');
  host.emit('start_game');
  await once(host, 'round_start_host');
  const lateSurvivor = await connect(baseUrl);
  lateSurvivor.emit('join_room', { roomCode: room.roomCode, nickname: 'Spectateur', avatar: 'cat' });
  const survJoin = await once(lateSurvivor, 'join_success');
  assert(survJoin.player.isEliminated === true, 'En survie, un retardataire arrive en spectateur');
  console.log('✅ Survie : le retardataire arrive en spectateur');

  for (const s of [host, p1, late, lateSurvivor]) s.disconnect();
  console.log('\n🎉 TEST « REJOINDRE EN COURS DE PARTIE » VALIDÉ !');
}

run().then(() => process.exit(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  process.exit(1);
});
