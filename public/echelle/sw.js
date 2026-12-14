// Service worker d'Échelle : cache complet (hors ligne total) + réception des images partagées depuis Android.
// Aucune requête réseau hors du téléchargement initial des fichiers listés ci-dessous.
// VERSION est recalculée par « npm run sceller » (empreinte des fichiers) ; `npm test` échoue si elle est périmée.
const VERSION = 'cacdb05ddf65';
const CACHE = `echelle-${VERSION}`;
const FICHIERS = [
  "./",
  "app/apercu-geometrie.js",
  "app/apercu.js",
  "app/calcul.js",
  "app/etalonnage.js",
  "app/etat.js",
  "app/lecture-image.js",
  "app/main.js",
  "app/partage.js",
  "app/sortie.js",
  "app/stockage.js",
  "app/webp-vers-png.js",
  "etalonnage/echelle_etalonnage_A4.pdf",
  "icones/icone-192.png",
  "icones/icone-512.png",
  "icones/icone-maskable-512.png",
  "impression-exacte/correction.js",
  "impression-exacte/dessin/controle.js",
  "impression-exacte/exif.js",
  "impression-exacte/index.js",
  "impression-exacte/nettete.js",
  "impression-exacte/nom-fichier.js",
  "impression-exacte/papiers.js",
  "impression-exacte/placement.js",
  "impression-exacte/plan.js",
  "impression-exacte/planche.js",
  "impression-exacte/profil.js",
  "impression-exacte/rendu/pdf.js",
  "impression-exacte/taille.js",
  "impression-exacte/unites.js",
  "index.html",
  "manifest.webmanifest",
  "polices/IBMPlexMono-Medium.woff2",
  "polices/IBMPlexMono-Regular.woff2",
  "polices/IBMPlexMono-SemiBold.woff2",
  "styles/app.css",
  "vendor/pdf-lib.esm.min.js"
];
const CACHE_PARTAGE = 'echelle-partage';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FICHIERS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const nom of await caches.keys()) if (nom.startsWith('echelle-') && nom !== CACHE && nom !== CACHE_PARTAGE) await caches.delete(nom);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const partage = new URL('partage', self.registration.scope).pathname;
  if (req.method === 'POST' && url.pathname === partage) { e.respondWith(recevoirPartage(req)); return; }
  if (req.method !== 'GET') return;
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((r) => r || fetch(req)));
});

// share_target : le fichier est rangé dans un cache temporaire, puis la page le reprend et le supprime.
async function recevoirPartage(req) {
  const racine = new URL('./', self.registration.scope).href;
  try {
    const form = await req.formData();
    const fichier = form.get('image');
    if (fichier && typeof fichier !== 'string') {
      const cache = await caches.open(CACHE_PARTAGE);
      await cache.put(new URL('partage-recu', self.registration.scope).href, new Response(fichier, {
        headers: { 'Content-Type': fichier.type || 'application/octet-stream', 'X-Nom': encodeURIComponent(fichier.name || 'image') },
      }));
    }
  } catch { /* on revient simplement à l'accueil */ }
  return Response.redirect(`${racine}?partage=1`, 303);
}
