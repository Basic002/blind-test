// Vérifie la confidentialité des profils : les identifiants de compte ne circulent plus, un profil
// ne se consulte qu'entre joueurs du même salon, et il n'existe plus de profil public par identifiant.
const { io } = require('socket.io-client');
const accountManager = require('../src/services/accountManager');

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

function askProfile(socket, payload) {
  socket.emit('get_profile', payload);
  return Promise.race([once(socket, 'profile_data'), wait(2000).then(() => null)]);
}

async function run() {
  console.log('--- TEST : CONFIDENTIALITÉ DES PROFILS ---');
  const PORT = process.env.PORT || 3000;
  require('../src/server.js');
  await wait(800);
  const baseUrl = `http://localhost:${PORT}`;
  const suffix = Math.floor(Math.random() * 10000);
  const account = await accountManager.register(`Discret${suffix}`, 'motDePasseDiscret', 'fox', { showInLeaderboard: true });
  accountManager.recordGameEnd(account.user.id, { score: 3000, rank: 1, totalPlayers: 2, roundsTotal: 5, correctCount: 3, themeId: 'disney' });

  const host = await connect(baseUrl);
  host.emit('create_room');
  const room = await once(host, 'room_created');
  const player = await connect(baseUrl);
  const joinedForHost = once(host, 'player_joined');
  player.emit('join_room', { roomCode: room.roomCode, nickname: 'Discret', avatar: 'fox', token: account.token });
  const joined = await once(player, 'join_success');
  const list = (await joinedForHost).players;

  const entry = list.find(p => p.nickname === 'Discret');
  assert(entry.isRegistered === true, 'La liste indique qu\'un joueur a un compte');
  assert(!JSON.stringify(list).includes(account.user.id), 'L\'identifiant de compte ne doit pas être diffusé');
  console.log('✅ Identifiants de compte absents des listes de joueurs');

  const fromHost = await askProfile(host, { playerId: joined.player.id });
  assert(fromHost && fromHost.user && fromHost.user.username === `Discret${suffix}`, 'L\'écran du salon peut voir le profil du joueur');
  assert(!('id' in fromHost.user) && !('hasRecoveryCode' in fromHost.user), 'Le profil partagé ne contient ni identifiant ni réglage de sécurité');
  assert(Array.isArray(fromHost.achievements) && fromHost.achievements.length > 0, 'Les succès sont fournis');
  console.log('✅ Profil visible par les joueurs du même salon');

  const otherHost = await connect(baseUrl);
  otherHost.emit('create_room');
  await once(otherHost, 'room_created');
  const stranger = await askProfile(otherHost, { playerId: joined.player.id });
  assert(stranger && stranger.user === null, 'Un autre salon ne peut pas consulter ce profil');
  const legacy = await askProfile(otherHost, { userId: account.user.id });
  assert(legacy === null, 'L\'ancienne demande par identifiant de compte est ignorée');
  const own = await askProfile(player, { token: account.token });
  assert(own && own.user && own.user.id === account.user.id, 'Chacun peut voir son propre profil complet avec son jeton');
  console.log('✅ Profil invisible depuis un autre salon, le sien toujours accessible');

  const http = await fetch(`${baseUrl}/api/profile/${account.user.id}`);
  assert(http.status === 404, 'La route publique /api/profile/:userId ne doit plus exister');
  const board = await (await fetch(`${baseUrl}/api/leaderboard?sort=xp`)).json();
  assert(board.players.length > 0 && board.players.every(p => !('id' in p)), 'Le classement public ne doit pas exposer les identifiants de compte');
  console.log('✅ Ni profil public par identifiant, ni identifiant dans le classement');

  for (const s of [host, player, otherHost]) s.disconnect();
  console.log('\n🎉 TEST « CONFIDENTIALITÉ DES PROFILS » VALIDÉ !');
}

const exitSoon = code => setTimeout(() => process.exit(code), 300);

run().then(() => exitSoon(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  exitSoon(1);
});
