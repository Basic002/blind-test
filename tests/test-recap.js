// Vérifie le récapitulatif de fin de partie (liste des morceaux et résultats personnels).
const { io } = require('socket.io-client');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const once = (socket, event) => new Promise(r => socket.once(event, r));

async function run() {
  console.log('--- TEST DU RÉCAP DE FIN DE PARTIE ---');
  const PORT = process.env.PORT || 3000;
  require('../src/server.js');
  await new Promise(r => setTimeout(r, 800));
  const baseUrl = `http://localhost:${PORT}`;

  const host = io(baseUrl);
  await once(host, 'connect');
  host.emit('create_room');
  const room = await once(host, 'room_created');

  const p1 = io(baseUrl);
  await once(p1, 'connect');
  p1.emit('join_room', { roomCode: room.roomCode, nickname: 'Curieux', avatar: 'fox' });
  await once(p1, 'join_success');

  const p2 = io(baseUrl);
  await once(p2, 'connect');
  p2.emit('join_room', { roomCode: room.roomCode, nickname: 'Muet', avatar: 'cat' });
  await once(p2, 'join_success');

  host.emit('update_settings', { themeId: 'disney', totalRounds: 2, roundDuration: 5, revealDuration: 1 });
  await once(host, 'settings_updated');

  p1.on('round_start_player', data => {
    p1.emit('submit_answer', { optionId: data.options[0].id, clientTimestamp: Date.now() });
  });
  p1.on('answer_received', () => setTimeout(() => host.emit('skip_round'), 50));

  const hostOver = once(host, 'game_over_host');
  const p1Over = once(p1, 'game_over_player');
  host.emit('start_game');
  const [hostData, p1Data] = await Promise.all([hostOver, p1Over]);

  assert(Array.isArray(hostData.recap) && hostData.recap.length === 2, '2 manches attendues dans le récap');
  for (const r of hostData.recap) {
    assert(r.answer && r.title && r.artist, 'Chaque manche doit indiquer la réponse, le titre et l\'artiste');
    assert(r.answeredCount === 1, 'Une seule réponse par manche (le 2e joueur ne répond pas)');
    assert(r.deezerUrl && r.deezerUrl.startsWith('https://www.deezer.com/track/'), 'Lien Deezer attendu');
  }
  console.log(`✅ Récap hôte : ${hostData.recap.map(r => r.answer).join(' | ')}`);

  assert(Array.isArray(p1Data.myRounds) && p1Data.myRounds.length === 2, 'Résultats personnels attendus pour 2 manches');
  hostData.recap.forEach((r, i) => {
    assert(r.correctCount === (p1Data.myRounds[i].isCorrect ? 1 : 0), 'Le nombre de bonnes réponses doit correspondre aux résultats du joueur');
  });
  console.log('✅ Résultats personnels cohérents avec le récap');

  for (const s of [host, p1, p2]) s.disconnect();
  console.log('\n🎉 TEST DU RÉCAP VALIDÉ !');
}

run().then(() => process.exit(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  process.exit(1);
});
