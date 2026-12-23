// Classement global des joueurs (comptes), partagé par l'écran hôte et la manette.
// Usage : un bouton avec l'attribut data-open-leaderboard ouvre la fenêtre.
(function () {
  const SORTS = [
    { id: 'xp', label: 'Niveau' },
    { id: 'wins', label: 'Victoires' },
    { id: 'points', label: 'Points' },
    { id: 'accuracy', label: 'Précision' }
  ];

  let overlay = null;
  let currentSort = 'xp';
  let lastFocused = null;
  let requestSeq = 0;

  function escapeText(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function valueFor(player, sort) {
    if (sort === 'wins') return `${player.gamesWon} victoire${player.gamesWon > 1 ? 's' : ''}`;
    if (sort === 'points') return `${player.totalPoints.toLocaleString('fr-FR')} pts`;
    if (sort === 'accuracy') return `${player.accuracy} %`;
    return `${player.xp.toLocaleString('fr-FR')} XP`;
  }

  function buildOverlay() {
    overlay = document.createElement('div');
    overlay.className = 'modal-overlay leaderboard-overlay';
    overlay.style.display = 'none';
    overlay.innerHTML = `
      <div class="modal-card game-panel leaderboard-card" role="dialog" aria-modal="true" aria-labelledby="leaderboard-title">
        <div class="modal-header">
          <h2 id="leaderboard-title" style="font-size: 1.25rem; font-weight: 800; margin: 0;">🏆 Classement global</h2>
          <button type="button" class="modal-close-btn" data-close-leaderboard aria-label="Fermer le classement">✕</button>
        </div>
        <div class="leaderboard-tabs" role="group" aria-label="Trier le classement par">
          ${SORTS.map(s => `<button type="button" class="leaderboard-tab" data-sort="${s.id}" aria-pressed="false">${s.label}</button>`).join('')}
        </div>
        <div class="modal-content">
          <p class="leaderboard-status" aria-live="polite"></p>
          <ol class="leaderboard-global-list"></ol>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay || e.target.closest('[data-close-leaderboard]')) close();
      const tab = e.target.closest('.leaderboard-tab');
      if (tab) load(tab.dataset.sort);
      const addBtn = e.target.closest('[data-add-friend]');
      if (addBtn && window.melovixFriends) {
        const name = addBtn.dataset.addFriend;
        const status = overlay.querySelector('.leaderboard-status');
        window.melovixFriends.add(name)
          .then(() => {
            status.textContent = `${name} a été ajouté à tes amis.`;
            addBtn.textContent = '✓';
            addBtn.disabled = true;
          })
          .catch(err => { status.textContent = err.message; });
      }
    });
    overlay.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') close();
      if (e.key === 'Tab') trapFocus(e);
    });
  }

  // Garde le focus clavier à l'intérieur de la fenêtre tant qu'elle est ouverte.
  function trapFocus(e) {
    const focusables = overlay.querySelectorAll('button, a[href], [tabindex]:not([tabindex="-1"])');
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  async function load(sort) {
    currentSort = SORTS.some(s => s.id === sort) ? sort : 'xp';
    overlay.querySelectorAll('.leaderboard-tab').forEach(tab => {
      tab.setAttribute('aria-pressed', tab.dataset.sort === currentSort ? 'true' : 'false');
    });
    const status = overlay.querySelector('.leaderboard-status');
    const list = overlay.querySelector('.leaderboard-global-list');
    const seq = ++requestSeq;
    status.textContent = 'Chargement...';
    try {
      const res = await fetch(`/api/leaderboard?sort=${encodeURIComponent(currentSort)}`);
      const data = await res.json();
      if (seq !== requestSeq) return;
      const players = data.players || [];
      const canAddFriends = Boolean(window.melovixFriends && window.melovixFriends.isLoggedIn());
      status.textContent = players.length
        ? (currentSort === 'accuracy' ? 'Joueurs ayant donné au moins 20 réponses.' : '')
        : 'Aucun joueur classé pour le moment. Pour y figurer : joue une partie avec un compte et active « Apparaître dans le classement public » dans ton profil.';
      list.innerHTML = players.map(p => `
        <li class="leaderboard-global-row">
          <span class="leaderboard-global-rank" aria-label="Rang ${p.rank}">${p.rank <= 3 ? ['🥇', '🥈', '🥉'][p.rank - 1] : p.rank}</span>
          <span class="leaderboard-global-avatar" aria-hidden="true">${typeof window.renderAvatar === 'function' ? window.renderAvatar(p.avatar, 32) : ''}</span>
          <span class="leaderboard-global-name">
            <strong>${escapeText(p.username)}</strong>
            <small>Nv.${p.level} · ${escapeText(p.title)} · ${p.gamesPlayed} partie${p.gamesPlayed > 1 ? 's' : ''}</small>
          </span>
          <span class="leaderboard-global-value">${escapeText(valueFor(p, currentSort))}</span>
          ${canAddFriends ? `<button type="button" class="friends-add-btn" data-add-friend="${escapeText(p.username)}" aria-label="Ajouter ${escapeText(p.username)} à mes amis" title="Ajouter en ami">+</button>` : ''}
        </li>
      `).join('');
    } catch (err) {
      if (seq !== requestSeq) return;
      status.textContent = 'Impossible de charger le classement.';
      list.innerHTML = '';
    }
  }

  function open() {
    if (!overlay) buildOverlay();
    lastFocused = document.activeElement;
    overlay.style.display = 'flex';
    load(currentSort);
    const closeBtn = overlay.querySelector('[data-close-leaderboard]');
    if (closeBtn) closeBtn.focus();
  }

  function close() {
    if (!overlay) return;
    overlay.style.display = 'none';
    if (lastFocused && typeof lastFocused.focus === 'function') lastFocused.focus();
  }

  document.addEventListener('click', (e) => {
    const trigger = e.target.closest('[data-open-leaderboard]');
    if (trigger) {
      e.preventDefault();
      open();
    }
  });

  window.openGlobalLeaderboard = open;
})();
