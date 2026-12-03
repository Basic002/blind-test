// Vérifie le thème « Mix Surprise » : plusieurs thèmes chargés et alternance d'une manche à l'autre.
const { io } = require('socket.io-client');
const { getTracksForTheme } = require('../src/services/deezerService');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function run() {
  console.log('--- TEST DU THÈME MIX SURPRISE ---');

  const tracks = await getTracksForTheme('mix');
  const sources = new Set(tracks.map(t => t.sourceTheme));
  assert(sources.size >= 2, 'Le Mix doit regrouper au moins 2 thèmes');
  assert(tracks.every(t => t.sourceTheme), 'Chaque morceau du Mix doit garder son thème d\'origine');
  console.log(`✅ ${tracks.length} morceaux issus de ${sources.size} thèmes : ${[...sources].join(', ')}`);

  const PORT = process.env.PORT || 3000;
  require('../src/server.js');
  await new Promise(r => setTimeout(r, 800));
  const baseUrl = `http://localhost:${PORT}`;

  const host = io(baseUrl);
  await new Promise(r => host.on('connect', r));
  const room = await new Promise(r => { host.on('room_created', r); host.emit('create_room'); });

  const player = io(baseUrl);
  await new Promise(r => player.on('connect', r));
  player.emit('join_room', { roomCode: room.roomCode, nickname: 'Mixeur', avatar: 'fox' });
  await new Promise(r => player.on('join_success', r));

  const ROUNDS = 4;
  host.emit('update_settings', { themeId: 'mix', totalRounds: ROUNDS, roundDuration: 5, revealDuration: 1 });
  await new Promise(r => host.once('settings_updated', r));

  const labels = [];
  const optionCounts = [];
  host.on('round_start_host', data => {
    labels.push(data.themeLabel);
    // On passe directement à la révélation pour accélérer le test.
    setTimeout(() => host.emit('skip_round'), 100);
  });
  player.on('round_start_player', data => optionCounts.push(data.options.length));

  const gameOver = new Promise(r => host.on('game_over_host', r));
  host.emit('start_game');
  await gameOver;

  assert(labels.length === ROUNDS, `${ROUNDS} manches attendues, reçu ${labels.length}`);
  assert(labels.every(Boolean), 'Chaque manche doit indiquer son thème');
  for (let i = 1; i < labels.length; i++) {
    assert(labels[i] !== labels[i - 1], `Deux manches consécutives du même thème : ${labels[i]}`);
  }
  assert(optionCounts.every(n => n === 4), 'Chaque manche du Mix doit proposer 4 réponses');
  console.log(`✅ Thèmes joués : ${labels.join(' → ')}`);

  host.disconnect();
  player.disconnect();
  console.log('\n🎉 TEST DU MIX SURPRISE VALIDÉ !');
}

run().then(() => process.exit(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  process.exit(1);
});
