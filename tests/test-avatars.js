// Vérifie le filtrage des avatars : icônes du jeu et photos encodées seulement,
// côté serveur (sanitize) comme côté navigateur (icons.js).
const fs = require('fs');
const path = require('path');
const { sanitizeAvatar } = require('../src/utils/sanitize');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

console.log('--- TEST : FILTRAGE DES AVATARS ---');

const selfie = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
assert(sanitizeAvatar('tiger') === 'tiger' && sanitizeAvatar(selfie) === selfie, 'Les icônes du jeu et les selfies doivent passer');
for (const bad of ['__proto__', 'constructor', 'toString', 'n\'importe quoi', 'https://traceur.example/p.png?salon=ABCD',
  'http://x/y.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:text/html;base64,PGI+', `${selfie}"onerror="alert(1)`, null, 42, {}]) {
  assert(sanitizeAvatar(bad) === 'fox', `Avatar refusé attendu pour ${JSON.stringify(bad)}`);
}
console.log('✅ Serveur : prototypes, liens externes, SVG et valeurs piégées remplacés par l\'avatar par défaut');

const src = fs.readFileSync(path.join(__dirname, '../public/js/icons.js'), 'utf8');
const { renderAvatar, renderIcon, renderThemeIcon } = new Function(`${src};return { renderAvatar, renderIcon, renderThemeIcon };`)();
for (const key of ['__proto__', 'constructor', 'hasOwnProperty', 'valueOf']) {
  for (const render of [renderAvatar, renderIcon, renderThemeIcon]) {
    const html = render(key);
    assert(typeof html === 'string' && html.startsWith('<svg'), `L'affichage de « ${key} » ne doit pas planter`);
  }
}
assert(!renderAvatar('https://traceur.example/p.png').includes('<img'), 'Aucune image externe ne doit être chargée');
assert(renderAvatar(selfie).includes('referrerpolicy="no-referrer"'), 'Les photos ne doivent pas transmettre de référent');
console.log('✅ Navigateur : aucun plantage ni chargement d\'image externe');

console.log('\n🎉 TEST « FILTRAGE DES AVATARS » VALIDÉ !');
