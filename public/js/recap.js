// Récapitulatif de fin de partie : liste des morceaux joués, partagée par l'écran hôte et la manette.
(function () {
  function escapeText(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeUrl(url, allowedPrefix) {
    return typeof url === 'string' && url.startsWith(allowedPrefix) ? url : null;
  }

  // recap : tableau envoyé par le serveur ; myRounds (optionnel) : résultats du joueur par manche.
  function renderGameRecap(container, recap, myRounds) {
    if (!container) return;
    const rounds = Array.isArray(recap) ? recap : [];
    if (rounds.length === 0) {
      container.innerHTML = '<p class="recap-empty">Aucune manche jouée.</p>';
      return;
    }
    const mine = new Map((Array.isArray(myRounds) ? myRounds : []).map(r => [r.round, r]));

    container.innerHTML = rounds.map(r => {
      const cover = safeUrl(r.cover, '/api/image/');
      const deezer = safeUrl(r.deezerUrl, 'https://www.deezer.com/');
      const mainTitle = r.answer || r.title;
      const subtitle = r.answer
        ? `${r.answerLabel ? escapeText(r.answerLabel) + ' · ' : ''}« ${escapeText(r.title)} » — ${escapeText(r.artist)}`
        : escapeText(r.artist);
      const found = `${r.correctCount}/${r.answeredCount} ont trouvé`;
      const fastest = r.fastest
        ? ` · plus rapide : ${escapeText(r.fastest.nickname)} (${(r.fastest.ms / 1000).toFixed(1)} s)`
        : '';

      let myBadge = '';
      if (myRounds) {
        const res = mine.get(r.round);
        if (!res) {
          myBadge = '<span class="recap-badge recap-badge-skip">Pas joué</span>';
        } else if (res.isCorrect) {
          myBadge = `<span class="recap-badge recap-badge-ok">✓ +${res.points} pts</span>`;
        } else {
          myBadge = `<span class="recap-badge recap-badge-ko">✗ ${res.answered ? 'Raté' : 'Sans réponse'}</span>`;
        }
      }

      return `
        <li class="recap-item">
          <span class="recap-round" aria-label="Manche ${r.round}">${r.round}</span>
          ${cover
            ? `<img class="recap-cover" src="${escapeText(cover)}" alt="" loading="lazy">`
            : '<span class="recap-cover recap-cover-placeholder" aria-hidden="true">♪</span>'}
          <div class="recap-text">
            <div class="recap-title">${escapeText(mainTitle)}</div>
            <div class="recap-sub">${subtitle}</div>
            <div class="recap-stats">${found}${fastest}</div>
          </div>
          <div class="recap-actions">
            ${myBadge}
            ${deezer ? `<a class="recap-link" href="${escapeText(deezer)}" target="_blank" rel="noopener noreferrer" aria-label="Écouter ${escapeText(r.title)} sur Deezer">Deezer ↗</a>` : ''}
          </div>
        </li>
      `;
    }).join('');
  }

  window.renderGameRecap = renderGameRecap;
})();
