// Vérifie le relais des extraits audio : une coupure côté Deezer en plein transfert ne doit pas
// arrêter le serveur, et un appareil qui s'en va doit libérer la connexion vers Deezer.
// Deezer est remplacé par un petit serveur local.
const http = require('http');
const { io } = require('socket.io-client');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const once = (socket, event) => new Promise(r => socket.once(event, r));
const wait = ms => new Promise(r => setTimeout(r, ms));

const CONTENT = Buffer.alloc(64 * 1024, 5);
let mode = 'ok';
let upstreamClosed = 0;
let trackCalls = 0;

const cdn = http.createServer((req, res) => {
  res.on('close', () => { upstreamClosed++; });
  if (mode === 'coupure') {
    res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': CONTENT.length });
    res.write(CONTENT.subarray(0, 8000));
    setTimeout(() => res.socket.destroy(), 50);
  } else if (mode === 'lent') {
    res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': CONTENT.length });
    res.write(CONTENT.subarray(0, 8000));
  } else {
    res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': CONTENT.length });
    res.end(CONTENT);
  }
});

async function run() {
  console.log('--- TEST : RELAIS AUDIO ---');
  await new Promise(r => cdn.listen(0, '127.0.0.1', r));
  // Adresse telle que Deezer la donne, servie ici par le faux serveur local.
  const cdnUrl = 'https://cdnt-preview.dzcdn.net/extrait.mp3';
  const localUrl = `http://127.0.0.1:${cdn.address().port}/extrait.mp3`;
  const realFetch = global.fetch;
  global.fetch = (url, options) => {
    if (String(url).startsWith('https://api.deezer.com/')) {
      trackCalls++;
      return wait(100).then(() => new Response(JSON.stringify({ preview: cdnUrl }), { status: 200 }));
    }
    return realFetch(url === cdnUrl ? localUrl : url, options);
  };

  const PORT = process.env.PORT || 3000;
  require('../src/server.js');
  await wait(800);
  const baseUrl = `http://localhost:${PORT}`;

  const { getFreshTrackPreview } = require('../src/services/deezerService');
  await Promise.all(Array.from({ length: 50 }, () => getFreshTrackPreview('123456')));
  assert(trackCalls === 1, `50 demandes simultanées du même morceau = 1 requête Deezer (reçu ${trackCalls})`);
  console.log('✅ Demandes identiques regroupées vers Deezer');

  const host = io(baseUrl, { reconnection: false });
  await once(host, 'connect');
  host.emit('create_room');
  const room = await once(host, 'room_created');
  const player = io(baseUrl, { reconnection: false });
  await once(player, 'connect');
  player.emit('join_room', { roomCode: room.roomCode, nickname: 'Auditeur', avatar: 'fox' });
  await once(player, 'join_success');
  host.emit('update_settings', { themeId: 'disney', totalRounds: 1, roundDuration: 45 });
  const started = once(host, 'round_start_host');
  host.emit('start_game');
  const audioUrl = baseUrl + (await started).audioPreview;

  const good = await fetch(audioUrl);
  assert(good.status === 200 && (await good.arrayBuffer()).byteLength === CONTENT.length, 'L\'extrait est relayé en entier');
  console.log('✅ Extrait relayé');

  mode = 'coupure';
  for (let i = 0; i < 3; i++) {
    const failed = await fetch(audioUrl).then(r => r.arrayBuffer()).then(() => false, () => true);
    assert(failed, 'La coupure est visible côté navigateur (transfert interrompu)');
  }
  await wait(200);
  assert((await fetch(`${baseUrl}/api/themes`)).status === 200, 'Le serveur doit survivre à une coupure de Deezer');
  assert(host.connected && player.connected, 'La partie en cours continue');
  console.log('✅ Coupure de Deezer en plein transfert : le serveur continue');

  mode = 'lent';
  upstreamClosed = 0;
  const leaving = new AbortController();
  const response = await fetch(audioUrl, { signal: leaving.signal });
  await response.body.getReader().read();
  leaving.abort();
  await wait(400);
  assert(upstreamClosed === 1, 'La connexion vers Deezer est fermée quand l\'appareil s\'en va');
  console.log('✅ Connexion libérée quand l\'appareil s\'en va');

  host.disconnect();
  player.disconnect();
  cdn.close();
  await wait(300);
  console.log('\n🎉 TEST « RELAIS AUDIO » VALIDÉ !');
}

const exitSoon = code => setTimeout(() => process.exit(code), 300);

run().then(() => exitSoon(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  exitSoon(1);
});
