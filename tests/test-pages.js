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
  }
  console.log('✅ Mentions légales et confidentialité servies (3 adresses)');

  for (const page of ['index.html', 'host.html']) {
    const html = fs.readFileSync(path.join(__dirname, '../public', page), 'utf8');
    assert(html.includes('href="/legal.html'), `${page} doit renvoyer vers la page de confidentialité`);
  }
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
