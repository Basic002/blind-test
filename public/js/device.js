// « Effacer les données de cet appareil » (page légale) vaut aussi pour les onglets du jeu restés
// ouverts : chacun garde sa propre session de salon. L'onglet quitte sa partie, efface tout ce que
// Melovix y a enregistré, puis affiche la page légale au lieu du jeu (qui réenregistrerait une session).
(function () {
  if (typeof BroadcastChannel !== 'function') return;
  const channel = new BroadcastChannel('melovix');
  channel.addEventListener('message', (e) => {
    if (e.data !== 'effacer-appareil') return;
    socket.disconnect();
    for (const storage of [localStorage, sessionStorage]) {
      for (const key of Object.keys(storage)) {
        if (/^(blindtest|melovix)_/.test(key)) storage.removeItem(key);
      }
    }
    window.location.replace(`/legal.html${window.location.pathname.startsWith('/host') ? '?ecran=hote' : ''}#stockage`);
  });
})();
