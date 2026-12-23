// Page légale : effacer en un geste tout ce que Melovix garde sur cet appareil.
document.getElementById('legal-clear-device').addEventListener('click', async () => {
  if (!window.confirm('Effacer ta session, tes préférences et ton selfie gardés sur cet appareil ? Ton compte, si tu en as un, n\'est pas supprimé.')) return;
  const token = localStorage.getItem('blindtest_token');
  if (token) {
    // La session est aussi fermée côté serveur.
    await fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
  }
  for (const storage of [localStorage, sessionStorage]) {
    for (const key of Object.keys(storage)) {
      if (/^(blindtest|melovix)_/.test(key)) storage.removeItem(key);
    }
  }
  document.getElementById('legal-clear-status').textContent = 'C\'est fait : Melovix ne garde plus rien sur cet appareil.';
});
