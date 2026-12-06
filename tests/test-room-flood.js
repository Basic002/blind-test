// Vérifie les protections contre l'inondation d'un salon : photos envoyées par lien (et non
// recopiées dans chaque liste), nombre de joueurs par salon plafonné, arrivées limitées par adresse.
const { io } = require('socket.io-client');
const RoomManager = require('../src/services/roomManager');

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

// Selfie JPEG factice d'environ 100 Ko (contenu valide en base64).
const bigSelfie = 'data:image/jpeg;base64,' + Buffer.alloc(75000, 7).toString('base64');

async function run() {
  console.log('--- TEST : INONDATION D\'UN SALON ---');
  const PORT = process.env.PORT || 3000;
  require('../src/server.js');
  await wait(800);
  const baseUrl = `http://localhost:${PORT}`;
  const sockets = [];
  const open = async () => { const s = await connect(baseUrl); sockets.push(s); return s; };

  const host = await open();
  host.emit('create_room');
  const room = await once(host, 'room_created');

  // 1. Les photos partent par lien : la liste reste légère et la photo est servie à part.
  const phone = await open();
  const joinedForHost = once(host, 'player_joined');
  const me = await joinResult(phone, { roomCode: room.roomCode, nickname: 'Selfie', avatar: bigSelfie });
  assert(me.ok, 'Rejoindre avec un selfie');
  assert(me.data.player.avatar === bigSelfie, 'Le joueur garde sa propre photo');
  const seen = await joinedForHost;
  const link = seen.players[0].avatar;
  assert(/^\/api\/avatar\/[a-f0-9]{32}$/.test(link), `La liste contient un lien vers la photo (reçu ${String(link).slice(0, 40)})`);
  assert(seen.player.avatar === link, 'La fiche du nouveau joueur envoyée à l\'hôte utilise aussi le lien');
  assert(JSON.stringify(seen).length < 5000, 'La liste des joueurs ne contient plus la photo');
  const photo = await fetch(`${baseUrl}${link}`);
  const body = Buffer.from(await photo.arrayBuffer());
  assert(photo.status === 200 && photo.headers.get('content-type') === 'image/jpeg' && body.length === 75000, 'La photo est servie telle quelle');
  assert(/immutable/.test(photo.headers.get('cache-control') || ''), 'La photo est mise en cache par le navigateur');
  const missing = await fetch(`${baseUrl}/api/avatar/${'0'.repeat(32)}`);
  const invalid = await fetch(`${baseUrl}/api/avatar/..%2F..%2Fpackage.json`);
  assert(missing.status === 404 && invalid.status === 404, 'Rien d\'autre n\'est servi par ce chemin');
  for (const key of ['reconnectToken', 'userId', 'gameStats', 'disconnectTimer']) {
    assert(!(key in seen.player), `La fiche envoyée à l'hôte ne contient pas ${key}`);
  }
  console.log('✅ Photos envoyées par lien, listes légères, fiche limitée aux champs utiles');

  // 2. Arrivées limitées par adresse : un seul appareil ne remplit pas un salon de faux joueurs.
  let accepted = 1;
  let limited = false;
  for (let i = 0; i < 40 && !limited; i++) {
    const s = await open();
    const r = await joinResult(s, { roomCode: room.roomCode, nickname: `Bot${i}`, avatar: 'fox' });
    if (r.ok) accepted++;
    else limited = /Trop d'arrivées/.test(r.data.message);
  }
  assert(limited && accepted <= 30, `Les arrivées en rafale depuis une adresse doivent être limitées (${accepted} acceptées)`);
  console.log(`✅ Arrivées limitées par adresse (${accepted} joueurs, puis refus)`);

  // 3. Plafond de joueurs par salon (vérifié directement, sans passer par la limite par adresse).
  const fakeIo = { to: () => ({ emit() {} }), sockets: { sockets: new Map() } };
  const manager = new RoomManager(fakeIo);
  const solo = manager.createRoom('hote-test');
  const code = solo.code || solo.roomCode;
  let full = null;
  for (let i = 0; i < 41; i++) {
    try {
      manager.joinRoom(code, `sock${i}`, `Joueur${i}`, 'fox');
    } catch (err) {
      full = { index: i, message: err.message };
      break;
    }
  }
  assert(full && full.index === 40 && /complet/.test(full.message), `Le salon doit refuser le 41e joueur (${JSON.stringify(full)})`);
  console.log('✅ 40 joueurs au maximum par salon');

  // 4. Salon resté vide en attente trop longtemps : fermé, et l'écran hôte prévenu.
  const sent = [];
  const sweepIo = { to: id => ({ emit: (evt) => sent.push([id, evt]) }), sockets: { sockets: new Map() } };
  const sweeper = new RoomManager(sweepIo);
  const idle = sweeper.createRoom('ecran-inactif');
  const busy = sweeper.createRoom('ecran-occupe');
  sweeper.joinRoom(busy.code, 'sockX', 'Present', 'fox');
  const fresh = sweeper.createRoom('ecran-recent');
  idle.lastActivityAt = Date.now() - 2 * 60 * 60 * 1000;
  busy.lastActivityAt = Date.now() - 2 * 60 * 60 * 1000;
  sweeper.sweepIdleRooms();
  assert(!sweeper.getRoom(idle.code), 'Le salon vide inactif depuis 2 h est fermé');
  assert(sent.some(([id, evt]) => id === 'ecran-inactif' && evt === 'room_expired'), 'L\'écran hôte est prévenu de la fermeture');
  assert(!sweeper.getRoomBySocket('ecran-inactif'), 'L\'écran hôte peut rouvrir un salon');
  assert(sweeper.getRoom(busy.code) && sweeper.getRoom(fresh.code), 'Les salons avec des joueurs ou récents restent ouverts');
  clearInterval(sweeper.idleSweep);
  clearInterval(manager.idleSweep);
  console.log('✅ Salons vides inactifs fermés automatiquement');

  // 5. IPv6 : toutes les adresses d'un même bloc /64 partagent les mêmes limites.
  const { rateLimitKey } = require('../src/utils/clientIp');
  assert(rateLimitKey('2001:db8:1:2::abcd') === rateLimitKey('2001:0db8:0001:0002:ffff:1:2:3'), 'Un même bloc /64 = une seule clé');
  assert(rateLimitKey('2001:db8:1:2::1') !== rateLimitKey('2001:db8:1:3::1'), 'Deux blocs /64 différents restent distincts');
  assert(rateLimitKey('::ffff:192.168.1.5') === '192.168.1.5' && rateLimitKey('203.0.113.9') === '203.0.113.9', 'Les adresses IPv4 restent inchangées');
  console.log('✅ Limites IPv6 appliquées par bloc /64');

  for (const s of sockets) s.disconnect();
  await wait(500);
  console.log('\n🎉 TEST « INONDATION D\'UN SALON » VALIDÉ !');
}

const exitSoon = code => setTimeout(() => process.exit(code), 300);

run().then(() => exitSoon(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  exitSoon(1);
});
