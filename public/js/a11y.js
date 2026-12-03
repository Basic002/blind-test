// Accessibilité clavier partagée par l'écran hôte et la manette.
// Certains éléments cliquables sont des <div> (avatars, modes, thèmes, fiches joueurs) :
// on leur donne un rôle, un nom accessible et l'activation par Entrée / Espace.
(function () {
  const SELECTOR = '.avatar-option, .mode-card, .theme-card, .clickable-profile, .award-card-clickable';
  // Éléments à sélection unique : l'état "selected" est exposé via aria-pressed.
  const SELECTABLE = '.avatar-option, .mode-card, .theme-card';

  function textOf(el, selector) {
    const found = el.querySelector(selector);
    return found ? found.textContent.trim() : '';
  }

  function labelFor(el) {
    if (el.classList.contains('avatar-option')) {
      return `Avatar ${el.getAttribute('title') || el.dataset.avatar || ''}`.trim();
    }
    if (el.classList.contains('mode-card')) {
      const title = textOf(el, '.mode-card-title');
      return /^mode\b/i.test(title) ? title : `Mode ${title}`.trim();
    }
    if (el.classList.contains('theme-card')) return `Thème ${textOf(el, '.theme-title')}`.trim();
    const name = textOf(el, '.player-name, .leaderboard-player-info span[style*="font-weight: 700"]');
    return `Voir le profil${name ? ` de ${name}` : ''}`;
  }

  function upgrade(el) {
    if (el.dataset.a11yReady || el.tagName === 'BUTTON' || el.tagName === 'A') return;
    el.dataset.a11yReady = '1';
    el.setAttribute('role', 'button');
    el.setAttribute('tabindex', '0');
    if (!el.getAttribute('aria-label')) el.setAttribute('aria-label', labelFor(el));
    syncPressed(el);
  }

  function syncPressed(el) {
    if (el.matches(SELECTABLE)) {
      el.setAttribute('aria-pressed', el.classList.contains('selected') ? 'true' : 'false');
    }
  }

  function scan(root) {
    if (root.nodeType !== 1) return;
    if (root.matches(SELECTOR)) upgrade(root);
    root.querySelectorAll(SELECTOR).forEach(upgrade);
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const el = e.target;
    if (!el || !el.matches || !el.matches(SELECTOR) || el.tagName === 'BUTTON') return;
    e.preventDefault();
    el.click();
  });

  function start() {
    scan(document.body);
    new MutationObserver(mutations => {
      for (const m of mutations) {
        if (m.type === 'attributes') {
          if (m.target.matches && m.target.matches(SELECTABLE)) syncPressed(m.target);
        } else {
          m.addedNodes.forEach(scan);
        }
      }
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
