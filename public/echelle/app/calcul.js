// Etat de l'ecran -> plan de page + alertes. Pur (aucun DOM) : teste sous Node, relie le moteur impression-exacte a l'ecran.
import {
  papier as papierNomme, papierPersonnalise, composerImageSeule, transformation, zoneVisible, retrait, tailleMax,
  FORMATS_TYPES, ErreurImpression, formaterFr,
} from '../impression-exacte/index.js';
import { pixelsAffiches } from './lecture-image.js';

export const PAPIERS_CHIPS = ['A4', 'A5', 'A3', 'A6', 'Letter', 'Legal', '10x15', '13x18'];
export const FORMATS_CHIPS = [
  { id: '9x13', libelle: '9×13', sous: 'cm' }, { id: '10x15', libelle: '10×15', sous: 'cm' }, { id: '13x18', libelle: '13×18', sous: 'cm' },
  { id: 'A6', libelle: 'A6', sous: '10,5×14,8' }, { id: 'carte-postale', libelle: 'Carte postale', sous: '14,8×10,5' }, { id: 'identite', libelle: 'Identité', sous: '3,5×4,5' },
];
export const TRAIT_COUPE = 6; // mm que les traits de coupe occupent hors de l'image (2 de decalage + 4 de longueur)
export const PERSO_MIN = 50, PERSO_MAX = 1000;

/** Lit « 12,5 » ou « 12.5 » -> nombre ; NaN si vide ou illisible. */
export function lireNombre(texte) {
  const t = String(texte ?? '').trim().replace(',', '.');
  return /^\d+(\.\d+)?$|^\.\d+$/.test(t) ? parseFloat(t) : NaN;
}

/** Papier choisi -> objet papier du moteur (portrait/paysage appliques). Leve ErreurImpression si le format perso est hors bornes. */
export function construirePapier({ papier, orientation, perso }) {
  if (papier === 'perso') {
    const { l, h } = perso;
    if (!(l >= PERSO_MIN && h >= PERSO_MIN && l <= PERSO_MAX && h <= PERSO_MAX)) {
      throw new ErreurImpression('papier-invalide', `Papier personnalisé : de ${PERSO_MIN} à ${PERSO_MAX} mm de chaque côté.`);
    }
    const [a, b] = orientation === 'paysage' ? [Math.max(l, h), Math.min(l, h)] : [Math.min(l, h), Math.max(l, h)];
    return papierPersonnalise(a, b);
  }
  return papierNomme(papier, orientation);
}

/** Marge reellement appliquee au placement : marge de securite + place des traits de coupe. */
export const margeEffective = (marge, coupe) => marge + (coupe ? TRAIT_COUPE : 0);

/** Zones pour un papier, un profil et une marge. */
export function zones(papier, profil, marge) {
  const t = transformation(profil, papier);
  const zone = zoneVisible(papier, t);
  return { t, zone, sure: retrait(zone, marge) };
}

/** Saisie -> requete du moteur, ou { vide } / { invalide }. Valeurs en mm (ou % pour 'pourcent'). */
export function requeteDepuisSaisie({ mode, texte, unite, pourcent, format }) {
  if (mode === 'format') return { requete: { mode: 'format', format } };
  if (mode === 'pourcent') {
    return Number.isFinite(pourcent) && pourcent > 0 ? { requete: { mode: 'pourcent', valeur: pourcent } } : { vide: true };
  }
  if (String(texte).trim() === '') return { vide: true };
  const v = lireNombre(texte);
  if (!Number.isFinite(v) || v <= 0) return { invalide: 'Valeur illisible : saisir un nombre positif.' };
  return { requete: { mode, valeur: v * (unite === 'cm' ? 10 : 1) } };
}

/** Cadre pointille du format type (meme logique que taille.js : boite tournee comme l'image, centree sur l'image). */
export function boiteFormat(format, ratio, centre) {
  const f = FORMATS_TYPES[format];
  if (!f) return null;
  const [l, h] = ratio >= 1 ? [Math.max(...f), Math.min(...f)] : [Math.min(...f), Math.max(...f)];
  return { x: centre.x - l / 2, y: centre.y - h / 2, l, h };
}

/**
 * Calcul complet pour l'ecran.
 * @param {object} e  { image, papier, orientation, perso, mode, texte, unite, pourcent, format, placement, libre, coupe, profil, marge, seuil }
 * @returns {{papier?:object, plan?:object, erreur?:{code:string,message:string,details:object}, vide?:boolean, zones?:object, ratio?:number, boite?:object, margeEff:number, max?:object}}
 */
export function calculer(e) {
  const margeEff = margeEffective(e.marge, e.coupe);
  let papier;
  try { papier = construirePapier(e); } catch (x) {
    if (x instanceof ErreurImpression) return { erreur: { code: x.code, message: x.message, details: x.details }, margeEff };
    throw x;
  }
  const z = zones(papier, e.profil, margeEff);
  if (!e.image) return { papier, zones: z, margeEff, vide: true };
  const px = pixelsAffiches(e.image);
  const ratio = px.l / px.h;
  const max = tailleMax(z.sure, ratio);
  const q = requeteDepuisSaisie(e);
  const base = { papier, zones: z, ratio, margeEff, max, px };
  if (q.vide) return { ...base, vide: true };
  if (q.invalide) return { ...base, erreur: { code: 'taille-invalide', message: q.invalide, details: {} } };
  try {
    const plan = composerImageSeule({
      papier, source: { id: 'img', largeurPx: e.image.largeurPx, hauteurPx: e.image.hauteurPx, orientationExif: e.image.orientationExif },
      requete: q.requete, profil: e.profil,
      placement: e.placement === 'libre' && e.libre ? { libre: e.libre } : { ancre: e.placement === 'libre' ? 'centre' : e.placement },
      margeSecurite: margeEff, seuilPpp: e.seuil, coupe: e.coupe,
    });
    const boite = plan.pages[0].elements[0].boite;
    return { ...base, plan, boite };
  } catch (x) {
    if (x instanceof ErreurImpression) return { ...base, erreur: { code: x.code, message: x.message, details: x.details } };
    throw x;
  }
}

