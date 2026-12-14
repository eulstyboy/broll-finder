import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["pdf-parse"],
  // Next.js gère lui-même le slash final, sans redirection personnalisée en boucle.
  // Les fichiers .html, .js et les autres ressources restent servis sans slash.
  trailingSlash: true,
  async rewrites() {
    return {
      // Résoudre l'outil statique avant la route [[...slug]].
      beforeFiles: [
        { source: "/hofmann-trace/", destination: "/hofmann-trace/index.html" },
        { source: "/bille/", destination: "/bille/index.html" },
        { source: "/lupercalia/", destination: "/lupercalia/index.html" },
        { source: "/luciole/", destination: "/luciole/index.html" },
        { source: "/coquille/", destination: "/coquille/index.html" },
        { source: "/echelle/", destination: "/echelle/index.html" },
        // Éditeur de projets : edit.eulst.app (domaine à ajouter au projet Vercel) et eulst.app/edit/.
        { source: "/", has: [{ type: "host", value: "edit.eulst.app" }], destination: "/edit/index.html" },
        { source: "/edit/", destination: "/edit/index.html" },
      ],
    };
  },
  async headers() {
    return [
      {
        source: "/hofmann-trace/sw.js",
        headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }],
      },
      // Coquille : isolation cross-origin pour que la lecture PaddleOCR utilise plusieurs cœurs (SharedArrayBuffer).
      // « require-corp » est pris en charge par Safari (contrairement à « credentialless ») : toutes les ressources
      // de /coquille/ doivent donc être de même origine (polices hébergées dans public/coquille/fonts/).
      {
        source: "/coquille/:path*",
        headers: [
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
          { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
        ],
      },
      // Échelle : outil d'impression à l'échelle, 100 % local. CSP stricte (aucune requête réseau), PWA avec service worker.
      {
        source: "/echelle/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; font-src 'self'; connect-src 'none'; manifest-src 'self'; worker-src 'self'; media-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        ],
      },
      {
        // Le service worker hérite de la CSP de sa réponse : il doit pouvoir lire ses propres fichiers (connect-src 'self') pour remplir le cache.
        source: "/echelle/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Security-Policy", value: "default-src 'none'; connect-src 'self'; script-src 'self'; base-uri 'none'" },
        ],
      },
      // Android (appli Échelle, TWA) : Digital Asset Links, servi en JSON.
      { source: "/.well-known/assetlinks.json", headers: [{ key: "Content-Type", value: "application/json" }, { key: "Cache-Control", value: "public, max-age=3600" }] },
      { source: "/echelle/manifest.webmanifest", headers: [{ key: "Cache-Control", value: "no-cache" }] },
      { source: "/echelle/polices/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
      // Jeux installables : le service worker doit toujours être relu pour livrer les mises à jour.
      ...["bille", "lupercalia"].map((game) => ({
        source: `/${game}/sw.js`,
        headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }],
      })),
    ];
  },
};

export default nextConfig;
