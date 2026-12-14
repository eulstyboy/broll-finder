import { formaterFr } from './unites.js';

/** echelle_10x7,5cm_A4.pdf : taille REELLE imprimee, en cm (1 decimale au plus, virgule), puis le papier. */
export function nomFichier({ l, h, papier }) {
  return `echelle_${formaterFr(l / 10, 1)}x${formaterFr(h / 10, 1)}cm_${papier.fichier ?? papier.libelle}.pdf`;
}
