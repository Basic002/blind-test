// Vérifie les protections de connexion : mots de passe courants refusés, verrouillage par compte
// après des échecs répétés, et adresse IP lue sans se laisser tromper par X-Forwarded-For.
process.env.TRUST_PROXY = '1';
const { getClientIp } = require('../src/utils/clientIp');
const accountManager = require('../src/services/accountManager');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function rejects(promise) {
  try {
    await promise;
    return null;
  } catch (err) {
    return err.message;
  }
}

async function run() {
  console.log('--- TEST : LIMITES DE CONNEXION ---');

  const spoofed = getClientIp({ 'x-forwarded-for': '1.2.3.4, 203.0.113.7' }, '10.0.0.1');
  assert(spoofed === '203.0.113.7', `L'IP retenue doit être celle ajoutée par le proxy (reçu ${spoofed})`);
  assert(getClientIp({}, '10.0.0.1') === '10.0.0.1', 'Sans en-tête, l\'adresse du socket est utilisée');
  console.log('✅ X-Forwarded-For inventé par le client ignoré');

  const suffix = Math.floor(Math.random() * 10000);
  assert(/trop courant/.test(await rejects(accountManager.register(`Faible${suffix}`, 'azerty123'))), 'Un mot de passe courant doit être refusé');
  assert(/au moins 8/.test(await rejects(accountManager.register(`Court${suffix}`, 'abc1234'))), '8 caractères minimum');
  const name = `Cible${suffix}`;
  await accountManager.register(name, 'unBonMotDePasse', 'fox');
  console.log('✅ Mots de passe courts ou courants refusés');

  for (let i = 0; i < 10; i++) {
    assert(/incorrect/.test(await rejects(accountManager.login(name, `mauvais${i}`))), 'Les mauvais mots de passe sont refusés');
  }
  const locked = await rejects(accountManager.login(name.toLowerCase(), 'unBonMotDePasse'));
  assert(/Trop de tentatives/.test(locked || ''), 'Après 10 échecs, le compte doit être verrouillé temporairement');
  const unknownLocked = [];
  for (let i = 0; i < 11; i++) unknownLocked.push(await rejects(accountManager.login(`Personne${suffix}`, 'x')));
  assert(/Trop de tentatives/.test(unknownLocked[10]), 'Un pseudo inconnu se comporte comme un vrai (pas d\'énumération)');
  console.log('✅ Force brute sur un compte bloquée après 10 échecs');

  console.log('\n🎉 TEST « LIMITES DE CONNEXION » VALIDÉ !');
}

run().then(() => process.exit(0)).catch(err => {
  console.error('❌ Échec du test :', err);
  process.exit(1);
});
