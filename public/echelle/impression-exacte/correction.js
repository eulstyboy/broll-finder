// Correction d'imprimante. Convention : le plan est ecrit en espace PAPIER (ce que l'on mesure a la regle sur la
// feuille). La page PDF est ensuite imprimee avec  P = K·Q + T  (Q : point du PDF, P : point sur la feuille).
// Le PDF contient donc une matrice qui ecrit chaque point en Q = (P − T) / K : une seule instruction `cm` par page.
import { EPS, formaterFr } from './unites.js';

export const MARGE_SECURITE_DEFAUT = 5; // mm, retrait du placement dans la zone imprimable (decalage lateral ±1 mm mesure)

export const rect = (x, y, l, h) => ({ x, y, l, h });
const intersection = (a, b) => {
  const x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y), x1 = Math.min(a.x + a.l, b.x + b.l), y1 = Math.min(a.y + a.h, b.y + b.h);
  return rect(x0, y0, Math.max(0, x1 - x0), Math.max(0, y1 - y0));
};
export const retrait = (r, m) => rect(r.x + m, r.y + m, Math.max(0, r.l - 2 * m), Math.max(0, r.h - 2 * m));

/**
 * Transformation PDF -> feuille pour un profil et un papier.
 * Sans profil : identite + avertissement. Papier different de celui de l'etalonnage : echelle gardee, page
 * supposee centree dans la feuille, avertissement (a verifier a la regle).
 * @returns {{kx:number,ky:number,tx:number,ty:number,corrige:boolean,avertissements:object[]}}
 */
export function transformation(profil, papier) {
  if (!profil) {
    return { kx: 1, ky: 1, tx: 0, ty: 0, corrige: false, avertissements: [{
      code: 'sans-profil',
      message: 'Aucun profil d\'imprimante : impression sans correction. La taille obtenue sera probablement plus petite que demandée (réduction d\'environ 3 %).',
    }] };
  }
  const { kx, ky } = profil;
  const avertissements = [];
  let { x: tx, y: ty } = profil.decalage;
  if (papier.fichier !== profil.papierReference) {
    tx = (papier.largeur - kx * papier.largeur) / 2;
    ty = (papier.hauteur - ky * papier.hauteur) / 2;
    avertissements.push({
      code: 'format-non-etalonne',
      message: `Le profil « ${profil.nom} » a été mesuré sur ${profil.papierReference}. Sur ${papier.libelle}, la taille est à vérifier à la règle (page de contrôle).`,
    });
  }
  if (profil.chemin.mode === 'remplir') {
    avertissements.push({ code: 'remplir-rogne', message: 'Mode « Remplir » : les bords de la page peuvent être rognés ; préférez « Ajuster ».' });
  }
  return { kx, ky, tx, ty, corrige: true, avertissements };
}

/** Zone de la feuille (mm, espace papier) ou le contenu s'imprime vraiment : la page PDF reduite, posee sur la feuille. */
export function zoneVisible(papier, t) {
  const page = rect(t.tx, t.ty, t.kx * papier.largeur, t.ky * papier.hauteur);
  return intersection(page, rect(0, 0, papier.largeur, papier.hauteur));
}

/** Plus grande taille reelle (mm) de rapport `ratio` (l/h) qui tient dans `zone`. */
export function tailleMax(zone, ratio) {
  const l = Math.min(zone.l, zone.h * ratio);
  return { l, h: l / ratio };
}

export const fmtMm = (v) => formaterFr(v, 1);
export const dansZone = (r, z) => r.x >= z.x - EPS && r.y >= z.y - EPS && r.x + r.l <= z.x + z.l + EPS && r.y + r.h <= z.y + z.h + EPS;
