// Vérifie l'intégrité du classement global : un compte ne peut pas occuper plusieurs places
// dans un salon, et une partie jouée seul ne compte ni comme victoire ni comme podium.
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

function joinResult(socket, payload) {
  socket.emit('join_room', payload);
  return Promise.race([
    once(socket, 'join_success').then(data => ({ ok: true, data })),
    once(socket, 'join_error').then(data => ({ ok: false, data }))
  ]);
}

async function run() {
  console.log('--- TEST : INTÉGRITÉ DU CLASSEMENT ---');
  // Aucun appel réel à Deezer : les morceaux de ce test sont inventés.
  global.fetch = async () => { throw new Error('hors ligne (test)'); };
  const suffix = Math.floor(Math.random() * 10000);
  const account = await accountManager.register(`Integre${suffix}`, 'secret123', 'fox', { showInLeaderboard: true });

  const solo = accountManager.recordGameEnd(account.user.id, { score: 9000, rank: 1, totalPlayers: 1, roundsTotal: 5, correctCount: 5, themeId: 'disney' });
  assert(solo.stats.gamesWon === 0 && solo.stats.podiums === 0, 'Une partie en solo ne doit compter ni victoire ni podium');
  assert(solo.xpGained === 50 + 90, `Pas de bonus de classement en solo (XP reçue : ${solo.xpGained})`);
  const duel = accountManager.recordGameEnd(account.user.id, { score: 0, rank: 1, totalPlayers: 2, roundsTotal: 5, correctCount: 0, themeId: 'disney' });
  assert(duel.stats.gamesWon === 1, 'Une victoire face à un autre joueur doit compter');
  console.log('✅ Victoires et podiums comptés seulement face à d\'autres joueurs');

  const selfie = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
  accountManager.updateAvatar(account.user.id, selfie);
  const publicEntry = accountManager.getLeaderboard('xp', 1000).find(p => p.username === account.user.username);
  assert(publicEntry && !publicEntry.avatar.startsWith('data:'), 'Le selfie ne doit pas être publié dans le classement global');
  const own = accountManager.getFriends(account.user.id).friends.find(f => f.isMe);
  assert(own.avatar === selfie, 'Le joueur voit toujours sa propre photo dans sa liste d\'amis');
  console.log('✅ Selfies absents du classement public');

  const PORT = process.env.PORT || 3000;
  require('../src/server.js');
  await wait(800);
  const baseUrl = `http://localhost:${PORT}`;

  const host = await connect(baseUrl);
  host.emit('create_room');
  const room = await once(host, 'room_created');
  const first = await connect(baseUrl);
  const second = await connect(baseUrl);
  const a = await joinResult(first, { roomCode: room.roomCode, nickname: 'Manette1', avatar: 'fox', token: account.token });
  const b = await joinResult(second, { roomCode: room.roomCode, nickname: 'Manette2', avatar: 'fox', token: account.token });
  assert(a.ok, 'La première manette du compte doit pouvoir rejoindre');
  assert(!b.ok && /déjà/.test(b.data.message), 'Une seconde manette sur le même compte doit être refusée');
  console.log('✅ Un compte = une seule place par salon');

  // Un invité qui ne répond jamais ne transforme pas une partie solo en victoire.
  const RoomManager = require('../src/services/roomManager');
  const fakeIo = { to: () => ({ emit() {} }), sockets: { sockets: new Map() } };
  const manager = new RoomManager(fakeIo);
  const farmer = await accountManager.register(`Fermier${suffix}`, 'motDePasseFermier', 'fox');
  const playGame = (guestAnswers) => {
    const r = manager.createRoom(`ecran-${Math.random()}`);
    const { player: me } = manager.joinRoom(r.code, `moi-${Math.random()}`, 'Fermier', 'fox', farmer.user.id);
    const { player: guest } = manager.joinRoom(r.code, `invite-${Math.random()}`, 'Figurant', 'fox');
    me.score = 900;
    me.gameStats.correctCount = 1;
    guest.gameStats.wrongCount = guestAnswers;
    r.gameTotalRounds = 1;
    manager.endGame(r);
  };
  const winsBefore = accountManager.getUserById(farmer.user.id).stats.gamesWon || 0;
  playGame(0);
  assert((accountManager.getUserById(farmer.user.id).stats.gamesWon || 0) === winsBefore, 'Gagner contre un invité qui ne répond jamais ne compte pas');
  assert(!(accountManager.getUserById(farmer.user.id).achievements || {}).first_victory, 'Le succès « Numéro 1 » n\'est pas donné sans adversaire');
  playGame(1);
  assert(accountManager.getUserById(farmer.user.id).stats.gamesWon === winsBefore + 1, 'Gagner contre un joueur qui a répondu compte');
  assert(accountManager.getUserById(farmer.user.id).achievements.first_victory, 'Une vraie victoire donne le succès');

  // Partie de 9 manches jouée pour de vrai (sans minuteurs), réponses choisies par le test.
  const wins = () => accountManager.getUserById(farmer.user.id).stats.gamesWon || 0;
  const play = ({ rounds, me, guest, guestLeavesAfter = null }) => {
    const r = manager.createRoom(`ecran-${Math.random()}`);
    const ids = { me: `moi-${Math.random()}`, guest: `invite-${Math.random()}` };
    manager.joinRoom(r.code, ids.me, 'Fermier', 'fox', farmer.user.id);
    manager.joinRoom(r.code, ids.guest, 'Adversaire', 'fox');
    r.gameTracks = Array.from({ length: rounds }, (_, i) => ({ id: String(1000 + i), title: `T${i}`, artist: `A${i}` }));
    r.tracksPool = Array.from({ length: 20 }, (_, i) => ({ id: String(1000 + i), title: `T${i}`, artist: `A${i}` }));
    r.gameTotalRounds = rounds;
    r.roundHistory = [];
    r.departed = new Map();
    r.themeId = 'rock';
    for (let i = 0; i < rounds; i++) {
      r.currentRoundIndex = i;
      manager.startRound(r);
      const right = r.currentRound.correctId;
      const wrong = r.currentRound.options.find(o => o.id !== right).id;
      if (me(i)) manager.submitAnswer(r.code, ids.me, right);
      if (r.players.has(ids.guest) && guest(i)) manager.submitAnswer(r.code, ids.guest, wrong);
      // Pendant la manche, rien ne trahit la bonne réponse.
      const during = r.players.get(ids.me);
      assert(during.score === (r.scoreBefore || 0), 'Le score ne bouge pas avant la révélation');
      manager.endRound(r);
      r.scoreBefore = r.players.get(ids.me).score;
      if (guestLeavesAfter === i) manager.leaveCurrentRoom(ids.guest);
    }
    manager.endGame(r);
    manager.destroyRoom(r);
  };
  let before = wins();
  play({ rounds: 9, me: () => true, guest: i => i === 0 });
  assert(wins() === before, 'Un figurant qui répond une seule fois sur 9 ne suffit pas');
  play({ rounds: 9, me: () => false, guest: () => true });
  assert(wins() === before, 'Sans répondre soi-même, pas de victoire');
  play({ rounds: 9, me: () => true, guest: () => true, guestLeavesAfter: 5 });
  assert(wins() === before + 1, 'Le départ du perdant n\'annule pas la victoire');
  console.log('✅ Victoires : vraie participation exigée, départ du perdant sans effet');
  clearInterval(manager.idleSweep);
  console.log('✅ Pas de victoire gratuite face à un invité inactif');

  for (const s of [host, first, second]) s.disconnect();
  console.log('\n🎉 TEST « INTÉGRITÉ DU CLASSEMENT » VALIDÉ !');
}

const exitSoon = code => setTimeout(() => process.exit(code), 300);

run().then(() => exitSoon(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  exitSoon(1);
});