const cm = (mm) => formaterFr(mm / 10, 1);
const mm1 = (mm) => formaterFr(mm, 1);
export const nomOrientation = (papier) => `${papier.libelle} ${papier.orientation}`;

/** Phrase de placement (resume et libelle d'accessibilite). */
export function phrasePlacement(placement) {
  return ({ centre: 'centré', 'haut-gauche': 'en haut à gauche', 'haut-droite': 'en haut à droite',
    'bas-gauche': 'en bas à gauche', 'bas-droite': 'en bas à droite', libre: 'placé librement' })[placement] ?? 'centré';
}

/**
 * Alertes a afficher, de la plus grave a la moins grave (specs 6.10).
 * Chaque alerte : { id, bloquante, titre, corps (** = gras), aide?, action?:{id, libelle, ...} }.
 */
export function construireAlertes(r, e) {
  const A = [];
  if (r.erreur?.code === 'trop-grande') {
    const d = r.erreur.details, m = r.max;
    const l = Math.floor(m.l * 10) / 10, h = Math.floor(m.h * 10) / 10;
    A.push({ id: 'trop-grand', bloquante: true, titre: 'Trop grand pour ce papier',
      corps: `**${mm1(d.demande.l)} × ${mm1(d.demande.h)} mm** dépasse la zone imprimable de ${nomOrientation(r.papier)}. Maximum pour cette image : **${mm1(m.l)} × ${mm1(m.h)} mm**.`,
      aide: 'Ou choisir un papier plus grand, ou la mode Affiche (bientôt).',
      action: { id: 'ramener', libelle: `Ramener à ${mm1(l)} × ${mm1(h)} mm`, largeurMm: l } });
  } else if (r.erreur?.code === 'papier-invalide') {
    A.push({ id: 'papier-invalide', bloquante: true, titre: 'Papier non valide', corps: r.erreur.message });
  } else if (r.erreur) {
    A.push({ id: 'erreur', bloquante: true, titre: 'Taille non valide', corps: r.erreur.message });
  }
  if (!r.plan) return A;
  const av = (code) => r.plan.avertissements.find((a) => a.code === code);
  const n = av('nettete');
  if (n) {
    const d = n.details, lMm = r.plan.resume.l;
    const maxCm = Math.floor((r.px.l * 2.54 / d.seuil) * 10) / 10;
    A.push({ id: 'nettete', bloquante: false, titre: 'Image peu nette',
      corps: `À cette taille, l'image fait **${Math.round(d.ppp)} ppp** (seuil : ${d.seuil}). Pour ${cm(lMm)} cm de large, il faut au moins **${d.pixelsMini} px** ; l'image en a **${r.px.l}**.`,
      aide: `Réduire la taille à ${formaterFr(maxCm, 1)} cm de large ou choisir une image plus grande.` });
  }
  const hz = av('depasse-zone') ?? av('marge-securite');
  if (hz) {
    const { sure } = r.zones, b = r.boite;
    const tient = b.l <= sure.l + 1e-6 && b.h <= sure.h + 1e-6;
    const base = hz.code === 'depasse-zone'
      ? { titre: 'Hors de la zone imprimable', corps: 'Une partie de l\'image sort de la zone imprimable : elle ne sera pas imprimée.' }
      : { titre: 'Hors de la zone sûre', corps: `Une partie de l'image sort de la marge de sécurité de ${formaterFr(r.margeEff, 1)} mm et risque d'être coupée.` };
    const l = Math.floor(r.max.l * 10) / 10;
    A.push({ id: 'hors-zone', bloquante: false, ...base,
      action: tient ? { id: 'replacer', libelle: 'Replacer dans la zone' } : { id: 'ramener', libelle: `Ramener à ${mm1(l)} × ${mm1(Math.floor(r.max.h * 10) / 10)} mm`, largeurMm: l } });
  }
  const fne = av('format-non-etalonne');
  if (fne) A.push({ id: 'format-non-etalonne', bloquante: false, titre: 'Papier non étalonné', corps: fne.message,
    action: { id: 'etalonner', libelle: 'Page de contrôle', versControle: true } });
  if (av('remplir-rogne')) A.push({ id: 'remplir', bloquante: false, titre: 'Mode « Remplir »', corps: av('remplir-rogne').message });
  if (av('sans-profil')) A.push({ id: 'sans-profil', bloquante: false, titre: 'Sans correction',
    corps: 'Sans profil, la taille imprimée peut être plus petite que demandée (souvent de 2 à 3 % avec « Ajuster »). Pour une taille juste à la règle, étalonner l\'imprimante.',
    action: { id: 'etalonner', libelle: 'Étalonner l\'imprimante' } });
  return A;
}

/** Libelle du bouton principal selon les alertes. */
export function libelleBouton(alertes) {
  if (alertes.some((a) => a.bloquante)) return 'Fabriquer le PDF';
  if (alertes.some((a) => a.id === 'nettete')) return 'Fabriquer le PDF quand même';
  if (alertes.some((a) => a.id === 'sans-profil')) return 'Fabriquer le PDF sans correction';
  return 'Fabriquer le PDF';
}
