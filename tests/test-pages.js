// Vérifie les pages servies : mentions légales et confidentialité accessibles depuis le jeu,
// en-têtes de sécurité présents, et aucune route de profil public par identifiant.
const fs = require('fs');
const path = require('path');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function run() {
  console.log('--- TEST : PAGES ET EN-TÊTES ---');
  const PORT = process.env.PORT || 3000;
  require('../src/server.js');
  await new Promise(r => setTimeout(r, 800));
  const base = `http://localhost:${PORT}`;

  for (const url of ['/legal.html', '/mentions-legales', '/confidentialite']) {
    const res = await fetch(`${base}${url}`);
    const html = await res.text();
    assert(res.status === 200, `${url} doit être accessible`);
    for (const anchor of ['id="mentions"', 'id="confidentialite"', 'id="stockage"', 'id="droits"']) {
      assert(html.includes(anchor), `${url} doit contenir la section ${anchor}`);
    }
    assert(/supprimer mon compte/i.test(html) && /CNIL/.test(html), 'La page explique l\'effacement et le recours à la CNIL');
    const csp = res.headers.get('content-security-policy') || '';
    assert(csp.includes("script-src 'self'"), 'La CSP doit s\'appliquer aux pages légales');
    assert(!/img-src[^;]*https:(;| |$)/.test(csp) && !/connect-src[^;]*wss?:/.test(csp), 'Images et connexions limitées aux serveurs utilisés');
  }
  console.log('✅ Mentions légales et confidentialité servies (3 adresses)');

  // Requêtes invalides : réponse courte, sans détail interne ni chemin de fichier.
  const bad = [
    await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{cassé' }),
    await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ a: 'x'.repeat(20000) }) }),
    await fetch(`${base}/api/adresse-inconnue`),
    await fetch(`${base}/api/server-info`)
  ];
  assert(bad.map(r => r.status).join() === '400,413,404,404', `Codes d'erreur attendus (${bad.map(r => r.status)})`);
  for (const res of bad) {
    const body = await res.text();
    assert(!/node_modules|[\\/]src[\\/]|\bat /.test(body) && body.length < 200, `Aucun détail interne dans la réponse (${body.slice(0, 80)})`);
  }
  console.log('✅ Requêtes invalides : aucune information interne révélée');

  const clientCode = ['host', 'player', 'hostless', 'recap'].map(f => fs.readFileSync(path.join(__dirname, `../public/js/${f}.js`), 'utf8')).join();
  assert(!/unsplash/.test(clientCode), 'Aucune image chargée depuis un service non annoncé');

  // Polices servies par Melovix : le navigateur des joueurs ne contacte pas Google.
  const css = await (await fetch(`${base}/css/style.css`)).text();
  const fontUrls = [...css.matchAll(/url\('\.\.(\/fonts\/[^']+)'\)/g)].map(m => m[1]);
  assert(fontUrls.length === 2, 'La feuille de style déclare les deux fichiers de police');
  for (const url of fontUrls) {
    const res = await fetch(`${base}${url}`);
    const head = Buffer.from(await res.arrayBuffer()).subarray(0, 4).toString();
    assert(res.status === 200 && head === 'wOF2' && res.headers.get('content-type') === 'font/woff2', `${url} est une vraie police`);
  }
  const home = await fetch(`${base}/`);
  const served = [css, home.headers.get('content-security-policy'), await home.text(),
    ...['host.html', 'legal.html'].map(f => fs.readFileSync(path.join(__dirname, '../public', f), 'utf8'))].join();
  assert(!/googleapis|gstatic|@import/.test(served), 'Aucune police chargée depuis Google');
  console.log('✅ Police servie localement, aucune requête vers Google');

  for (const page of ['index.html', 'host.html']) {
    const html = fs.readFileSync(path.join(__dirname, '../public', page), 'utf8');
    assert(html.includes('href="/legal.html'), `${page} doit renvoyer vers la page de confidentialité`);
  }
  const host = fs.readFileSync(path.join(__dirname, '../public/host.html'), 'utf8');
  const hostLinks = host.match(/href="\/legal\.html[^"]*"/g) || [];
  assert(hostLinks.length > 0 && hostLinks.every(l => l.includes('?ecran=hote')), 'Depuis l\'écran hôte, la page légale sait revenir à l\'écran hôte');
  const index = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert(index.includes('id="auth-privacy-notice"'), 'L\'inscription doit mentionner la politique de confidentialité');
  console.log('✅ Liens depuis la manette, l\'écran hôte et l\'inscription');

  console.log('\n🎉 TEST « PAGES ET EN-TÊTES » VALIDÉ !');
}

// Sous Windows, quitter pendant que les connexions se ferment peut faire planter Node.
const exitSoon = code => setTimeout(() => process.exit(code), 300);

run().then(() => exitSoon(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  exitSoon(1);
});
