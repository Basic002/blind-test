// Logique de contenu d'une manche : catégorie du morceau, propositions de réponse et libellés.
// Centralisée ici pour qu'ajouter un thème « catalogue » se limite à une entrée dans CATEGORIES.

const CATEGORIES = {
  disney: {
    field: 'disney',
    optionLabel: 'Film Disney',
    question: 'Trouve le Disney !',
    fallbacks: [
      'Le Roi Lion', 'La Reine des Neiges', 'Aladdin', 'Mulan', 'Tarzan',
      'Vaiana', 'La Belle et la Bête', 'Hercule', 'La Petite Sirène', 'Pocahontas',
      'Le Livre de la Jungle', 'Les Aristochats', 'Raiponce', 'Encanto', 'Coco',
      'Toy Story', 'Ratatouille', 'Cendrillon', 'Pinocchio', 'Zootopie'
    ]
  },
  anime: {
    field: 'anime',
    optionLabel: 'Animé',
    question: 'Trouve l\'animé !',
    fallbacks: [
      'Naruto', 'L\'Attaque des Titans', 'One Piece', 'Demon Slayer', 'Dragon Ball Z',
      'Death Note', 'Tokyo Ghoul', 'Fullmetal Alchemist', 'Hunter x Hunter', 'My Hero Academia',
      'Chainsaw Man', 'Bleach', 'Neon Genesis Evangelion', 'Sword Art Online', 'Spy x Family',
      'Fairy Tail', 'Cowboy Bebop', 'Code Geass', 'Haikyuu!!', 'JoJo\'s Bizarre Adventure'
    ]
  },
  cinema: {
    field: 'cinema',
    optionLabel: 'Film culte',
    question: 'Trouve le film !',
    fallbacks: [
      'Star Wars', 'Harry Potter', 'Le Seigneur des Anneaux', 'Gladiator', 'Inception',
      'Interstellar', 'Titanic', 'Jurassic Park', 'Pulp Fiction', 'Retour vers le Futur',
      'James Bond', 'Le Bon, la Brute et le Truand', 'Le Parrain', 'Rocky', 'Mission Impossible',
      'Indiana Jones', 'Forrest Gump', 'Top Gun', 'Pirates des Caraïbes', 'The Dark Knight (Batman)'
    ]
  },
  series: {
    field: 'series',
    optionLabel: 'Série TV',
    question: 'Trouve la série !',
    fallbacks: [
      'Game of Thrones', 'Stranger Things', 'Friends', 'Peaky Blinders', 'Breaking Bad',
      'La Casa de Papel', 'The Walking Dead', 'Prison Break', 'Narcos', 'Vikings',
      'Sherlock', 'The Crown', 'Dexter', 'Lost', 'Buffy contre les vampires',
      'Le Prince de Bel-Air', 'Desperate Housewives', 'The Big Bang Theory', 'Dr House', 'Squid Game'
    ]
  },
  gaming: {
    field: 'gaming',
    optionLabel: 'Jeu Vidéo',
    question: 'Trouve le jeu vidéo !',
    fallbacks: [
      'The Legend of Zelda', 'Super Mario', 'The Elder Scrolls V: Skyrim', 'Minecraft', 'The Witcher 3',
      'Pokémon', 'Grand Theft Auto (GTA)', 'Final Fantasy', 'Halo', 'League of Legends',
      'DOOM', 'Cyberpunk 2077', 'Dark Souls', 'Elden Ring', 'Assassin\'s Creed',
      'God of War', 'Undertale', 'Sonic the Hedgehog', 'Street Fighter', 'Tetris'
    ]
  }
};

const CATEGORY_IDS = Object.keys(CATEGORIES);

// Niveaux de difficulté :
// - facile : 3 propositions, leurres au hasard, points réduits
// - normal : 4 propositions, leurres au hasard
// - difficile : 4 propositions, leurres proches (même artiste/compositeur), artiste masqué
//   sur les thèmes musicaux, points majorés
const DIFFICULTIES = {
  easy: { label: 'Facile', distractors: 2, similar: false, hideArtist: false, pointsMultiplier: 0.8 },
  normal: { label: 'Normal', distractors: 3, similar: false, hideArtist: false, pointsMultiplier: 1 },
  hard: { label: 'Difficile', distractors: 3, similar: true, hideArtist: true, pointsMultiplier: 1.25 }
};

