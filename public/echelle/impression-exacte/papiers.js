// Papiers. Dimensions en mm, deja orientees (paysage : largeur > hauteur).
import { ErreurImpression, formaterFr } from './unites.js';

/** Formats nommes, en portrait [largeur, hauteur]. 10x15 et 13x18 = 4x6 et 5x7 pouces (formats photo reels). */
export const PAPIERS = {
  A3: [297, 420], A4: [210, 297], A5: [148, 210], A6: [105, 148],
  Letter: [215.9, 279.4], Legal: [215.9, 355.6],
  '10x15': [101.6, 152.4], '13x18': [127, 177.8],
};
export const NOMS_PAPIERS = [...Object.keys(PAPIERS), 'perso'];

/** @returns {{nom:string,largeur:number,hauteur:number,orientation:'portrait'|'paysage',libelle:string,fichier:string}} */
function fabrique(nom, l, h, libelle, fichier) {
  return { nom, largeur: l, hauteur: h, orientation: l > h ? 'paysage' : 'portrait', libelle, fichier };
}

export function papier(nom, orientation = 'portrait') {
  const d = PAPIERS[nom];
  if (!d) throw new ErreurImpression('papier-inconnu', `Papier inconnu : « ${nom} ». Choix : ${Object.keys(PAPIERS).join(', ')}, perso.`);
  const [l, h] = orientation === 'paysage' ? [d[1], d[0]] : d;
  // la cle du papier (profil, nom de fichier) = nom + orientation : A4 paysage != A4 portrait
  return fabrique(nom, l, h, nom.replace('x', '×'), orientation === 'paysage' ? `${nom}-paysage` : nom);
}

/** Papier personnalise : largeur et hauteur en mm telles que donnees (l'orientation en decoule). */
export function papierPersonnalise(largeur, hauteur) {
  if (!(largeur >= 20 && hauteur >= 20 && largeur <= 3000 && hauteur <= 3000)) {
    throw new ErreurImpression('papier-invalide', 'Format personnalise : chaque cote doit faire entre 20 et 3000 mm.');
  }
  return fabrique('perso', largeur, hauteur,
    `${formaterFr(largeur)}×${formaterFr(hauteur)} mm`, `perso${formaterFr(largeur)}x${formaterFr(hauteur)}mm`);
}

/** Formats « types » pour une requete de taille (portrait [l, h] en mm). */
export const FORMATS_TYPES = {
  '9x13': [90, 130], A6: [105, 148], A5: [148, 210], A4: [210, 297],
  '10x15': [100, 150], '13x18': [130, 180],
  'carte-postale': [105, 148], // 148 x 105 une fois pose en paysage
  identite: [35, 45],
};
