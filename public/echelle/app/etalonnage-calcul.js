// Etalonnage guide : deux longueurs lues sur la page imprimee -> profil. Pur (aucun DOM), teste sous Node.
// Le trait du haut (horizontal) et le trait de gauche (vertical) font 18 cm sur la page d'etalonnage.
// kx = haut / 18 et ky = gauche / 18. Les decalages sont centres par defaut (la page reduite est posee au milieu de la feuille) :
// les blancs precis se mesurent a part (Reglages avances > Mesures de l'etalonnage).
import { creerProfil, papier } from '../impression-exacte/index.js';
import { lireNombre } from './calcul.js';

export const LONGUEUR_CM = 18;
export const LONGUEUR_MIN_CM = 15;
export const LONGUEUR_MAX_CM = 19;

export const MESSAGE_VIDE = 'Tape la longueur lue sur la règle.';
export const MESSAGE_HORS_BORNES = 'Ce nombre est bizarre : le trait doit faire entre 15 et 19 cm. Mesure encore une fois.';

/** Controle d'un champ (texte saisi, en cm). @returns {{ok:boolean, valeur?:number, message?:string}} */
export function verifierLongueur(texte) {
  if (String(texte ?? '').trim() === '') return { ok: false, message: MESSAGE_VIDE, vide: true };
  const v = lireNombre(texte);
  if (!Number.isFinite(v) || v < LONGUEUR_MIN_CM || v > LONGUEUR_MAX_CM) return { ok: false, message: MESSAGE_HORS_BORNES };
  return { ok: true, valeur: v };
}

/** Controle des deux champs. */
export function verifierLongueurs(haut, gauche) {
  const h = verifierLongueur(haut), g = verifierLongueur(gauche);
  return { ok: h.ok && g.ok, haut: h, gauche: g };
}

/**
 * @param {{hautCm:number, gaucheCm:number, base?:object|null, nom?:string, id?:string, date?:string}} o
 *  `base` : profil existant a refaire (on garde son nom, son identifiant et son chemin d'impression).
 */
export function profilDepuisLongueurs({ hautCm, gaucheCm, base = null, nom = 'Mon imprimante', id, date = new Date().toISOString() }) {
  const kx = hautCm / LONGUEUR_CM, ky = gaucheCm / LONGUEUR_CM;
  const a4 = papier('A4');
  const x = (a4.largeur - kx * a4.largeur) / 2, y = (a4.hauteur - ky * a4.hauteur) / 2;
  return creerProfil({
    id: base?.id ?? id ?? `p-${Date.now().toString(36)}`,
    nom: base?.nom ?? nom,
    chemin: base?.chemin ?? { service: 'android', mode: 'ajuster' },
    kx, ky, decalage: { x, y }, blancs: { gauche: x, droite: x, haut: y, bas: y },
    papierReference: 'A4', source: 'mesure', date, notes: base?.notes ?? '',
  });
}