function getDifficulty(id) {
  // Object.hasOwn : « constructor » ou « __proto__ » ne sont pas des difficultés.
  return Object.hasOwn(DIFFICULTIES, String(id)) ? DIFFICULTIES[id] : DIFFICULTIES.normal;
}

const sameArtist = (a, b) => Boolean(a.artist && b.artist && a.artist.toLowerCase() === b.artist.toLowerCase());

// En difficile, les morceaux du même artiste passent en tête des leurres possibles.
function orderCandidates(track, pool, similar) {
  const shuffled = shuffleArray(pool);
  if (!similar) return shuffled;
  return [
    ...shuffled.filter(t => sameArtist(t, track)),
    ...shuffled.filter(t => !sameArtist(t, track))
  ];
}
const MUSIC_QUESTION = 'Trouve le morceau !';

function shuffleArray(array) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// Catégorie d'un morceau (disney, anime…) ou null pour un morceau « musique » classique.
function getTrackCategory(track, themeId) {
  for (const id of CATEGORY_IDS) {
    const flag = `is${id.charAt(0).toUpperCase()}${id.slice(1)}`;
    if (track[flag] && track[CATEGORIES[id].field]) return id;
  }
  if (CATEGORIES[themeId] && track[CATEGORIES[themeId].field]) return themeId;
  return null;
}

// Drapeaux isDisney/isAnime/… attendus par les clients.
function getCategoryFlags(category) {
  return {
    isDisney: category === 'disney',
    isAnime: category === 'anime',
    isCinema: category === 'cinema',
    isSeries: category === 'series',
    isGaming: category === 'gaming'
  };
}

function getQuestionLabel(category) {
  return category ? CATEGORIES[category].question : MUSIC_QUESTION;
}

// Construit les propositions (bonne réponse + leurres), mélangées.
function buildRoundOptions(track, pool, category, difficultyId = 'normal') {
  const difficulty = getDifficulty(difficultyId);
  const distractorCount = difficulty.distractors;
  const candidates = orderCandidates(track, pool, difficulty.similar);

  if (category) {
    const { field, optionLabel, fallbacks } = CATEGORIES[category];
    const chosen = new Set([track[field].toLowerCase()]);
    const distractors = [];

    for (const t of candidates) {
      if (distractors.length >= distractorCount) break;
      const value = t[field];
      if (value && !chosen.has(value.toLowerCase())) {
        chosen.add(value.toLowerCase());
        distractors.push({ id: t.id, title: value });
      }
    }

    for (const fallback of fallbacks) {
      if (distractors.length >= distractorCount) break;
      if (!chosen.has(fallback.toLowerCase())) {
        chosen.add(fallback.toLowerCase());
        distractors.push({ id: `fb_${category}_${distractors.length}`, title: fallback });
      }
    }

    return shuffleArray([
      { id: track.id, title: track[field], artist: optionLabel },
      ...distractors.map(d => ({ id: d.id, title: d.title, artist: optionLabel }))
    ]);
  }

  const keyOf = t => `${(t.title || '').toLowerCase()}:::${(t.artist || '').toLowerCase()}`;
  const chosenKeys = new Set([keyOf(track)]);
  const distractors = [];

  for (const t of candidates) {
    if (distractors.length >= distractorCount) break;
    if (t.id === track.id) continue;
    const key = keyOf(t);
    if (!chosenKeys.has(key)) {
      chosenKeys.add(key);
      distractors.push(t);
    }
  }

  // En difficile, l'artiste n'est pas affiché : il faut reconnaître le titre lui-même.
  const artistOf = t => (difficulty.hideArtist ? null : t.artist);
  return shuffleArray([
    { id: track.id, title: track.title, artist: artistOf(track) },
    ...distractors.map(d => ({ id: d.id, title: d.title, artist: artistOf(d) }))
  ]);
}

module.exports = {
  CATEGORIES,
  DIFFICULTIES,
  getDifficulty,
  shuffleArray,
  getTrackCategory,
  getCategoryFlags,
  getQuestionLabel,
  buildRoundOptions
};
