// Reception d'images partagees depuis Android (« Partager » -> Echelle), une ou plusieurs.
// Le service worker intercepte le POST multipart de share_target, range les fichiers dans un cache local
// temporaire (jamais envoye nulle part) puis redirige vers ./?partage=N ; la page les reprend ici et les supprime aussitot.

export const CACHE_PARTAGE = 'echelle-partage';
export const PREFIXE_PARTAGE = 'partage-recu';

/** @returns {Promise<File[]>} les fichiers partages, dans l'ordre d'envoi (vide si rien). */
export async function recupererPartages() {
  if (typeof caches === 'undefined') return [];
  try {
    const cache = await caches.open(CACHE_PARTAGE);
    const cles = (await cache.keys()).filter((r) => new URL(r.url).pathname.split('/').pop().startsWith(PREFIXE_PARTAGE));
    cles.sort((a, b) => a.url.localeCompare(b.url, 'fr', { numeric: true }));
    const fichiers = [];
    for (const cle of cles) {
      const rep = await cache.match(cle);
      if (!rep) continue;
      const blob = await rep.blob();
      const nom = decodeURIComponent(rep.headers.get('X-Nom') || 'image');
      await cache.delete(cle); // l'image ne reste pas stockee
      fichiers.push(new File([blob], nom, { type: blob.type }));
    }
    return fichiers;
  } catch { return []; }
}

export const aUnPartageEnAttente = () => new URLSearchParams(location.search).has('partage');

/** Onglet d'arrivee : une image -> Image ; plusieurs -> Planche. */
export const ongletPourPartage = (nombre) => (nombre >= 2 ? 'planche' : 'image');
