// Geometrie de l'apercu (pure, testable sous Node). Tout en mm dans l'espace papier, origine haut-gauche.

/** Echelle px/mm : la plus grande qui tient dans wMax x hMax (232 x 340 px d'apres les specs). */
export const echelleApercu = (papier, wMax = 232, hMax = 340) => Math.min(wMax / papier.largeur, hMax / papier.hauteur);

export const SEUIL_AIMANT_MM = 1.5;

/**
 * Aimantation pendant le glissement : arrondi a 1 mm, puis collage a la zone sure (bords) et au centre de la feuille.
 * @param {{x:number,y:number}} pos  coin haut-gauche voulu (mm)
 * @param {{l:number,h:number}} taille
 * @param {{x:number,y:number,l:number,h:number}} sure  zone sure
 * @param {{largeur:number,hauteur:number}} papier
 * @returns {{x:number,y:number,aimante:boolean}}
 */
export function aimanter(pos, taille, sure, papier) {
  const cibles = (min, max, centre, tailleCote) => {
    const c = [min, max - tailleCote];            // collé au bord de la zone sure (de chaque côté)
    c.push(centre - tailleCote / 2);              // centre de la feuille
    return c;
  };
  const un = (v, cs) => {
    for (const c of cs) if (Math.abs(v - c) <= SEUIL_AIMANT_MM) return { v: c, a: true };
    return { v: Math.round(v), a: false };
  };
  const rx = un(pos.x, cibles(sure.x, sure.x + sure.l, papier.largeur / 2, taille.l));
  const ry = un(pos.y, cibles(sure.y, sure.y + sure.h, papier.hauteur / 2, taille.h));
  return { x: rx.v, y: ry.v, aimante: rx.a || ry.a };
}

/** Borne la position pour que l'image reste sur la feuille (le glissement ne la perd jamais hors ecran). */
export function bornerSurFeuille(pos, taille, papier) {
  const b = (v, t, max) => Math.min(Math.max(v, -t + 8), max - 8);
  return { x: b(pos.x, taille.l, papier.largeur), y: b(pos.y, taille.h, papier.hauteur) };
}

/** Replace une boite dans la zone sure (centre sur la zone si elle ne tient pas). */
export function replacerDans(pos, taille, sure) {
  const f = (v, mini, maxi) => (maxi < mini ? (mini + maxi) / 2 : Math.min(Math.max(v, mini), maxi));
  return { x: f(pos.x, sure.x, sure.x + sure.l - taille.l), y: f(pos.y, sure.y, sure.y + sure.h - taille.h) };
}

export const dansRect = (b, r, eps = 1e-6) => b.x >= r.x - eps && b.y >= r.y - eps && b.x + b.l <= r.x + r.l + eps && b.y + b.h <= r.y + r.h + eps;
