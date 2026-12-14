// Requete de taille -> taille reelle (mm) avec proportions TOUJOURS gardees.
import { ErreurImpression } from './unites.js';
import { FORMATS_TYPES } from './papiers.js';
import { tailleMax } from './correction.js';

/**
 * @param {{mode:'largeur'|'hauteur'|'format'|'pourcent', valeur?:number, format?:string}} requete  (valeur en mm, ou en % pour 'pourcent')
 * @param {number} ratio  largeur / hauteur de l'image affichee (apres orientation EXIF)
 * @param {{x:number,y:number,l:number,h:number}} zone  zone imprimable (sert au pourcentage)
 * @returns {{l:number,h:number}}
 */
export function resoudreTaille(requete, ratio, zone) {
  const v = requete.valeur;
  const exige = (ok, msg) => { if (!ok) throw new ErreurImpression('taille-invalide', msg); };
  switch (requete.mode) {
    case 'largeur': exige(v > 0, 'Largeur invalide.'); return { l: v, h: v / ratio };
    case 'hauteur': exige(v > 0, 'Hauteur invalide.'); return { l: v * ratio, h: v };
    case 'pourcent': {
      exige(v > 0 && v <= 1000, 'Pourcentage invalide.');
      const m = tailleMax(zone, ratio);
      return { l: m.l * v / 100, h: m.h * v / 100 };
    }
    case 'format': {
      const f = FORMATS_TYPES[requete.format];
      exige(f, `Format inconnu : « ${requete.format} ».`);
      // la boite est tournee comme l'image, puis l'image y entre en entier (« contain »)
      const [bl, bh] = ratio >= 1 ? [Math.max(...f), Math.min(...f)] : [Math.min(...f), Math.max(...f)];
      const l = Math.min(bl, bh * ratio);
      return { l, h: l / ratio };
    }
    default: throw new ErreurImpression('taille-invalide', `Mode de taille inconnu : « ${requete.mode} ».`);
  }
}
