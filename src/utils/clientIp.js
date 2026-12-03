// L'en-tête X-Forwarded-For peut être inventé par n'importe quel client.
// On ne s'y fie que si le serveur tourne derrière un proxy de confiance (TRUST_PROXY=1).
const TRUST_PROXY = process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true';

function getClientIp(headers, remoteAddress) {
  if (TRUST_PROXY && headers) {
    const forwarded = headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
      return forwarded.split(',')[0].trim();
    }
  }
  return remoteAddress || 'unknown';
}

module.exports = { getClientIp, TRUST_PROXY };
