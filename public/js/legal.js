// Retour au jeu : la page s'ouvre dans un nouvel onglet, le jeu continue dans l'autre. On referme
// donc cet onglet. S'il n'a pas été ouvert par le jeu, le lien mène à l'écran d'où l'on vient.
const gameScreen = new URLSearchParams(window.location.search).get('ecran') === 'hote' ? '/host' : '/';
document.querySelectorAll('[data-back-to-game]').forEach(link => {
  link.href = gameScreen;
  link.addEventListener('click', (e) => {
    if (!window.opener || window.opener.closed) return;
    e.preventDefault();
    window.close();
    // Fermeture refusée par le navigateur : on suit le lien.
    setTimeout(() => { window.location.href = gameScreen; }, 400);
  });
});

// Effacer en un geste tout ce que Melovix garde sur cet appareil.
document.getElementById('legal-clear-device').addEventListener('click', async () => {
  if (!window.confirm('Effacer ta session, tes préférences et ton selfie gardés sur cet appareil ? Les onglets du jeu encore ouverts quitteront leur partie. Ton compte, si tu en as un, n\'est pas supprimé.')) return;
  const token = localStorage.getItem('blindtest_token');
  let sessionClosed = true;
  if (token) {
    // La session est aussi fermée côté serveur.
    sessionClosed = await fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
      .then(res => res.ok, () => false);
  }
  for (const storage of [localStorage, sessionStorage]) {
    for (const key of Object.keys(storage)) {
      if (/^(blindtest|melovix)_/.test(key)) storage.removeItem(key);
    }
  }
  // Onglets du jeu ouverts sur cet appareil (voir device.js).
  if (typeof BroadcastChannel === 'function') new BroadcastChannel('melovix').postMessage('effacer-appareil');
  document.getElementById('legal-clear-status').textContent = 'C\'est fait : Melovix ne garde plus rien sur cet appareil.'
    + (sessionClosed ? '' : ' Le serveur n\'a pas répondu : ta session y expirera au bout de 30 jours au plus.');
});
