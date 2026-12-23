// Sécurité du compte sur la manette : code de secours, changement et réinitialisation du
// mot de passe, suppression du compte. Utilise les globales de player.js (authToken,
// currentUser, applyUserState, showToast, closeProfileModal).
(function () {
  const CLOSE_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';

  const PANELS = {
    recovery: {
      title: 'Ton code de secours',
      html: `
        <p class="account-help">Ce code te permet de récupérer ton compte si tu oublies ton mot de passe. Il ne sera <strong>plus jamais affiché</strong> : note-le ou fais une capture d'écran, et garde-le pour toi.</p>
        <div id="account-recovery-code" class="account-recovery-code" aria-live="polite"></div>
        <button type="button" id="account-copy-code" class="btn btn-secondary account-btn">Copier le code</button>
        <button type="button" data-account-close class="btn btn-primary account-btn">J'ai noté mon code</button>`
    },
    password: {
      title: 'Changer le mot de passe',
      html: `
        <label class="account-label" for="account-current-pw">Mot de passe actuel</label>
        <input type="password" id="account-current-pw" class="form-input" autocomplete="current-password">
        <label class="account-label" for="account-new-pw">Nouveau mot de passe (8 caractères min.)</label>
        <input type="password" id="account-new-pw" class="form-input" autocomplete="new-password">
        <label class="account-label" for="account-new-pw2">Confirme le nouveau mot de passe</label>
        <input type="password" id="account-new-pw2" class="form-input" autocomplete="new-password">
        <p class="account-help">Tes autres appareils seront déconnectés.</p>
        <div class="account-error" role="alert"></div>
        <button type="button" id="account-submit-password" class="btn btn-primary account-btn">Changer le mot de passe</button>`
    },
    username: {
      title: 'Changer de pseudo',
      html: `
        <label class="account-label" for="account-new-name">Nouveau pseudo (2 à 16 caractères)</label>
        <input type="text" id="account-new-name" class="form-input" maxlength="16" autocomplete="username">
        <label class="account-label" for="account-name-pw">Mot de passe</label>
        <input type="password" id="account-name-pw" class="form-input" autocomplete="current-password">
        <p class="account-help">Tu te connecteras avec ce pseudo. Si tu es dans un salon, il y apparaîtra à ta prochaine arrivée.</p>
        <div class="account-error" role="alert"></div>
        <button type="button" id="account-submit-username" class="btn btn-primary account-btn">Changer de pseudo</button>`
    },
    regen: {
      title: 'Nouveau code de secours',
      html: `
        <p class="account-help">Un nouveau code remplace l'ancien, qui ne fonctionnera plus.</p>
        <label class="account-label" for="account-regen-pw">Mot de passe</label>
        <input type="password" id="account-regen-pw" class="form-input" autocomplete="current-password">
        <div class="account-error" role="alert"></div>
        <button type="button" id="account-submit-regen" class="btn btn-primary account-btn">Créer un nouveau code</button>`
    },
    reset: {
      title: 'Mot de passe oublié',
      html: `
        <p class="account-help">Saisis ton pseudo et le code de secours reçu à la création du compte (ou créé depuis ton profil).</p>
        <label class="account-label" for="account-reset-user">Pseudo</label>
        <input type="text" id="account-reset-user" class="form-input" maxlength="16" autocomplete="username">
        <label class="account-label" for="account-reset-code">Code de secours</label>
        <input type="text" id="account-reset-code" class="form-input" maxlength="24" placeholder="XXXX-XXXX-XXXX-XXXX" autocomplete="off" style="text-transform: uppercase;">
        <label class="account-label" for="account-reset-pw">Nouveau mot de passe (8 caractères min.)</label>
        <input type="password" id="account-reset-pw" class="form-input" autocomplete="new-password">
        <div class="account-error" role="alert"></div>
        <button type="button" id="account-submit-reset" class="btn btn-primary account-btn">Réinitialiser</button>
        <p class="account-help">Pas de code de secours ? Sans adresse e-mail, le compte ne peut pas être récupéré : crée un nouveau compte.</p>`
    },
    delete: {
      title: 'Supprimer mon compte',
      html: `
        <p class="account-help account-danger-text">La suppression est <strong>définitive</strong> : pseudo, photo, statistiques, niveau, succès et amis sont effacés. Cette action ne peut pas être annulée.</p>
        <label class="account-label" for="account-delete-pw">Mot de passe</label>
        <input type="password" id="account-delete-pw" class="form-input" autocomplete="current-password">
        <label class="account-label" for="account-delete-confirm">Écris SUPPRIMER pour confirmer</label>
        <input type="text" id="account-delete-confirm" class="form-input" autocomplete="off">
        <div class="account-error" role="alert"></div>
        <button type="button" id="account-submit-delete" class="btn account-btn account-btn-danger">Supprimer définitivement</button>`
    }
  };

  const modal = document.createElement('div');
  modal.id = 'modal-account';
  modal.className = 'modal-overlay';
  modal.style.display = 'none';
  modal.innerHTML = `
    <div class="modal-card game-panel" role="dialog" aria-modal="true" aria-labelledby="modal-account-title">
      <div class="modal-header">
        <h2 id="modal-account-title" style="font-size: 1.2rem; font-weight: 800;"></h2>
        <button type="button" class="modal-close-btn" data-account-close title="Fermer" aria-label="Fermer">${CLOSE_SVG}</button>
      </div>
      <div class="modal-content account-panel"></div>
    </div>`;
  document.body.appendChild(modal);

  const titleEl = modal.querySelector('#modal-account-title');
  const panelEl = modal.querySelector('.account-panel');
  let returnFocus = null;

  function openPanel(name) {
    const panel = PANELS[name];
    returnFocus = document.activeElement;
    titleEl.textContent = panel.title;
    panelEl.innerHTML = panel.html;
    modal.dataset.panel = name;
    modal.style.display = 'flex';
    const first = panelEl.querySelector('input, button');
    if (first) first.focus();
  }

  function closePanel() {
    modal.style.display = 'none';
    panelEl.innerHTML = '';
    if (returnFocus && typeof returnFocus.focus === 'function') returnFocus.focus();
  }

  function showError(message) {
    const el = panelEl.querySelector('.account-error');
    if (!el) return;
    el.textContent = message;
    el.style.display = message ? 'block' : 'none';
  }

  async function post(url, body, withAuth = true) {
    const headers = { 'Content-Type': 'application/json' };
    if (withAuth && authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
    let data = {};
    try { data = await res.json(); } catch (err) { /* réponse vide */ }
    if (!res.ok || data.error) throw new Error(data.error || 'Action impossible pour le moment.');
    return data;
  }

  function useSession(data) {
    localStorage.setItem('blindtest_token', data.token);
    authToken = data.token;
    applyUserState(data.user);
  }

  async function withButton(btn, action) {
    if (!btn || btn.disabled) return;
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Patiente...';
    showError('');
    try {
      await action();
    } catch (err) {
      showError(err.message);
    } finally {
      if (btn.isConnected) {
        btn.disabled = false;
        btn.textContent = label;
      }
    }
  }

  function showRecoveryCode(code) {
    openPanel('recovery');
    panelEl.querySelector('#account-recovery-code').textContent = code;
    panelEl.querySelector('#account-copy-code').addEventListener('click', async (e) => {
      try {
        await navigator.clipboard.writeText(code);
        e.target.textContent = 'Copié ✓';
      } catch (err) {
        e.target.textContent = 'Copie impossible : note-le';
      }
    });
  }

  modal.addEventListener('click', (e) => {
    if (e.target === modal || e.target.closest('[data-account-close]')) closePanel();
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.style.display !== 'none') closePanel();
  });

  panelEl.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const val = id => (panelEl.querySelector(id) || {}).value || '';

    if (btn.id === 'account-submit-password') {
      withButton(btn, async () => {
        if (val('#account-new-pw') !== val('#account-new-pw2')) throw new Error('Les deux nouveaux mots de passe ne correspondent pas.');
        const data = await post('/api/auth/password', { currentPassword: val('#account-current-pw'), newPassword: val('#account-new-pw') });
        useSession(data);
        showToast('lock', 'Mot de passe changé', 'Tes autres appareils ont été déconnectés.');
        // L'ancien code de secours ne marche plus : le nouveau doit être noté.
        if (data.recoveryCode) {
          if (currentUser) currentUser.hasRecoveryCode = true;
          refreshSecurityBox();
          showRecoveryCode(data.recoveryCode);
        } else {
          closePanel();
        }
      });
    } else if (btn.id === 'account-submit-username') {
      withButton(btn, async () => {
        const data = await post('/api/auth/username', { username: val('#account-new-name').trim(), password: val('#account-name-pw') });
        applyUserState(data.user);
        const shown = document.getElementById('profile-username');
        if (shown) shown.textContent = data.user.username;
        closePanel();
        showToast('check', 'Pseudo changé', `Tu t'appelles maintenant ${data.user.username}.`);
      });
    } else if (btn.id === 'account-submit-regen') {
      withButton(btn, async () => {
        const data = await post('/api/auth/recovery-code', { password: val('#account-regen-pw') });
        if (currentUser) currentUser.hasRecoveryCode = true;
        refreshSecurityBox();
        showRecoveryCode(data.recoveryCode);
      });
    } else if (btn.id === 'account-submit-reset') {
      withButton(btn, async () => {
        const data = await post('/api/auth/reset-password', {
          username: val('#account-reset-user').trim(),
          recoveryCode: val('#account-reset-code'),
          newPassword: val('#account-reset-pw')
        }, false);
        useSession(data);
        showToast('party', 'Mot de passe réinitialisé', `Bienvenue ${data.user.username} !`);
        // L'ancien code est consommé : le nouveau doit être noté.
        showRecoveryCode(data.recoveryCode);
      });
    } else if (btn.id === 'account-submit-delete') {
      withButton(btn, async () => {
        if (val('#account-delete-confirm').trim().toUpperCase() !== 'SUPPRIMER') throw new Error('Écris SUPPRIMER pour confirmer.');
        const { saved } = await post('/api/auth/delete-account', { password: val('#account-delete-pw') });
        localStorage.removeItem('blindtest_token');
        authToken = null;
        applyUserState(null);
        forgetLocalSelfie();
        closePanel();
        if (typeof closeProfileModal === 'function') closeProfileModal();
        if (saved === false) showToast('lock', 'Compte supprimé, à vérifier', 'Le disque du serveur n\'a pas répondu : préviens l\'hôte.');
        else showToast('wave', 'Compte supprimé', 'Toutes tes données ont été effacées.');
      });
    }
  });

  // Enregistre une copie des données du compte dans un fichier.
  async function downloadData(btn) {
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const res = await fetch('/api/auth/export', { headers: { Authorization: `Bearer ${authToken}` } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Réessaie dans un instant.');
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `melovix-${data.compte.pseudo.replace(/\s+/g, '-')}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      showToast('check', 'Données téléchargées', 'Garde ce fichier pour toi.');
    } catch (err) {
      showToast('lock', 'Téléchargement impossible', err.message);
    } finally {
      btn.disabled = false;
    }
  }

  // Bloc « Sécurité du compte » dans le profil (seulement pour un compte connecté).
  const box = document.createElement('div');
  box.id = 'account-security-box';
  box.className = 'account-security-box';
  box.innerHTML = `
    <h3 class="account-security-title">Compte et données</h3>
    <p id="account-recovery-warning" class="account-help account-warning" style="display: none;">Tu n'as pas encore de code de secours : sans lui, un mot de passe oublié fait perdre le compte.</p>
    <label class="account-check">
      <input type="checkbox" id="account-show-leaderboard">
      <span>Apparaître dans le classement public. Décoché, seuls tes amis mutuels et les joueurs de ton salon voient tes scores.</span>
    </label>
    <div class="account-security-actions">
      <button type="button" class="btn btn-secondary account-btn" data-open-panel="username">Changer de pseudo</button>
      <button type="button" class="btn btn-secondary account-btn" data-open-panel="password">Changer le mot de passe</button>
      <button type="button" class="btn btn-secondary account-btn" data-open-panel="regen">Code de secours</button>
      <button type="button" class="btn btn-secondary account-btn" id="account-download-data">Télécharger mes données</button>
      <button type="button" class="btn account-btn account-btn-danger" data-open-panel="delete">Supprimer mon compte</button>
    </div>`;
  box.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-open-panel]');
    if (btn) openPanel(btn.dataset.openPanel);
    const download = e.target.closest('#account-download-data');
    if (download) downloadData(download);
  });

  box.querySelector('#account-show-leaderboard').addEventListener('change', async (e) => {
    const wanted = e.target.checked;
    e.target.disabled = true;
    try {
      const data = await post('/api/auth/leaderboard', { visible: wanted });
      if (currentUser) currentUser.showInLeaderboard = data.user.showInLeaderboard;
      showToast('check', 'Choix enregistré', wanted ? 'Tu apparais dans le classement public.' : 'Tu n\'apparais plus dans le classement public.');
    } catch (err) {
      e.target.checked = !wanted;
      showToast('lock', 'Choix non enregistré', err.message);
    } finally {
      e.target.disabled = false;
    }
  });

  const profileModal = document.getElementById('modal-profile');
  const logoutRow = document.getElementById('btn-logout') ? document.getElementById('btn-logout').parentElement : null;
  if (logoutRow && logoutRow.parentElement) logoutRow.parentElement.insertBefore(box, logoutRow);

  function refreshSecurityBox() {
    const logged = Boolean(typeof currentUser !== 'undefined' && currentUser);
    box.style.display = logged ? 'block' : 'none';
    box.querySelector('#account-show-leaderboard').checked = logged && currentUser.showInLeaderboard === true;
    const warning = box.querySelector('#account-recovery-warning');
    if (warning) warning.style.display = logged && currentUser.hasRecoveryCode === false ? 'block' : 'none';
    const logoutBtn = document.getElementById('btn-logout');
    if (logoutBtn) logoutBtn.style.display = logged ? '' : 'none';
  }

  if (profileModal) {
    new MutationObserver(() => {
      if (profileModal.style.display !== 'none') refreshSecurityBox();
    }).observe(profileModal, { attributes: true, attributeFilter: ['style'] });
  }
  refreshSecurityBox();

  // Lien « Mot de passe oublié ? » sous le formulaire de connexion.
  const authSubmit = document.getElementById('btn-auth-submit');
  if (authSubmit) {
    const forgot = document.createElement('button');
    forgot.type = 'button';
    forgot.id = 'btn-forgot-password';
    forgot.className = 'account-link';
    forgot.textContent = 'Mot de passe oublié ?';
    forgot.addEventListener('click', () => {
      openPanel('reset');
      const typed = document.getElementById('auth-input-username');
      if (typed && typed.value) panelEl.querySelector('#account-reset-user').value = typed.value.trim();
    });
    authSubmit.insertAdjacentElement('afterend', forgot);
    const syncForgot = () => {
      forgot.style.display = typeof authFormMode !== 'undefined' && authFormMode === 'register' ? 'none' : '';
    };
    const switchMode = document.getElementById('auth-switch-mode');
    if (switchMode) switchMode.addEventListener('click', syncForgot);
    syncForgot();
  }

  window.melovixAccount = { showRecoveryCode, openPanel };
})();
