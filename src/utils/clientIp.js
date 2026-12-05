// L'en-tête X-Forwarded-For peut être inventé par n'importe quel client.
// On ne s'y fie que si le serveur tourne derrière un proxy de confiance (TRUST_PROXY=1).
const TRUST_PROXY = process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true';

function getClientIp(headers, remoteAddress) {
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

module.exports = { getClientIp, TRUST_PROXY };
