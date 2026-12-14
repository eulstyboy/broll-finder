import { MM_PAR_POUCE, formaterFr } from './unites.js';

export const SEUIL_PPP_DEFAUT = 150;

/**
 * ppp effectifs = pixels / taille REELLE imprimee en pouces (pas la taille du PDF : c'est la taille mesuree a la regle).
 * `largeurPx` : pixels du cote affiche (apres orientation EXIF).
 */
export function evaluerNettete({ largeurPx, hauteurPx, l, h, seuil = SEUIL_PPP_DEFAUT }) {
  const ppp = Math.min(largeurPx / (l / MM_PAR_POUCE), hauteurPx / (h / MM_PAR_POUCE));
  const pixelsMini = Math.ceil(seuil * l / MM_PAR_POUCE);
  const avertissements = ppp < seuil - 1e-9 ? [{
    code: 'nettete',
    message: `Image peu nette : ${Math.round(ppp)} ppp pour ${formaterFr(l)} mm (seuil ${seuil}). Il faudrait au moins ${pixelsMini} pixels de large.`,
    details: { ppp, seuil, pixelsMini },
  }] : [];
  return { ppp, avertissements };
}
