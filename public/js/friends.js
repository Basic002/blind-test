// Amis & rivaux (comptes connectés uniquement), sur la manette.
// Un bouton avec l'attribut data-open-friends ouvre la fenêtre.
(function () {
  let overlay = null;
  let lastFocused = null;

  function getToken() {
    return localStorage.getItem('blindtest_token');
  }

  function escapeText(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  async function api(method, url, body) {
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${getToken() || ''}`,
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Action impossible.');
    return data;
  }

  function buildOverlay() {
    overlay = document.createElement('div');
    overlay.className = 'modal-overlay friends-overlay';
    overlay.style.display = 'none';
    overlay.innerHTML = `
      <div class="modal-card game-panel leaderboard-card" role="dialog" aria-modal="true" aria-labelledby="friends-title">
        <div class="modal-header">
          <h2 id="friends-title" style="font-size: 1.25rem; font-weight: 800; margin: 0;">👥 Amis & rivaux</h2>
          <button type="button" class="modal-close-btn" data-close-friends aria-label="Fermer">✕</button>
        </div>
        <form class="friends-add-form">
          <label for="friends-add-input" class="visually-hidden">Pseudo du joueur à ajouter</label>
          <input id="friends-add-input" class="form-input" type="text" maxlength="16" autocomplete="off" placeholder="Pseudo d'un joueur...">
          <button type="submit" class="btn btn-primary">Ajouter</button>
        </form>
        <div class="modal-content">
          <p class="friends-rival" aria-live="polite"></p>
          <p class="leaderboard-status" aria-live="polite"></p>
          <ol class="leaderboard-global-list friends-list"></ol>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay || e.target.closest('[data-close-friends]')) close();
      const removeBtn = e.target.closest('[data-remove-friend]');
      if (removeBtn) removeFriend(removeBtn.dataset.removeFriend, removeBtn.dataset.name);
    });
    overlay.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') close();
      if (e.key === 'Tab') trapFocus(e);
    });
    overlay.querySelector('.friends-add-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = overlay.querySelector('#friends-add-input');
      const name = input.value.trim();
      if (!name) return;
      try {
        const data = await api('POST', '/api/friends', { username: name });
        render(data);
        input.value = '';
        const added = (data.friends || []).find(f => f.username.toLowerCase() === name.toLowerCase());
        setStatus(`${added ? added.username : name} a été ajouté à tes amis.`);
      } catch (err) {
        setStatus(err.message);
      }
    });
  }

  function trapFocus(e) {
    const focusables = overlay.querySelectorAll('button, input, [tabindex]:not([tabindex="-1"])');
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

  function setStatus(text) {
    overlay.querySelector('.leaderboard-status').textContent = text;
  }

  function render(data) {
    const rivalEl = overlay.querySelector('.friends-rival');
    const list = overlay.querySelector('.friends-list');
    const friends = data.friends || [];

    if (data.rival) {
      const gap = data.rival.xpGap.toLocaleString('fr-FR');
      rivalEl.innerHTML = data.rival.ahead
        ? `⚔️ Ton rival : <strong>${escapeText(data.rival.username)}</strong>, ${gap} XP devant toi. Rattrape-le !`
        : `👑 Tu mènes ! <strong>${escapeText(data.rival.username)}</strong> te talonne à ${gap} XP.`;
    } else {
      rivalEl.textContent = 'Ajoute des amis pour te mesurer à eux et découvrir ton rival.';
    }

    list.innerHTML = friends.map(f => f.isPending ? `
      <li class="leaderboard-global-row">
        <span class="leaderboard-global-rank" aria-label="Non classé">–</span>
        <span class="leaderboard-global-avatar" aria-hidden="true">${typeof window.renderAvatar === 'function' ? window.renderAvatar(f.avatar, 32) : ''}</span>
        <span class="leaderboard-global-name">
          <strong>${escapeText(f.username)}</strong>
          <small>Ses scores s'afficheront quand ce joueur t'ajoutera aussi</small>
        </span>
        <button type="button" class="friends-remove-btn" data-remove-friend="${escapeText(f.id)}" data-name="${escapeText(f.username)}" aria-label="Retirer ${escapeText(f.username)} de mes amis">✕</button>
      </li>
    ` : `
      <li class="leaderboard-global-row ${f.isMe ? 'is-me' : ''}">
        <span class="leaderboard-global-rank" aria-label="Rang ${f.rank}">${f.rank}</span>
        <span class="leaderboard-global-avatar" aria-hidden="true">${typeof window.renderAvatar === 'function' ? window.renderAvatar(f.avatar, 32) : ''}</span>
        <span class="leaderboard-global-name">
          <strong>${escapeText(f.username)}${f.isMe ? ' (toi)' : ''}${f.isMutual ? ' <span class="friends-mutual" title="Vous vous suivez mutuellement">🤝</span>' : ''}</strong>
          <small>Nv.${f.level} · ${f.gamesWon} victoire${f.gamesWon > 1 ? 's' : ''} · ${f.accuracy} % de précision</small>
        </span>
        <span class="leaderboard-global-value">${f.xp.toLocaleString('fr-FR')} XP</span>
        ${f.isMe ? '' : `<button type="button" class="friends-remove-btn" data-remove-friend="${escapeText(f.id)}" data-name="${escapeText(f.username)}" aria-label="Retirer ${escapeText(f.username)} de mes amis">✕</button>`}
      </li>
    `).join('');
  }

  async function load() {
    setStatus('Chargement...');
    try {
      render(await api('GET', '/api/friends'));
      setStatus('');
    } catch (err) {
      setStatus(err.message);
    }
  }

  async function removeFriend(friendId, name) {
    try {
      render(await api('DELETE', `/api/friends/${encodeURIComponent(friendId)}`));
      setStatus(`${name} a été retiré de tes amis.`);
    } catch (err) {
      setStatus(err.message);
    }
  }

  function open() {
    if (!getToken()) return;
    if (!overlay) buildOverlay();
    lastFocused = document.activeElement;
    overlay.style.display = 'flex';
    load();
    overlay.querySelector('#friends-add-input').focus();
  }

  function close() {
    if (!overlay) return;
    overlay.style.display = 'none';
    if (lastFocused && typeof lastFocused.focus === 'function') lastFocused.focus();
  }

  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-open-friends]')) {
      e.preventDefault();
      open();
    }
  });

  // Ajout rapide depuis un autre écran (ex : le classement global).
  window.melovixFriends = {
    isLoggedIn: () => Boolean(getToken()),
    add: (username) => api('POST', '/api/friends', { username }),
    open
  };
})();
