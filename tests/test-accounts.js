const { io } = require('socket.io-client');
const accountManager = require('../src/services/accountManager');
const { getLevelInfo } = require('../src/config/levels');

async function runAccountTests() {
  console.log('========================================================');
  console.log('🧪 TEST DU SYSTÈME DE COMPTES, NIVEAUX ET SUCCÈS');
  console.log('========================================================\n');

  console.log('1. Test de création de compte & authentification...');
  const testUserNick = 'Player_' + Math.floor(Math.random() * 10000);
  const testPass = 'secret123';

  // Vérifie qu'une promesse échoue vraiment (un simple try/catch laisserait passer un succès).
  async function expectRejection(promise, description) {
    let rejected = false;
    try {
      await promise;
    } catch (e) {
      rejected = true;
    }
    if (!rejected) throw new Error(description);
  }

  const regResult = await accountManager.register(testUserNick, testPass, '⚡');
  console.log(`   ✅ Compte créé avec succès : [${regResult.user.id}] ${regResult.user.username}`);
  if (regResult.user.progression.level !== 1) {
    throw new Error('Le niveau initial devrait être 1');
  }

  await expectRejection(accountManager.register(testUserNick, 'autrePass'), 'La création d\'un compte avec un pseudo en double aurait dû échouer');
  console.log('   ✅ Détection correcte des doublons de pseudo.');

  await expectRejection(accountManager.register('PseudoTropLongPlus17Chars', 'pass1234'), 'Un pseudo de plus de 16 caractères aurait dû être rejeté');
  console.log('   ✅ Rejet correct d\'un pseudo de plus de 16 caractères.');

  await expectRejection(accountManager.register('MdpCourt' + Math.floor(Math.random() * 1000), '12345'), 'Un mot de passe de moins de 8 caractères aurait dû être rejeté');
  console.log('   ✅ Rejet correct d\'un mot de passe trop court.');

  const valid16User = ('User16_' + Math.floor(100000000 + Math.random() * 900000000)).substring(0, 16);
  const valid16Result = await accountManager.register(valid16User, 'pass1234', '🦊');
  console.log(`   ✅ Acceptation d\'un pseudo de 16 caractères : "${valid16Result.user.username}" (longueur : ${valid16Result.user.username.length})`);

  await expectRejection(accountManager.login(testUserNick, 'mauvaisMdp'), 'Le login avec mauvais mot de passe aurait dû échouer');
  console.log('   ✅ Rejet correct d\'un mot de passe erroné.');

  const loginResult = await accountManager.login(testUserNick, testPass);
  console.log(`   ✅ Connexion réussie, token généré : ${loginResult.token.substring(0, 10)}...`);

  // Les jetons ne sont stockés qu'en empreinte et expirent.
  const rawAccount = accountManager.accounts.get(regResult.user.id);
  if (JSON.stringify(rawAccount).includes(loginResult.token)) {
    throw new Error('Le jeton de session ne doit pas être stocké en clair');
  }
  if (!accountManager.getUserByToken(loginResult.token)) {
    throw new Error('Un jeton tout juste émis devrait être valide');
  }
  const tokenHash = require('crypto').createHash('sha256').update(loginResult.token).digest('hex');
  accountManager.sessions.get(tokenHash).expiresAt = Date.now() - 1000;
  if (accountManager.getUserByToken(loginResult.token)) {
    throw new Error('Un jeton expiré aurait dû être refusé');
  }
  console.log('   ✅ Jetons stockés hachés et refusés après expiration.');

  // Un compte créé avant scrypt (hash PBKDF2, sans passwordAlgo) doit toujours se connecter, puis être migré.
  const legacyNick = 'Ancien_' + Math.floor(Math.random() * 10000);
  const legacy = await accountManager.register(legacyNick, 'vieuxMdp1', 'fox');
  const legacyRaw = accountManager.accounts.get(legacy.user.id);
  legacyRaw.salt = 'a'.repeat(32);
  legacyRaw.passwordHash = require('crypto').pbkdf2Sync('vieuxMdp1', legacyRaw.salt, 10000, 64, 'sha512').toString('hex');
  delete legacyRaw.passwordAlgo;
  await accountManager.login(legacyNick, 'vieuxMdp1');
  if (legacyRaw.passwordAlgo !== 'scrypt') {
    throw new Error('Le mot de passe d\'un ancien compte aurait dû être migré vers scrypt');
  }
  await accountManager.login(legacyNick, 'vieuxMdp1');
  console.log('   ✅ Ancien compte PBKDF2 connecté puis migré vers scrypt.');

  console.log('\n2. Test de gain d\'XP et déblocage de succès en manche...');
  const roundProg1 = accountManager.recordRoundAnswer(regResult.user.id, {
    isCorrect: true,
    responseTimeMs: 1500,
    streak: 3,
    themeId: 'disney'
  });

  console.log(`   XP gagnée sur la manche : +${roundProg1.xpGained} XP`);
  console.log(`   Succès débloqués :`, roundProg1.newAchievements.map(a => a.name));

  const hasSpeedDemon = roundProg1.newAchievements.some(a => a.id === 'speed_demon');
  const hasStreak3 = roundProg1.newAchievements.some(a => a.id === 'streak_3');

  if (!hasSpeedDemon || !hasStreak3) {
    throw new Error('Les succès speed_demon et streak_3 auraient dû être débloqués !');
  }
  console.log('   ✅ Succès "Buzzer Éclair" et "En Plein Feu" débloqués avec succès !');

  console.log('\n3. Test de fin de partie, XP de victoire et passage de niveau...');
  const gameProg = accountManager.recordGameEnd(regResult.user.id, {
    score: 5200,
    rank: 1,
    totalPlayers: 4,
    roundsTotal: 5,
    correctCount: 5,
    themeId: 'disney'
  });

  console.log(`   XP gagnée fin de partie : +${gameProg.xpGained} XP`);
  console.log(`   Nouveau niveau atteint : Niveau ${gameProg.levelInfo.level} (${gameProg.levelInfo.title})`);
  console.log(`   Succès fin de partie :`, gameProg.newAchievements.map(a => a.name));

  const hasVictory = gameProg.newAchievements.some(a => a.id === 'first_victory');
  const hasFirstStep = gameProg.newAchievements.some(a => a.id === 'first_step');
  const hasPerfect = gameProg.newAchievements.some(a => a.id === 'perfect_game');

  if (!hasVictory || !hasFirstStep || !hasPerfect) {
    throw new Error('Les succès first_victory, first_step ou perfect_game manquent !');
  }
  console.log('   ✅ Succès "Numéro 1", "Premier Pas" et "Sans Faute" débloqués !');

  if (gameProg.levelInfo.level < 2) {
    throw new Error('Le joueur aurait dû monter au moins au niveau 2 avec tous ces XP !');
  }
  console.log('   ✅ Montée de niveau validée avec succès !');

  const lvl15 = getLevelInfo(25000);
  const lvl16 = getLevelInfo(29500);
  const lvl50 = getLevelInfo(500000);
  if (lvl15.level !== 15 || lvl16.level !== 16 || lvl50.level !== 50 || lvl50.isMaxLevel !== false) {
    throw new Error('Le système de niveaux infinis ne fonctionne pas correctement');
  }
  console.log('   ✅ Système de progression infinie validé (Niveaux 15, 16, 50+ sans plafond)');

  console.log('\n4. Test multijoueur Socket.IO avec joueur authentifié...');
  const TEST_PORT = Number(process.env.PORT) || 3987;
  process.env.PORT = String(TEST_PORT);
  require('../src/server.js');
  await new Promise(r => setTimeout(r, 800));

  const baseUrl = `http://localhost:${TEST_PORT}`;

  const host = io(baseUrl);
  await new Promise(r => host.on('connect', r));

  const roomData = await new Promise(r => {
    host.emit('create_room');
    host.on('room_created', r);
  });
  console.log(`   ✅ Salon hôte créé : [${roomData.roomCode}]`);

  const p1 = io(baseUrl);
  await new Promise(r => p1.on('connect', r));

  p1.emit('join_room', {
    roomCode: roomData.roomCode,
    nickname: testUserNick,
    avatar: '⚡',
    token: regResult.token
  });

  const [joinSuccessData, hostPlayerJoined] = await Promise.all([
    new Promise(r => p1.on('join_success', r)),
    new Promise(r => host.on('player_joined', r))
  ]);

  console.log(`   ✅ Joueur [${joinSuccessData.player.nickname}] connecté au salon`);
  console.log(`   Niveau transmis à l'hôte : Nv.${hostPlayerJoined.player.level} (${hostPlayerJoined.player.title})`);

  if (hostPlayerJoined.player.level < 2) {
    throw new Error('Le niveau du joueur n\'a pas été correctement transmis à l\'écran hôte !');
  }

  // Un autre joueur qui envoie seulement le userId (sans jeton) ne doit pas être rattaché au compte.
  const intruder = io(baseUrl);
  await new Promise(r => intruder.on('connect', r));
  intruder.emit('join_room', { roomCode: roomData.roomCode, nickname: 'Usurpateur', avatar: 'fox', userId: regResult.user.id });
  const intruderJoin = await new Promise(r => intruder.on('join_success', r));
  if (intruderJoin.player.userId) {
    throw new Error('Un joueur sans jeton a pu se rattacher au compte d\'un autre !');
  }
  intruder.disconnect();
  console.log('   ✅ Impossible de rejoindre au nom d\'un autre compte sans son jeton.');

  const profileData = await new Promise(r => {
    p1.emit('get_profile', { userId: regResult.user.id });
    p1.on('profile_data', r);
  });

  console.log(`   ✅ Profil récupéré via socket : ${profileData.achievements.filter(a => a.isUnlocked).length} succès débloqués.`);

  host.disconnect();
  p1.disconnect();

  console.log('\n🎉 TOUS LES TESTS DE COMPTES, NIVEAUX ET SUCCÈS SONT VALIDÉS !');
  process.exit(0);
}

runAccountTests().catch(err => {
  console.error('\n❌ ERREUR LORS DU TEST :', err);
  process.exit(1);
});
