// Mode présentateur : une voix de synthèse (navigateur, sans service externe) annonce
// les manches, les réponses, le meneur et le vainqueur sur l'écran hôte.
// Chargé après host.js : utilise `socket`, `audioPlayer` et `volumeSlider`.
(function () {
  const STORAGE_KEY = 'blindtest_presenter_enabled';
  const supported = 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
  let enabled = supported && localStorage.getItem(STORAGE_KEY) === 'true';
  let voice = null;
  let speaking = 0;

  const button = document.getElementById('presenter-toggle-btn');

  function pickVoice() {
    if (!supported) return;
    const voices = window.speechSynthesis.getVoices();
    voice = voices.find(v => /^fr(-|_)FR/i.test(v.lang) && /google|natural|online/i.test(v.name))
      || voices.find(v => /^fr(-|_)FR/i.test(v.lang))
      || voices.find(v => /^fr/i.test(v.lang))
      || null;
  }

  function updateButton() {
    if (!button) return;
    if (!supported) {
      button.disabled = true;
      button.title = 'La synthèse vocale n\'est pas disponible dans ce navigateur';
    }
    button.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    const text = button.querySelector('[data-presenter-text]');
    if (text) text.textContent = enabled ? 'Présentateur ON' : 'Présentateur OFF';
    button.style.opacity = enabled ? '1' : '0.6';
  }

  function musicVolume() {
    return volumeSlider ? parseFloat(volumeSlider.value) : 0.8;
  }

  // La musique est baissée pendant que le présentateur parle.
  function duck(on) {
    if (typeof audioPlayer === 'undefined' || !audioPlayer) return;
    audioPlayer.volume = on ? Math.min(musicVolume(), musicVolume() * 0.3) : musicVolume();
  }

  function speak(text, { interrupt = false } = {}) {
    if (!enabled || !supported || !text) return;
    if (interrupt) window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'fr-FR';
    if (voice) utterance.voice = voice;
    utterance.rate = 1.05;
    utterance.pitch = 1;
    utterance.onstart = () => { speaking += 1; duck(true); };
    const done = () => {
      speaking = Math.max(0, speaking - 1);
      if (speaking === 0) duck(false);
    };
    utterance.onend = done;
    utterance.onerror = done;
    window.speechSynthesis.speak(utterance);
  }

  function formatPoints(n) {
    return `${Number(n || 0).toLocaleString('fr-FR')} point${n > 1 ? 's' : ''}`;
  }

  // Bonne réponse telle qu'elle était demandée aux joueurs.
  function answerOf(track) {
    if (!track) return '';
    if (track.isDisney && track.disney) return `le Disney ${track.disney}`;
    if (track.isAnime && track.anime) return `l'animé ${track.anime}`;
    if (track.isCinema && track.cinema) return `le film ${track.cinema}`;
    if (track.isSeries && track.series) return `la série ${track.series}`;
    if (track.isGaming && track.gaming) return `le jeu ${track.gaming}`;
    return track.artist ? `${track.title}, de ${track.artist}` : track.title;
  }

  const OPENERS = ['C\'était', 'La réponse était', 'Il fallait trouver'];
  const pick = list => list[Math.floor(Math.random() * list.length)];

  socket.on('game_countdown', () => {
    speak('Bienvenue sur Melovix ! Tout le monde est prêt ? C\'est parti !', { interrupt: true });
  });

  socket.on('round_start_host', (data) => {
    const isLast = data.roundIndex === data.totalRounds && data.totalRounds > 1;
    const intro = isLast ? 'Dernière manche !' : `Manche ${data.roundIndex} sur ${data.totalRounds}.`;
    // En Mix Surprise, le thème change à chaque manche : on l'annonce.
    const isMix = typeof selectedThemeId !== 'undefined' && selectedThemeId === 'mix';
    const theme = isMix && data.themeLabel ? ` Thème : ${data.themeLabel}.` : '';
    speak(intro + theme, { interrupt: true });
  });

  socket.on('round_ended_host', (data) => {
    const parts = [`${pick(OPENERS)} ${answerOf(data.track)}.`];
    const stats = data.roundStats;
    if (stats) {
      if (stats.answeredCount === 0) {
        parts.push('Personne n\'a répondu !');
      } else if (stats.correctCount === 0) {
        parts.push('Personne n\'a trouvé !');
      } else if (stats.fastest) {
        parts.push(stats.correctCount === 1
          ? `Une seule bonne réponse : bravo ${stats.fastest.nickname} !`
          : `${stats.correctCount} bonnes réponses. La plus rapide : celle de ${stats.fastest.nickname}.`);
      }
    }
    if (data.gameMode === 'teams' && Array.isArray(data.teamScores) && data.teamScores.length > 0) {
      parts.push(`L'${data.teamScores[0].name.toLowerCase()} est en tête.`);
    } else if (data.gameMode === 'survival' && data.isBattleRoyaleOver) {
      parts.push('Il ne reste qu\'un survivant !');
    } else if (Array.isArray(data.leaderboard) && data.leaderboard.length > 1 && data.roundIndex < data.totalRounds) {
      const [first] = data.leaderboard;
      if (first.score > 0) parts.push(`${first.nickname} mène avec ${formatPoints(first.score)}.`);
    }
    speak(parts.join(' '), { interrupt: true });
  });

  socket.on('game_over_host', (data) => {
    let text;
    if (data.gameMode === 'teams' && data.winningTeam) {
      text = `Fin de la partie ! Victoire de l'${data.winningTeam.name.toLowerCase()} avec ${formatPoints(data.winningTeam.score)} !`;
    } else if (Array.isArray(data.podium) && data.podium.length > 0 && data.podium[0].score === 0) {
      text = 'Fin de la partie ! Personne n\'a marqué de points cette fois-ci.';
    } else if (Array.isArray(data.podium) && data.podium.length > 0) {
      const winner = data.podium[0];
      text = `Fin de la partie ! ${winner.nickname} remporte la victoire avec ${formatPoints(winner.score)} !`;
      if (data.podium[1]) text += ` ${data.podium[1].nickname} termine deuxième.`;
    } else {
      text = 'Fin de la partie !';
    }
    speak(`${text} Bravo à tous !`, { interrupt: true });
  });

  socket.on('game_paused', () => speak('La partie est en pause.', { interrupt: true }));
  socket.on('game_resumed', () => speak('On reprend !', { interrupt: true }));
  socket.on('back_to_lobby', () => { if (supported) window.speechSynthesis.cancel(); duck(false); });

  if (button) {
    button.addEventListener('click', () => {
      if (!supported) return;
      enabled = !enabled;
      localStorage.setItem(STORAGE_KEY, enabled ? 'true' : 'false');
      updateButton();
      if (enabled) {
        speak('Le présentateur est prêt !', { interrupt: true });
      } else {
        window.speechSynthesis.cancel();
        duck(false);
      }
    });
  }

  if (supported) {
    pickVoice();
    window.speechSynthesis.addEventListener('voiceschanged', pickVoice);
  }
  updateButton();
})();
