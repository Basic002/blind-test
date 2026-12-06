// Mode sans écran hôte (manette) : création du salon depuis le téléphone, panneau du chef de salon
// (réglages, lancement, pause, rejouer) et lecture de l'extrait directement sur les téléphones.
// Chargé après player.js : utilise socket, currentUser, authToken, selectedAvatar, showToast, vibrate, escapeHtml.
(function () {
  const SILENT_AUDIO = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
  const SOUND_KEY = 'melovix_hostless_sound';
  const MODES = [
    { id: 'classic', label: 'Classique' },
    { id: 'survival', label: 'Survie' },
    { id: 'teams', label: 'Équipes' }
  ];
  const DIFFICULTIES = [
    { id: 'easy', label: 'Facile (3 choix)' },
    { id: 'normal', label: 'Normal (4 choix)' },
    { id: 'hard', label: 'Difficile' }
  ];

  const state = {
    active: false,
    roomCode: null,
    leaderId: null,
    themes: [],
    themeId: 'disney',
    settings: null,
    joinUrl: null,
    qrDataUrl: null,
    players: [],
    paused: false,
    inGame: false
  };

  const audio = new Audio();
  audio.preload = 'auto';
  let nextAudio = null;
  let soundOn = localStorage.getItem(SOUND_KEY) !== 'false';

  const panel = document.getElementById('hostless-panel');
  const createBtn = document.getElementById('btn-create-hostless');
  const restartBtn = document.getElementById('btn-hostless-restart');
  const gameoverHint = document.getElementById('gameover-hint');
  let pauseBtn = null;

  const isLeader = () => state.active && state.leaderId === socket.id;

  window.melovixHostless = {
    isActive: () => state.active,
    isLeader
  };

  // ----- Audio sur le téléphone -----
  // Les navigateurs mobiles n'autorisent le son qu'après un geste : on "débloque" l'élément audio
  // lors du clic sur Créer / Rejoindre.
  function unlockAudio() {
    audio.src = SILENT_AUDIO;
    audio.play().catch(() => {});
  }

  function playTrack(url, fallback) {
    if (!soundOn || !url) return;
    if (nextAudio && nextAudio.dataset.src === url) {
      audio.src = nextAudio.src;
    } else {
      audio.src = url;
    }
    audio.onerror = () => {
      if (fallback && audio.src !== fallback) audio.src = fallback;
    };
    audio.currentTime = 0;
    audio.play().catch(() => {
      showToast('music', 'Touchez l\'écran', 'pour activer la musique sur ce téléphone');
      document.addEventListener('pointerdown', () => audio.play().catch(() => {}), { once: true });
    });
  }

  function preloadTrack(url) {
    if (!url) return;
    nextAudio = new Audio();
    nextAudio.preload = 'auto';
    nextAudio.dataset.src = url;
    nextAudio.src = url;
  }

  function stopAudio() {
    audio.pause();
  }

  // ----- Panneau de la salle d'attente -----
  function optionList(items, selected) {
    return items.map(i => `<option value="${escapeHtml(String(i.id))}" ${String(i.id) === String(selected) ? 'selected' : ''}>${escapeHtml(i.label)}</option>`).join('');
  }

  function renderPanel() {
    if (!panel) return;
    if (!state.active) {
      panel.style.display = 'none';
      panel.innerHTML = '';
      return;
    }
    const leader = state.players.find(p => p.id === state.leaderId);
    const s = state.settings || {};
    const playersHtml = state.players.map(p => `
      <li class="${p.connected ? '' : 'is-away'}">
        ${p.id === state.leaderId ? '<span aria-hidden="true">👑</span>' : ''}
        <span>${escapeHtml(p.nickname)}${p.id === socket.id ? ' (toi)' : ''}</span>
        ${p.connected ? '' : '<small>(déconnecté)</small>'}
      </li>
    `).join('');

    const invite = `
      <div class="hostless-invite">
        <div class="hostless-code-label">Code du salon</div>
        <div class="hostless-code">${escapeHtml(state.roomCode || '')}</div>
        ${state.qrDataUrl && isLeader() ? `<img class="hostless-qr" src="${state.qrDataUrl}" alt="QR code pour rejoindre le salon ${escapeHtml(state.roomCode || '')}">` : ''}
        <p class="hostless-invite-hint">Tes amis ouvrent Melovix sur leur téléphone et entrent ce code${state.qrDataUrl && isLeader() ? ' (ou scannent le QR code)' : ''}.</p>
      </div>
    `;

    const leaderControls = isLeader() ? `
      <div class="hostless-settings">
        <label>Thème
          <select data-setting="themeId">${optionList(state.themes.filter(t => t.id !== 'custom').map(t => ({ id: t.id, label: t.name })), state.themeId)}</select>
        </label>
        <label>Mode
          <select data-setting="gameMode">${optionList(MODES, s.gameMode || 'classic')}</select>
        </label>
        <label>Manches
          <select data-setting="totalRounds">${optionList([5, 10, 15, 20].map(n => ({ id: n, label: `${n} manches` })), s.totalRounds || 10)}</select>
        </label>
        <label>Chrono
          <select data-setting="roundDuration">${optionList([10, 15, 20, 25, 30].map(n => ({ id: n, label: `${n} secondes` })), s.roundDuration || 25)}</select>
        </label>
        <label>Difficulté
          <select data-setting="difficulty">${optionList(DIFFICULTIES, s.difficulty || 'normal')}</select>
        </label>
      </div>
      <button type="button" class="btn btn-primary hostless-start" data-hostless-start>▶ Lancer la partie</button>
    ` : `<p class="hostless-wait">${leader ? `En attente du lancement par <strong>${escapeHtml(leader.nickname)}</strong>...` : 'En attente du chef de salon...'}</p>`;

    panel.innerHTML = `
      <div class="hostless-badge">📱 Partie sans écran${isLeader() ? ' · tu es chef de salon' : ''}</div>
      ${invite}
      <div class="hostless-players">
        <div class="hostless-players-title">${state.players.length} joueur${state.players.length > 1 ? 's' : ''}</div>
        <ul>${playersHtml}</ul>
      </div>
      ${leaderControls}
      <label class="hostless-sound">
        <input type="checkbox" data-hostless-sound ${soundOn ? 'checked' : ''}>
        Jouer la musique sur ce téléphone
      </label>
    `;
    panel.style.display = 'block';
  }

  if (panel) {
    panel.addEventListener('change', (e) => {
      const select = e.target.closest('[data-setting]');
      if (select && isLeader()) {
        const key = select.dataset.setting;
        const value = ['totalRounds', 'roundDuration'].includes(key) ? Number(select.value) : select.value;
        if (key === 'themeId') state.themeId = value;
        socket.emit('update_settings', { [key]: value });
      }
      if (e.target.matches('[data-hostless-sound]')) {
        soundOn = e.target.checked;
        localStorage.setItem(SOUND_KEY, soundOn ? 'true' : 'false');
        if (soundOn) unlockAudio(); else stopAudio();
      }
    });
    panel.addEventListener('click', (e) => {
      const start = e.target.closest('[data-hostless-start]');
      if (start && isLeader()) {
        unlockAudio();
        start.disabled = true;
        start.textContent = 'Chargement des extraits...';
        socket.emit('start_game');
      }
    });
  }

  // ----- Contrôles du chef pendant la partie -----
  function ensurePauseButton() {
    if (pauseBtn) return;
    pauseBtn = document.createElement('button');
    pauseBtn.type = 'button';
    pauseBtn.className = 'host-pause-btn leader-pause-btn';
    pauseBtn.style.display = 'none';
    pauseBtn.addEventListener('click', () => socket.emit(state.paused ? 'resume_game' : 'pause_game'));
    document.body.appendChild(pauseBtn);
  }

  function updateLeaderControls() {
    ensurePauseButton();
    const showPause = isLeader() && state.inGame;
    pauseBtn.style.display = showPause ? 'inline-flex' : 'none';
    pauseBtn.innerHTML = state.paused ? '<span aria-hidden="true">▶</span> Reprendre' : '<span aria-hidden="true">⏸</span> Pause';
    pauseBtn.setAttribute('aria-label', state.paused ? 'Reprendre la partie' : 'Mettre la partie en pause');
    // Au-dessus du voile de pause pour pouvoir reprendre.
    pauseBtn.style.zIndex = state.paused ? '1100' : '';
    if (restartBtn) restartBtn.style.display = isLeader() ? 'block' : 'none';
    if (gameoverHint) {
      gameoverHint.textContent = state.active
        ? (isLeader() ? 'Bravo à tous ! Tu peux relancer une partie.' : 'Bravo à tous ! Le chef de salon peut relancer une partie.')
        : 'Regardez le podium sur le grand écran !';
    }
    const soundboardBtn = document.getElementById('btn-open-soundboard');
    // La boîte à sons joue sur l'écran hôte : inutile sans écran.
    if (soundboardBtn) soundboardBtn.style.display = state.active ? 'none' : '';
  }

  function applyRoomInfo(data) {
    state.active = Boolean(data.hostless);
    if (!state.active) {
      renderPanel();
      updateLeaderControls();
      return;
    }
    state.roomCode = data.roomCode;
    state.leaderId = data.leaderId;
    state.themes = data.themes || state.themes;
    state.themeId = data.themeId || state.themeId;
    state.settings = data.settings || state.settings;
    state.joinUrl = data.joinUrl || state.joinUrl;
    if (data.qrDataUrl) state.qrDataUrl = data.qrDataUrl;
    state.paused = Boolean(data.paused);
    state.inGame = data.status && data.status !== 'lobby' && data.status !== 'game_over';
    if (typeof setWaitingMessage === 'function') setWaitingMessage(Boolean(data.joinedMidGame));
    renderPanel();
    updateLeaderControls();
  }

  function resetState() {
    Object.assign(state, { active: false, roomCode: null, leaderId: null, players: [], qrDataUrl: null, paused: false, inGame: false });
    stopAudio();
    renderPanel();
    updateLeaderControls();
  }

  // ----- Événements -----
  if (createBtn) {
    createBtn.addEventListener('click', () => {
      const nickname = currentUser ? currentUser.username : document.getElementById('input-nickname').value.trim();
      const avatar = currentUser ? currentUser.avatar : selectedAvatar;
      if (!nickname || nickname.length < 2 || nickname.length > 16) {
        showToast('bolt', 'Pseudo invalide', 'Choisis un pseudo de 2 à 16 caractères pour créer la partie !');
        vibrate(30);
        return;
      }
      unlockAudio();
      if (typeof getMobileAudioCtx === 'function') getMobileAudioCtx();
      createBtn.disabled = true;
      socket.emit('create_room_hostless', { nickname, avatar, token: currentUser ? authToken : null, deviceId: getDeviceId() });
    });
  }

  if (restartBtn) {
    restartBtn.addEventListener('click', () => {
      if (isLeader()) socket.emit('restart_to_lobby');
    });
  }

  socket.on('join_success', (data) => {
    if (createBtn) createBtn.disabled = false;
    applyRoomInfo(data);
    if (data.hostless && data.qrDataUrl) {
      showToast('party', 'Salon créé !', `Code ${data.roomCode} : invite tes amis`);
    }
  });
  socket.on('rejoin_success', (data) => {
    applyRoomInfo(data);
    if (state.active && data.roundData && data.roundData.audioPreview && !data.paused) {
      playTrack(data.roundData.audioPreview, data.roundData.fallbackPreview);
    }
  });
  socket.on('join_error', () => { if (createBtn) createBtn.disabled = false; });

  socket.on('room_players', (data) => {
    if (!state.active) return;
    const wasLeader = isLeader();
    state.leaderId = data.leaderId;
    state.players = data.players || [];
    if (!wasLeader && isLeader()) {
      showToast('star', 'Tu es chef de salon', 'Tu peux régler et lancer la partie');
    }
    renderPanel();
    updateLeaderControls();
  });

  socket.on('settings_updated', (data) => {
    if (!state.active) return;
    state.settings = data.settings || state.settings;
    if (data.themeId) state.themeId = data.themeId;
    renderPanel();
  });

  socket.on('game_start_error', (data) => {
    if (!state.active) return;
    showToast('bolt', 'Impossible de lancer', (data && data.message) || 'Réessaie dans un instant');
    renderPanel();
  });

  socket.on('game_countdown', () => {
    if (!state.active) return;
    state.inGame = true;
    updateLeaderControls();
  });

  socket.on('round_start_player', (data) => {
    if (!state.active) return;
    state.inGame = true;
    state.paused = false;
    updateLeaderControls();
    playTrack(data.audioPreview, data.fallbackPreview);
  });

  socket.on('round_ended_player', (data) => {
    if (!state.active) return;
    preloadTrack(data.nextAudioPreview);
  });

  socket.on('game_paused', () => {
    if (!state.active) return;
    state.paused = true;
    audio.pause();
    updateLeaderControls();
  });

  socket.on('game_resumed', () => {
    if (!state.active) return;
    state.paused = false;
    if (soundOn && audio.src && audio.src !== SILENT_AUDIO) audio.play().catch(() => {});
    updateLeaderControls();
  });

  socket.on('game_over_player', () => {
    if (!state.active) return;
    state.inGame = false;
    state.paused = false;
    updateLeaderControls();
    // La musique se termine en douceur.
    const fade = setInterval(() => {
      audio.volume = Math.max(0, audio.volume - 0.1);
      if (audio.volume <= 0) {
        clearInterval(fade);
        stopAudio();
        audio.volume = 1;
      }
    }, 200);
  });

  socket.on('back_to_lobby', () => {
    if (!state.active) return;
    state.inGame = false;
    state.paused = false;
    stopAudio();
    setWaitingMessage(false);
    renderPanel();
    updateLeaderControls();
  });

  socket.on('room_closed', resetState);
  socket.on('kicked', resetState);
  socket.on('rejoin_failed', resetState);
})();
