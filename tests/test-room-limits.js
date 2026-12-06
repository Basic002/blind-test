// Vérifie les protections contre l'abus de salons : un seul salon par écran, pas de salon
// orphelin, un joueur dans un seul salon à la fois, codes devinés et créations en rafale limités.
const { io } = require('socket.io-client');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const once = (socket, event) => new Promise(r => socket.once(event, r));
const wait = ms => new Promise(r => setTimeout(r, ms));

async function connect(baseUrl) {
  const s = io(baseUrl, { reconnection: false });
  await once(s, 'connect');
  return s;
}

function joinResult(socket, payload) {
  socket.emit('join_room', payload);
  return Promise.race([
    once(socket, 'join_success').then(data => ({ ok: true, data })),
    once(socket, 'join_error').then(data => ({ ok: false, data }))
  ]);
}

async function run() {
  console.log('--- TEST : LIMITES DES SALONS ---');
  const PORT = process.env.PORT || 3000;
  require('../src/server.js');
  await wait(800);
  const baseUrl = `http://localhost:${PORT}`;
  const sockets = [];
  const open = async () => { const s = await connect(baseUrl); sockets.push(s); return s; };

  // 1. Un écran = un salon.
  const hostA = await open();
  hostA.emit('create_room');
  const roomA = await once(hostA, 'room_created');
  assert(/^[A-HJ-NP-Z2-9]{5}$/.test(roomA.roomCode), `Le code de salon doit faire 5 caractères sans ambiguïté (reçu ${roomA.roomCode})`);
  hostA.emit('create_room');
  const refused = await once(hostA, 'error_message');
  assert(/déjà ouvert/.test(refused.message), 'Un second salon sur le même écran doit être refusé');
  console.log('✅ Un seul salon par écran hôte');

  // 2. Un joueur qui rejoint un autre salon quitte proprement le premier.
  const hostB = await open();
  hostB.emit('create_room');
  const roomB = await once(hostB, 'room_created');
  const player = await open();
  assert((await joinResult(player, { roomCode: roomA.roomCode, nickname: 'Voyageur', avatar: 'fox' })).ok, 'Rejoindre A');
  const same = await joinResult(player, { roomCode: roomA.roomCode, nickname: 'Voyageur2', avatar: 'fox' });
  assert(!same.ok, 'Rejoindre deux fois le même salon doit être refusé');
  const leftA = once(hostA, 'player_left');
  assert((await joinResult(player, { roomCode: roomB.roomCode, nickname: 'Voyageur', avatar: 'fox' })).ok, 'Rejoindre B');
  const left = await leftA;
  assert(left.players.length === 0, 'Le joueur doit disparaître immédiatement du premier salon');
  console.log('✅ Un joueur n\'est jamais dans deux salons à la fois');

  // 3. Quand l'écran hôte part, son salon est supprimé (pas de salon orphelin).
  hostA.disconnect();
  await wait(300);
  const probe = await open();
  const ghost = await joinResult(probe, { roomCode: roomA.roomCode, nickname: 'Fantome', avatar: 'fox' });
  assert(!ghost.ok, 'Le salon d\'un hôte parti ne doit plus être joignable');
  console.log('✅ Pas de salon orphelin après le départ de l\'hôte');

  // 4. Deviner des codes : bloqué après une rafale d'échecs, même avec un bon code ensuite.
  const guesser = await open();
  let blocked = false;
  for (let i = 0; i < 20 && !blocked; i++) {
    const r = await joinResult(guesser, { roomCode: `Q${String(i).padStart(3, '0')}`, nickname: 'Devin', avatar: 'fox' });
    blocked = /Trop de codes/.test(r.data.message);
  }
  assert(blocked, 'Les codes erronés en rafale doivent être bloqués');
  const afterBlock = await joinResult(guesser, { roomCode: roomB.roomCode, nickname: 'Devin', avatar: 'fox' });
  assert(!afterBlock.ok, 'Pendant le blocage, même un bon code est refusé');
  console.log('✅ Force brute des codes de salon bloquée');

  // 5. Créations de salons en rafale : limitées par appareil.
  let created = 2;
  let limited = false;
  for (let i = 0; i < 25 && !limited; i++) {
    const s = await open();
    s.emit('create_room');
    const result = await Promise.race([
      once(s, 'room_created').then(() => 'ok'),
      once(s, 'error_message').then(m => m.message)
    ]);
    if (result === 'ok') created++;
    else limited = /Trop de salons/.test(result);
  }
  assert(limited && created <= 20, `Les créations en rafale doivent être limitées (${created} salons créés)`);
  console.log(`✅ Création de salons limitée (${created} salons, puis refus)`);

  for (const s of sockets) s.disconnect();
  console.log('\n🎉 TEST « LIMITES DES SALONS » VALIDÉ !');
}

const exitSoon = code => setTimeout(() => process.exit(code), 300);

run().then(() => exitSoon(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  exitSoon(1);
});
