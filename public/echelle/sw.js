// Service worker d'Échelle : cache complet (hors ligne total) + réception des images partagées depuis Android.
// Aucune requête réseau hors du téléchargement initial des fichiers listés ci-dessous.
// VERSION est recalculée par « npm run sceller » (empreinte des fichiers) ; `npm test` échoue si elle est périmée.
const VERSION = 'c33f17464ebc';
const CACHE = `echelle-${VERSION}`;
const FICHIERS = [
  "./",
  "app/alertes.js",
  "app/apercu-geometrie.js",
  "app/apercu-multi.js",
  "app/apercu.js",
  "app/calcul-affiche.js",
  "app/calcul-planche.js",
  "app/calcul.js",
  "app/etalonnage.js",
  "app/etat.js",
  "app/lecture-image.js",
  "app/main.js",
  "app/mise-a-jour.js",
  "app/partage.js",
  "app/sortie.js",
  "app/stockage.js",
  "app/webp-vers-png.js",
  "etalonnage/echelle_etalonnage_A4.pdf",
  "icones/icone-192.png",
  "icones/icone-512.png",
  "icones/icone-maskable-512.png",
  "impression-exacte/affiche.js",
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
  "impression-exacte/rendu/svg.js",
  "impression-exacte/rendu/vectoriel-pdf.js",
  "impression-exacte/taille.js",
  "impression-exacte/unites.js",
  "impression-exacte/vectoriel.js",
  "index.html",
  "manifest.webmanifest",
  "mode-emploi.html",
  "polices/IBMPlexMono-Medium.woff2",
  "polices/IBMPlexMono-Regular.woff2",
  "polices/IBMPlexMono-SemiBold.woff2",
  "styles/app.css",
  "styles/mode-emploi.css",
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

self.addEventListener('message', (e) => {
  if (e.data?.type === 'version') e.source?.postMessage({ type: 'version', version: VERSION });
  if (e.data?.type === 'skipWaiting') self.skipWaiting();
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

// share_target : les fichiers (un ou plusieurs) sont ranges dans un cache temporaire, puis la page les reprend et les supprime.
async function recevoirPartage(req) {
  const racine = new URL('./', self.registration.scope).href;
  let n = 0;
  try {
    const form = await req.formData();
    const fichiers = form.getAll('image').filter((f) => f && typeof f !== 'string');
    const cache = await caches.open(CACHE_PARTAGE);
    for (const k of await cache.keys()) await cache.delete(k); // restes d'un partage precedent
    for (const f of fichiers) {
      await cache.put(new URL(`partage-recu-${n}`, self.registration.scope).href, new Response(f, {
        headers: { 'Content-Type': f.type || 'application/octet-stream', 'X-Nom': encodeURIComponent(f.name || 'image') },
      }));
      n++;
    }
  } catch { /* on revient simplement à l'accueil */ }
  return Response.redirect(`${racine}?partage=${n}`, 303);
}
