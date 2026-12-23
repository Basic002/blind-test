// Vérifie que les comptes résistent aux demandes simultanées et aux écritures croisées :
// clés de blocage non falsifiables, mot de passe jamais à moitié changé, code de secours
// jamais perdu, compte supprimé qui ne réapparaît pas dans le fichier.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const accountManager = require('../src/services/accountManager');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const outcome = promise => promise.then(value => ({ ok: true, value }), err => ({ ok: false, message: err.message }));
const DATA_DIR = process.env.MELOVIX_DATA_DIR;
const FILE = path.join(DATA_DIR, 'accounts.json');
const onDisk = () => JSON.parse(fs.readFileSync(FILE, 'utf8'));

async function run() {
  console.log('--- TEST : DEMANDES SIMULTANÉES SUR UN COMPTE ---');
  const suffix = Math.floor(Math.random() * 10000);

  // 1. Un pseudo piégé (« bob|adresse ») ne doit pas alimenter les compteurs de « bob ».
  const victim = `Victime${suffix}`;
  await accountManager.register(victim, 'leBonMotDePasse');
  for (let i = 0; i < 12; i++) {
    const r = await outcome(accountManager.login(`${victim}|7.7.7.7`.slice(0, 32), 'x', '203.0.113.5'));
    assert(!r.ok && /incorrect/.test(r.message), 'Un pseudo impossible donne l\'erreur habituelle');
  }
  assert(![...accountManager.loginFailures.keys()].some(k => k.includes('7.7.7.7')), 'Un pseudo impossible n\'entre pas dans les compteurs');
  assert((await outcome(accountManager.login(victim, 'leBonMotDePasse', '7.7.7.7'))).ok, 'La victime se connecte toujours depuis son adresse');
  console.log('✅ Pseudo piégé sans effet sur le compte d\'un autre');

  // 2. 30 essais lancés en même temps : pas plus de 10 sont réellement tentés.
  const burst = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    outcome(accountManager.login(victim, `essai${i}`, '203.0.113.6'))));
  const tried = burst.filter(r => /incorrect/.test(r.message)).length;
  assert(tried === 10, `Les essais simultanés sont comptés aussi (${tried} tentés)`);
  assert((await outcome(accountManager.login(victim, 'leBonMotDePasse', '7.7.7.7'))).ok, 'Les autres adresses ne sont pas touchées');
  console.log('✅ Essais simultanés limités comme les autres');

  // 3. Même code de secours envoyé deux fois en même temps : une seule réussite, compte utilisable.
  const nameA = `Double${suffix}`;
  const regA = await accountManager.register(nameA, 'motDePasseDepart');
  const twice = await Promise.all([
    outcome(accountManager.resetPassword(nameA, regA.recoveryCode, 'premierChoix99')),
    outcome(accountManager.resetPassword(nameA, regA.recoveryCode, 'secondChoix99'))
  ]);
  assert(twice.filter(r => r.ok).length === 1, 'Un code de secours ne sert qu\'une fois, même en parallèle');
  const winner = twice[0].ok ? 'premierChoix99' : 'secondChoix99';
  assert((await outcome(accountManager.login(nameA, winner))).ok, 'Le mot de passe de la demande acceptée fonctionne');
  console.log('✅ Code de secours utilisé deux fois en même temps : une seule réussite');

  // 4. Mot de passe et code changés en rafale : le compte reste toujours cohérent.
  const nameB = `Rafale${suffix}`;
  const regB = await accountManager.register(nameB, 'motDePasse000');
  const results = await Promise.all([1, 2, 3].flatMap(i => [
    outcome(accountManager.changePassword(regB.user.id, 'motDePasse000', `motDePasse00${i}`)),
    outcome(accountManager.regenerateRecoveryCode(regB.user.id, 'motDePasse000'))
  ]));
  const changes = results.filter((r, i) => i % 2 === 0 && r.ok);
  assert(changes.length === 1, `Un seul changement de mot de passe aboutit (${changes.length})`);
  assert((await outcome(accountManager.login(nameB, 'motDePasse001'))).ok, 'Le nouveau mot de passe fonctionne');
  assert((await outcome(accountManager.resetPassword(nameB, changes[0].value.recoveryCode, 'encoreUnAutre1'))).ok, 'Le code de secours remis fonctionne');
  console.log('✅ Changements simultanés : compte toujours cohérent');

  // 5. Arrêt du serveur en plein changement : le fichier contient un compte entier.
  const nameC = `Coupure${suffix}`;
  const regC = await accountManager.register(nameC, 'avantCoupure1');
  const pending = accountManager.resetPassword(nameC, regC.recoveryCode, 'apresCoupure1');
  for (let i = 0; i < 5; i++) {
    accountManager.dirty = true;
    accountManager.flushStorageSync();
    const saved = onDisk().find(a => a.id === regC.user.id);
    assert(saved.recoveryHash, 'Le code de secours n\'est jamais effacé du disque pendant l\'opération');
    const key = crypto.scryptSync('avantCoupure1', saved.salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }).toString('hex');
    if (key !== saved.passwordHash) break;
    await wait(1);
  }
  assert((await pending).token, 'La réinitialisation aboutit');
  console.log('✅ Fichier cohérent même en plein changement de mot de passe');

  // 6. Ancien compte (PBKDF2) : deux connexions simultanées pendant la conversion.
  const nameD = `Ancien${suffix}`;
  const regD = await accountManager.register(nameD, 'peuImporte123');
  const old = accountManager.accounts.get(regD.user.id);
  old.salt = 'abcd1234';
  old.passwordHash = crypto.pbkdf2Sync('vieux', old.salt, 10000, 64, 'sha512').toString('hex');
  delete old.passwordAlgo;
  const logins = await Promise.all([1, 2, 3].map(() => outcome(accountManager.login(nameD, 'vieux'))));
  assert(logins.every(r => r.ok) && old.passwordAlgo === 'scrypt', 'Les connexions simultanées réussissent toutes');
  assert((await outcome(accountManager.login(nameD, 'vieux'))).ok, 'Le compte converti fonctionne toujours');
  console.log('✅ Conversion d\'un ancien compte sans verrouillage');

  // 7. Suppression pendant une sauvegarde en arrière-plan : le compte ne réapparaît pas.
  const nameE = `Efface${suffix}`;
  const regE = await accountManager.register(nameE, 'aSupprimer123');
  const realWrite = fs.promises.writeFile;
  let release;
  const gate = new Promise(r => { release = r; });
  fs.promises.writeFile = async (...args) => { await realWrite(...args); await gate; };
  const slowWrite = accountManager.writeStorageAsync();
  await wait(100);
  await accountManager.deleteAccount(regE.user.id, 'aSupprimer123');
  assert(!onDisk().some(a => a.id === regE.user.id), 'Le compte est effacé du disque aussitôt');
  release();
  await slowWrite;
  fs.promises.writeFile = realWrite;
  assert(!onDisk().some(a => a.id === regE.user.id), 'La sauvegarde en retard ne fait pas réapparaître le compte');
  console.log('✅ Compte supprimé pendant une sauvegarde : il ne réapparaît pas');

  // 8. Une écriture ratée est retentée, et aucun fichier temporaire ne traîne.
  fs.promises.writeFile = async () => { throw new Error('disque plein (simulé)'); };
  accountManager.dirty = true;
  await accountManager.writeStorageAsync();
  fs.promises.writeFile = realWrite;
  assert(accountManager.dirty && accountManager.saveTimer, 'Une sauvegarde ratée est reprogrammée');
  accountManager.flushStorageSync();
  assert(!fs.readdirSync(DATA_DIR).some(f => f.endsWith('.tmp')), 'Aucun fichier temporaire restant');
  console.log('✅ Sauvegarde ratée retentée');

  // 9. Entretien : compteurs périmés et vieilles copies effacés sans redémarrer.
  const backup = path.join(DATA_DIR, `accounts.json.corrompu-${Date.now() - 31 * 24 * 3600 * 1000}`);
  fs.writeFileSync(backup, '[]');
  accountManager.runHousekeeping(Date.now() + 16 * 60 * 1000);
  assert(accountManager.loginFailures.size === 0 && !fs.existsSync(backup), 'Compteurs et copies périmés effacés');
  console.log('✅ Entretien régulier (compteurs de 15 minutes, copies de 30 jours)');

  console.log('\n🎉 TEST « DEMANDES SIMULTANÉES » VALIDÉ !');
}

run().then(() => process.exit(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  process.exit(1);
});
