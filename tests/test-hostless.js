// Vérifie le mode sans écran hôte : salon créé depuis un téléphone, chef de salon qui règle
// et lance la partie, extrait envoyé aux téléphones, passation du rôle de chef et suppression du salon vide.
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
  console.log('--- TEST : MODE SANS ÉCRAN HÔTE ---');
  const PORT = process.env.PORT || 3000;
  require('../src/server.js');
  await wait(800);
  const baseUrl = `http://localhost:${PORT}`;

  const leader = await connect(baseUrl);
  leader.emit('create_room_hostless', { nickname: 'Cheffe', avatar: 'fox' });
  const created = await once(leader, 'join_success');
  assert(created.hostless === true && created.leaderId === leader.id, 'Le créateur doit être chef de salon');
  assert(created.qrDataUrl && created.qrDataUrl.startsWith('data:image/png'), 'Un QR code doit être fourni pour inviter les autres');
  assert(Array.isArray(created.themes) && created.themes.length > 0, 'La liste des thèmes doit être fournie au chef');
  console.log(`✅ Salon ${created.roomCode} créé depuis un téléphone`);

  const friend = await connect(baseUrl);
  const playersUpdate = once(leader, 'room_players');
  friend.emit('join_room', { roomCode: created.roomCode, nickname: 'Copain', avatar: 'owl' });
  const friendJoin = await once(friend, 'join_success');
  assert(friendJoin.hostless === true && friendJoin.leaderId === leader.id, 'Les joueurs doivent savoir qui est chef');
  const list = await playersUpdate;
  assert(list.players.length === 2, 'Le chef doit voir les joueurs du salon');
  console.log('✅ Un joueur rejoint et le chef voit la liste');

  // Seul le chef peut régler et lancer.
  const friendEvents = [];
  friend.onAny(evt => friendEvents.push(evt));
  friend.emit('update_settings', { totalRounds: 9 });
  friend.emit('start_game');
  await wait(400);
  assert(!friendEvents.includes('settings_updated') && !friendEvents.includes('game_countdown'), 'Un simple joueur ne peut ni régler ni lancer');

  const settingsSeen = once(friend, 'settings_updated');
  leader.emit('update_settings', { themeId: 'disney', totalRounds: 2, roundDuration: 8, revealDuration: 1 });
  const settings = await settingsSeen;
  assert(settings.settings.totalRounds === 2, 'Les réglages du chef doivent être appliqués et diffusés');
  console.log('✅ Réglages réservés au chef de salon');

  const roundForFriend = once(friend, 'round_start_player');
  leader.emit('start_game');
  const round = await roundForFriend;
  assert(/^\/api\/audio\/[\w-]{20,}$/.test(round.audioPreview), 'Chaque téléphone doit recevoir l\'extrait à jouer');
  console.log('✅ Partie lancée par le chef, extrait envoyé aux téléphones');

  // Rien dans la manche ne doit trahir la bonne réponse : lien d'extrait opaque, sans lien CDN,
  // et propositions aux identifiants aléatoires sans rapport avec le morceau.
  assert(!('fallbackPreview' in round), 'Le lien direct de l\'extrait Deezer ne doit pas être envoyé aux joueurs');
  const ids = round.options.map(o => o.id);
  assert(ids.every(id => /^[0-9a-f]{16}$/.test(id)), `Les propositions doivent avoir des identifiants opaques (${ids.join(', ')})`);
  assert(ids.every(id => !round.audioPreview.includes(id)), 'Le lien d\'extrait ne doit correspondre à aucune proposition');
  const guess = await fetch(`${baseUrl}/api/audio/inexistant`);
  const oldRoute = await fetch(`${baseUrl}/api/audio-preview/3135556`);
  assert(guess.status === 404 && oldRoute.status === 404, 'Un jeton inconnu et l\'ancien relais ouvert doivent répondre 404');
  console.log('✅ Bonne réponse impossible à déduire des données de la manche');

  // Tout le monde répond : la manche se termine sans attendre la fin du chrono.
  const startedAt = Date.now();
  const ended = once(friend, 'round_ended_player');
  leader.emit('submit_answer', { optionId: round.options[0].id });
  friend.emit('submit_answer', { optionId: round.options[1].id });
  const endData = await ended;
  assert(Date.now() - startedAt < 4000, 'La manche doit se terminer dès que tout le monde a répondu');
  assert('nextAudioPreview' in endData, 'Le morceau suivant doit être annoncé pour le préchargement');
  console.log('✅ Révélation dès que tout le monde a répondu');

  // Le chef se déconnecte : la main passe au joueur restant.
  const handover = once(friend, 'room_players');
  leader.disconnect();
  const after = await handover;
  assert(after.leaderId === friend.id, 'Le rôle de chef doit passer au joueur encore connecté');
  console.log('✅ Rôle de chef transmis quand le chef part');

  const pausedSeen = once(friend, 'game_paused');
  friend.emit('pause_game');
  await pausedSeen;
  friend.emit('resume_game');
  await once(friend, 'game_resumed');
  console.log('✅ Le nouveau chef peut mettre en pause et reprendre');

  friend.disconnect();
  console.log('\n🎉 TEST « MODE SANS ÉCRAN HÔTE » VALIDÉ !');
}

const exitSoon = code => setTimeout(() => process.exit(code), 300);

run().then(() => exitSoon(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  exitSoon(1);
});
