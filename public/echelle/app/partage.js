// Reception d'une image partagee depuis Android (« Partager » -> Echelle).
// Le service worker intercepte le POST multipart de share_target, range le fichier dans un cache local
// temporaire (jamais envoye nulle part) puis redirige vers ./?partage=1 ; la page le reprend ici et le supprime aussitot.

export const CACHE_PARTAGE = 'echelle-partage';
export const CLE_PARTAGE = 'partage-recu';

export async function recupererPartage() {
  if (typeof caches === 'undefined') return null;
  try {
    const cache = await caches.open(CACHE_PARTAGE);
    const cle = new URL(CLE_PARTAGE, document.baseURI).href;
    const rep = await cache.match(cle);
    if (!rep) return null;
    const blob = await rep.blob();
    const nom = decodeURIComponent(rep.headers.get('X-Nom') || 'image');
    await cache.delete(cle); // l'image ne reste pas stockee
    return new File([blob], nom, { type: blob.type });
  } catch { return null; }
}

export const aUnPartageEnAttente = () => new URLSearchParams(location.search).has('partage');
