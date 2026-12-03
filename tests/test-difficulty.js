// Vérifie les niveaux de difficulté : nombre de propositions, leurres proches, artiste masqué.
const { buildRoundOptions, getDifficulty } = require('../src/services/gameContent');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function run() {
  console.log('--- TEST DES NIVEAUX DE DIFFICULTÉ ---');

  const musicPool = [
    { id: '1', title: 'Titre A', artist: 'Artiste X' },
    { id: '2', title: 'Titre B', artist: 'Artiste X' },
    { id: '3', title: 'Titre C', artist: 'Artiste X' },
    { id: '4', title: 'Titre D', artist: 'Artiste X' },
    ...Array.from({ length: 20 }, (_, i) => ({ id: `o${i}`, title: `Autre ${i}`, artist: `Autre artiste ${i}` }))
  ];
  const track = musicPool[0];

  const easy = buildRoundOptions(track, musicPool, null, 'easy');
  assert(easy.length === 3, `Facile : 3 propositions attendues, reçu ${easy.length}`);
  assert(easy.some(o => o.id === track.id), 'Facile : la bonne réponse doit être proposée');
  console.log('✅ Facile : 3 propositions dont la bonne réponse');

  const normal = buildRoundOptions(track, musicPool, null, 'normal');
  assert(normal.length === 4, `Normal : 4 propositions attendues, reçu ${normal.length}`);
  assert(normal.every(o => o.artist), 'Normal : l\'artiste doit être affiché');
  console.log('✅ Normal : 4 propositions avec artiste');

  for (let i = 0; i < 20; i++) {
    const hard = buildRoundOptions(track, musicPool, null, 'hard');
    assert(hard.length === 4, 'Difficile : 4 propositions attendues');
    assert(hard.every(o => o.artist === null), 'Difficile : l\'artiste doit être masqué');
    const ids = hard.map(o => o.id).sort();
    assert(JSON.stringify(ids) === JSON.stringify(['1', '2', '3', '4']), 'Difficile : les leurres doivent venir du même artiste');
  }
  console.log('✅ Difficile : leurres du même artiste, artiste masqué');

  const disneyPool = [
    { id: 'd1', disney: 'Aladdin', title: 'Ce rêve bleu', artist: 'Alan Menken', isDisney: true },
    { id: 'd2', disney: 'La Petite Sirène', title: 'Sous l\'océan', artist: 'Alan Menken', isDisney: true },
    { id: 'd3', disney: 'Hercule', title: 'De zéro en héros', artist: 'Alan Menken', isDisney: true },
    { id: 'd4', disney: 'Pocahontas', title: 'L\'air du vent', artist: 'Alan Menken', isDisney: true },
    ...Array.from({ length: 10 }, (_, i) => ({ id: `x${i}`, disney: `Film ${i}`, title: `Chanson ${i}`, artist: `Autre ${i}`, isDisney: true }))
  ];
  const hardDisney = buildRoundOptions(disneyPool[0], disneyPool, 'disney', 'hard');
  const disneyTitles = hardDisney.map(o => o.title).sort();
  assert(JSON.stringify(disneyTitles) === JSON.stringify(['Aladdin', 'Hercule', 'La Petite Sirène', 'Pocahontas']), 'Difficile Disney : leurres du même compositeur attendus');
  assert(hardDisney.every(o => o.artist === 'Film Disney'), 'Disney : le libellé de catégorie reste affiché');
  console.log('✅ Difficile Disney : films du même compositeur proposés');

  assert(getDifficulty('inconnu').label === 'Normal', 'Une difficulté inconnue doit retomber sur Normal');
  assert(getDifficulty('hard').pointsMultiplier > getDifficulty('easy').pointsMultiplier, 'Le difficile doit rapporter plus que le facile');
  console.log('✅ Multiplicateurs de points et valeur par défaut');

  console.log('\n🎉 TOUS LES TESTS DE DIFFICULTÉ SONT VALIDÉS !');
}

try {
  run();
  process.exit(0);
} catch (err) {
  console.error('❌ Échec du test :', err);
  process.exit(1);
}
