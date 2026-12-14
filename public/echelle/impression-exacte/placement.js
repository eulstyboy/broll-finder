// Placement d'un rectangle (l x h) dans l'espace papier : centre, coins (avec marge de securite), position libre.
import { ErreurImpression } from './unites.js';
import { dansZone, retrait, rect } from './correction.js';

export const ANCRES = ['centre', 'haut-gauche', 'haut-droite', 'bas-gauche', 'bas-droite'];

/**
 * @param {{l:number,h:number}} taille
 * @param {{ancre:string}|{libre:{x:number,y:number}}} placement  libre : coin haut-gauche, mm depuis le coin haut-gauche de la feuille
 * @param {object} papier
 * @param {object} zone  zone imprimable (espace papier)
 * @param {number} marge  marge de securite (mm)
 */
export function positionner(taille, placement, papier, zone, marge) {
  const sure = retrait(zone, marge);
  const avertissements = [];
  const { l, h } = taille;
  let x, y;
  if ('libre' in placement) {
    ({ x, y } = placement.libre);
  } else {
    const a = placement.ancre ?? 'centre';
    if (!ANCRES.includes(a)) throw new ErreurImpression('placement-invalide', `Ancre inconnue : « ${a} ».`);
    // centre de la feuille si la zone sure le permet, sinon centre de la zone ; coins : contre la zone sure
    const borne = (v, mini, maxi) => (maxi < mini ? (mini + maxi) / 2 : Math.min(Math.max(v, mini), maxi));
    const xmin = sure.x, xmax = sure.x + sure.l - l, ymin = sure.y, ymax = sure.y + sure.h - h;
    x = a.endsWith('gauche') ? xmin : a.endsWith('droite') ? xmax : borne((papier.largeur - l) / 2, xmin, xmax);
    y = a.startsWith('haut') ? ymin : a.startsWith('bas') ? ymax : borne((papier.hauteur - h) / 2, ymin, ymax);
    if (xmax < xmin) x = zone.x + (zone.l - l) / 2;
    if (ymax < ymin) y = zone.y + (zone.h - h) / 2;
  }
  const boite = rect(x, y, l, h);
  if (!dansZone(boite, zone)) {
    avertissements.push({ code: 'depasse-zone', message: 'L\'image sort de la zone imprimable : une partie ne sera pas imprimée.', details: { boite, zone } });
  } else if (!dansZone(boite, sure)) {
    avertissements.push({ code: 'marge-securite', message: `L'image est à moins de ${marge} mm du bord imprimable : le décalage du papier (±1 mm) peut la rogner.`, details: { marge } });
  }
  return { boite, avertissements };
}
