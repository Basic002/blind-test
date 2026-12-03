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
function buildRoundOptions(track, pool, category) {
  const distractorCount = 3;

  if (category) {
    const { field, optionLabel, fallbacks } = CATEGORIES[category];
    const chosen = new Set([track[field].toLowerCase()]);
    const distractors = [];

    for (const t of shuffleArray(pool)) {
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

  for (const t of shuffleArray(pool)) {
    if (distractors.length >= distractorCount) break;
    if (t.id === track.id) continue;
    const key = keyOf(t);
    if (!chosenKeys.has(key)) {
      chosenKeys.add(key);
      distractors.push(t);
    }
  }

  return shuffleArray([
    { id: track.id, title: track.title, artist: track.artist },
    ...distractors.map(d => ({ id: d.id, title: d.title, artist: d.artist }))
  ]);
}

module.exports = {
  CATEGORIES,
  shuffleArray,
  getTrackCategory,
  getCategoryFlags,
  getQuestionLabel,
  buildRoundOptions
};
