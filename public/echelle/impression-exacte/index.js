// API publique du module impression-exacte (aucun DOM, aucun reseau, pdf-lib injecte).
export { PT_PAR_MM, arrondir, formaterFr, parseLongueur, ErreurImpression } from './unites.js';
export { PAPIERS, NOMS_PAPIERS, FORMATS_TYPES, papier, papierPersonnalise } from './papiers.js';
export { lireOrientationJpeg, nettoyerJpeg, detecterFormat, matriceImageMm, orientationEchangeLesCotes } from './exif.js';
export { resoudreTaille } from './taille.js';
export { evaluerNettete, SEUIL_PPP_DEFAUT } from './nettete.js';
export { positionner, ANCRES } from './placement.js';
export { transformation, zoneVisible, tailleMax, retrait, rect, MARGE_SECURITE_DEFAUT } from './correction.js';
export { creerProfil, profilDepuisReleves, PROFIL_TANGO_X, REGLE, RELEVES_TANGO_X, analyserReleves, blancsDepuisReleves, exporterReglages, importerReglages, migrer } from './profil.js';
export { nomFichier } from './nom-fichier.js';
export { composerImageSeule, composerControle, traitsDeCoupe } from './plan.js';
export { rendrePdf, rendrePdfOctets } from './rendu/pdf.js';
export { composerPlanche, validerPlanche, capaciteRepetition, rangerEtageres, grilleRepetition, rangerRepetition,
  traitsDeCoupePlanche, orientationTournee, messagePages, ESPACEMENT_DEFAUT, TRAIT_COUPE, ESPACEMENT_TRAITS_COMPLETS } from './planche.js';
export { composerAffiche, estimerAffiche, capaciteGrille, comparerRecouvrements, capaciteAxe, feuillesNecessaires, repartir,
  pointsCroix, netteteAffiche, papierTourne, nomFeuille, lettreRangee, messageGrille,
  RECOUVREMENT_DEFAUT, RECOUVREMENTS, CROIX, LIGNE_RACCORD, ETIQUETTE, FEUILLES_NOMBREUSES, FEUILLES_MAX } from './affiche.js';
