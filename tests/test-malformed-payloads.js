// Vérifie que des messages Socket.IO mal formés (vides, null, nombres, tableaux...) n'arrêtent
// jamais le serveur, quel que soit l'événement visé.
const { io } = require('socket.io-client');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const once = (socket, event) => new Promise(r => socket.once(event, r));
const wait = ms => new Promise(r => setTimeout(r, ms));

const EVENTS = [
  'create_room', 'update_settings', 'auth_register', 'auth_login', 'auth_verify_token', 'get_profile',
  'change_avatar', 'update_account_avatar', 'join_room', 'create_room_hostless', 'rejoin_room',
  'select_team', 'balance_teams', 'start_game', 'submit_answer', 'restart_to_lobby', 'skip_round',
  'kick_player', 'pause_game', 'resume_game', 'send_emote', 'send_soundboard', 'host_quit_game'
];
const PAYLOADS = [undefined, null, 42, 'texte', [], [1, 2], true, { __proto__: { polluted: true } }, { roomCode: 12, nickname: {}, avatar: [] }];

async function connect(baseUrl) {
  const s = io(baseUrl, { reconnection: false });
  await once(s, 'connect');
  return s;
}

async function run() {
  console.log('--- TEST : MESSAGES MAL FORMÉS ---');
  const PORT = process.env.PORT || 3000;
  require('../src/server.js');
  await wait(800);
  const baseUrl = `http://localhost:${PORT}`;

  // Un salon existe pour que les gestionnaires aillent plus loin que « salon introuvable ».
  const host = await connect(baseUrl);
  host.emit('create_room');
  const room = await once(host, 'room_created');
  const player = await connect(baseUrl);
  player.emit('join_room', { roomCode: room.roomCode, nickname: 'Testeur', avatar: 'fox' });
  await once(player, 'join_success');

  for (const socket of [player, host]) {
    for (const event of EVENTS) {
      for (const payload of PAYLOADS) {
        if (payload === undefined) socket.emit(event);
        else socket.emit(event, payload);
      }
      // Sous la limite de débit par appareil : chaque message doit atteindre son gestionnaire.
      await wait(250);
    }
  }
  await wait(800);

  assert({}.polluted === undefined, 'Aucune pollution de prototype ne doit avoir lieu');
  const probe = await connect(baseUrl);
  probe.emit('create_room');
  const alive = await Promise.race([once(probe, 'room_created').then(() => true), wait(3000).then(() => false)]);
  assert(alive, 'Le serveur doit toujours répondre après des messages mal formés');
  console.log(`✅ ${EVENTS.length * PAYLOADS.length * 2} messages mal formés encaissés sans arrêt du serveur`);

  for (const s of [host, player, probe]) s.disconnect();
  console.log('\n🎉 TEST « MESSAGES MAL FORMÉS » VALIDÉ !');
}

const exitSoon = code => setTimeout(() => process.exit(code), 300);

run().then(() => exitSoon(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  exitSoon(1);
});
