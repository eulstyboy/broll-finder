// Livraison d'un fichier genere sur le telephone : partage Android (Web Share avec fichier) ou telechargement.
// Aucune requete reseau : tout passe par des blobs locaux.

export const peutPartager = (fichier) => {
  try { return typeof navigator.canShare === 'function' && navigator.canShare({ files: [fichier] }); } catch { return false; }
};

/** Telecharge (lien « download » sur un blob local). */
export function telecharger(blob, nom) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = nom; a.rel = 'noopener'; a.hidden = true;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Partage le fichier ; sinon le telecharge.
 * @returns {Promise<'partage'|'telecharge'|'annule'>}
 */
export async function partagerOuTelecharger(fichier) {
  if (peutPartager(fichier)) {
    try { await navigator.share({ files: [fichier], title: fichier.name }); return 'partage'; }
    catch (e) { if (e?.name === 'AbortError') return 'annule'; /* autre erreur : on retombe sur le telechargement */ }
  }
  telecharger(fichier, fichier.name);
  return 'telecharge';
}

export const pdfEnFichier = (octets, nom) => new File([octets], nom, { type: 'application/pdf' });

/** Taille lisible : « 482 Ko », « 1,2 Mo ». */
export function tailleLisible(n) {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} Ko`;
  return `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`;
}
