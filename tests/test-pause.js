// Vérifie la pause et la reprise d'une partie : chrono figé, réponses refusées pendant la pause,
// temps de pause non compté dans la rapidité, et seul l'hôte peut mettre en pause.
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

async function run() {
  console.log('--- TEST : PAUSE ET REPRISE ---');
  const PORT = process.env.PORT || 3000;
  require('../src/server.js');
  await wait(800);
  const baseUrl = `http://localhost:${PORT}`;

  const host = await connect(baseUrl);
  host.emit('create_room');
  const room = await once(host, 'room_created');

  const player = await connect(baseUrl);
  player.emit('join_room', { roomCode: room.roomCode, nickname: 'Joueuse', avatar: 'fox' });
  await once(player, 'join_success');

  host.emit('update_settings', { themeId: 'disney', totalRounds: 2, roundDuration: 5, revealDuration: 1 });
  await once(host, 'settings_updated');
  host.emit('start_game');
  const round = await once(player, 'round_start_player');

  // Un joueur ne peut pas mettre la partie en pause.
  const events = [];
  player.onAny(evt => events.push(evt));
  player.emit('pause_game');
  await wait(300);
  assert(!events.includes('game_paused'), 'Seul l\'hôte peut mettre en pause');
  console.log('✅ Pause refusée pour un joueur');

  const pausedForPlayer = once(player, 'game_paused');
  host.emit('pause_game');
  const paused = await pausedForPlayer;
  assert(paused.phase === 'playing', 'La pause doit indiquer la phase en cours');
  console.log('✅ Pause transmise aux manettes');

  // Réponse pendant la pause : ignorée.
  player.emit('submit_answer', { optionId: round.options[0].id, clientTimestamp: Date.now() });
  // La pause dure plus longtemps que la manche (5 s) : la manche ne doit pas se terminer.
  await wait(6000);
  assert(!events.includes('answer_received'), 'Une réponse pendant la pause doit être ignorée');
  assert(!events.includes('round_ended_player'), 'La manche ne doit pas se terminer pendant la pause');
  console.log('✅ Chrono figé et réponses bloquées pendant la pause');

  // Une reconnexion pendant la pause signale l'état.
  const late = await connect(baseUrl);
  late.emit('join_room', { roomCode: room.roomCode, nickname: 'Tardif', avatar: 'owl' });
  const lateJoin = await once(late, 'join_success');
  assert(lateJoin.paused === true, 'Un joueur qui arrive pendant la pause doit en être informé');

  const resumed = once(player, 'game_resumed');
  host.emit('resume_game');
  const resumeData = await resumed;
  assert(resumeData.phase === 'playing' && resumeData.duration === 5, 'La reprise doit rendre la phase et la durée');
  assert(resumeData.remainingMs > 3000 && resumeData.remainingMs <= 5000, `Temps restant inattendu : ${resumeData.remainingMs} ms`);
  console.log(`✅ Reprise avec ${Math.round(resumeData.remainingMs / 100) / 10} s restantes`);

  // Le temps de pause n'est pas compté : une réponse juste après la reprise reste rapide.
  player.emit('submit_answer', { optionId: round.options[0].id, clientTimestamp: Date.now() });
  await once(player, 'answer_received');
  const ended = await once(host, 'round_ended_host');
  assert(ended.roundStats && ended.roundStats.answeredCount === 1 && ended.roundIndex === 1 && ended.totalRounds === 2,
    'La fin de manche doit fournir les statistiques utilisées par le présentateur');
  const me = ended.leaderboard.find(p => p.nickname === 'Joueuse');
  const correct = round.options[0].id;
  if (me.score > 0) {
    assert(me.score > 700, `Le temps de pause ne doit pas réduire les points de rapidité (score : ${me.score})`);
    console.log(`✅ Points de rapidité préservés (${me.score} pts)`);
  } else {
    console.log(`ℹ️  Première proposition incorrecte (${correct}) : vérification des points sautée`);
  }

  // Pause pendant la révélation, puis reprise : la manche suivante arrive.
  host.emit('pause_game');
  const revealPause = await once(host, 'game_paused');
  assert(revealPause.phase === 'round_result', 'La pause doit fonctionner pendant la révélation');
  const next = once(host, 'round_start_host');
  host.emit('resume_game');
  const nextRound = await next;
  assert(nextRound.roundIndex === 2, 'La manche 2 doit démarrer après la reprise');
  console.log('✅ Pause et reprise pendant la révélation');

  for (const s of [host, player, late]) s.disconnect();
  console.log('\n🎉 TEST « PAUSE ET REPRISE » VALIDÉ !');
}

// Sous Windows, quitter pendant que les connexions se ferment peut faire planter Node :
// on laisse quelques instants avant de sortir.
const exitSoon = code => setTimeout(() => process.exit(code), 300);

run().then(() => exitSoon(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  exitSoon(1);
});
