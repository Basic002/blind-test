// L'en-tête X-Forwarded-For peut être inventé par n'importe quel client.
// On ne s'y fie que si le serveur tourne derrière un proxy de confiance (TRUST_PROXY=1).
const TRUST_PROXY = process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true';

let proxyWarningShown = false;

function getClientIp(headers, remoteAddress) {
  // Derrière un proxy sans TRUST_PROXY, tous les joueurs ont l'adresse du proxy et partagent les
  // mêmes limites : on prévient une fois, sans pour autant croire l'en-tête.
  if (!TRUST_PROXY && !proxyWarningShown && headers && headers['x-forwarded-for']) {
    proxyWarningShown = true;
    console.warn('En-tête X-Forwarded-For reçu alors que TRUST_PROXY n\'est pas activé. Si le serveur est derrière un proxy (nginx, tunnel...), lance-le avec TRUST_PROXY=1 : sinon tous les joueurs partagent les mêmes limites.');
  }
  if (TRUST_PROXY && headers) {
    const forwarded = headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
      // Le proxy de confiance AJOUTE l'adresse qu'il voit à la fin de la liste ; les premiers
      // éléments viennent du client et peuvent être inventés pour contourner les limites.
      const parts = forwarded.split(',').map(p => p.trim()).filter(Boolean);
      if (parts.length > 0) return parts[parts.length - 1];
    }
  }
  return remoteAddress || 'unknown';
}

// Clé utilisée par les limiteurs de débit : l'adresse IPv4, ou le préfixe /64 d'une adresse IPv6.
function rateLimitKey(ip) {
  if (typeof ip !== 'string' || !ip) return 'unknown';
  const addr = ip.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '').split('%')[0];
  if (!addr.includes(':')) return addr;
  const [head, tail = ''] = addr.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = addr.includes('::') && tail ? tail.split(':') : [];
  const groups = addr.includes('::')
    ? [...left, ...new Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
    : left;
  return groups.slice(0, 4).map(g => g.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

module.exports = { getClientIp, rateLimitKey, TRUST_PROXY };
