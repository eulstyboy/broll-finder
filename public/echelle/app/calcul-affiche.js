// Affiche : etat de l'ecran -> estimation instantanee, plan multipage et alertes. Pur (aucun DOM), teste sous Node.
import {
  estimerAffiche, composerAffiche, ErreurImpression, formaterFr, FEUILLES_MAX,
} from '../impression-exacte/index.js';
import { construirePapier } from './calcul.js';
import { mmDepuisTexte } from './calcul-planche.js';
import { pixelsAffiches } from './lecture-image.js';
import { alertesProfil } from './alertes.js';

export const RECOUVREMENTS_UI = [0, 5, 10];
export const ORIENTATIONS_AFFICHE = ['portrait', 'paysage', 'auto'];

/** Texte du resume instantane : « 2 × 2 = 4 feuilles A4 portrait · 383 × 537 mm ». */
export function resumeAffiche(est) {
  const { l, h } = est.tailleFinale;
  return { grille: est.message, taille: `${formaterFr(l, 0)} × ${formaterFr(h, 0)} mm` };
}

/**
 * @param {object} e  { image, papier, perso, orientation:'portrait'|'paysage'|'auto', mode:'largeur'|'hauteur'|'feuilles',
 *   texte, colonnes, unite, recouvrement, croix, profil, marge, seuil }
 * @returns {{papier?, est?, plan?, erreur?, vide?, px?}}
 */
export function calculerAffiche(e) {
  let papier;
  try { papier = construirePapier({ papier: e.papier, orientation: 'portrait', perso: e.perso }); } catch (x) {
    if (x instanceof ErreurImpression) return { erreur: { code: x.code, message: x.message, details: x.details } };
    throw x;
  }
  if (!e.image) return { papier, vide: true };
  const px = pixelsAffiches(e.image);
  let cible;
  if (e.mode === 'feuilles') {
    const n = Number(e.colonnes);
    if (!(Number.isInteger(n) && n >= 1 && n <= 50)) return { papier, px, vide: true };
    cible = { mode: 'feuilles', colonnes: n };
  } else {
    const v = mmDepuisTexte(e.texte, e.unite);
    if (!(v > 0)) return { papier, px, vide: true };
    cible = { mode: e.mode, valeur: v };
  }
  const source = { id: 'img', largeurPx: e.image.largeurPx, hauteurPx: e.image.hauteurPx, orientationExif: e.image.orientationExif };
  const o = { papier, orientation: e.orientation, source, cible, profil: e.profil, recouvrement: e.recouvrement,
    margeSecurite: e.marge, croix: e.croix, seuilPpp: e.seuil };
  try {
    const est = estimerAffiche(o);
    if (!Number.isFinite(est.total) || est.total > FEUILLES_MAX) {
      return { papier, px, est, erreur: { code: 'trop-de-feuilles',
        message: `${Number.isFinite(est.total) ? est.total : 'Trop de'} feuilles : au-delà de ${FEUILLES_MAX}, choisir une taille plus petite ou un plus grand papier.`, details: { total: est.total } } };
    }
    const plan = composerAffiche({ ...o, pageDePlan: true });
    return { papier, px, est, plan };
  } catch (x) {
    if (x instanceof ErreurImpression) return { papier, px, erreur: { code: x.code, message: x.message, details: x.details } };
    throw x;
  }
}

/** Alertes de l'affiche. La nettete est « renforcee » : distance de vue, taille nette maximale, et gravite si < seuil / 2. */
export function alertesAffiche(r, e) {
  const A = [];
  if (r.erreur) {
    A.push({ id: r.erreur.code, bloquante: true,
      titre: r.erreur.code === 'trop-de-feuilles' ? 'Trop de feuilles' : r.erreur.code === 'papier-invalide' ? 'Papier non valide' : 'Taille non valide',
      corps: r.erreur.message });
  }
  if (!r.plan) return A;
  const av = r.plan.avertissements, a = (c) => av.find((x) => x.code === c);
  const n = a('nettete');
  if (n) {
    const d = n.details, rs = r.plan.resume;
    const maxCm = Math.floor((r.px.l * 2.54 / d.seuil) * 10) / 10; // largeur nette maximale
    A.push({ id: 'nettete', bloquante: false,
      titre: d.forte ? 'Affiche très peu nette' : 'Affiche peu nette de près',
      corps: `${n.message}${d.forte ? ' **Les pixels seront bien visibles à distance normale.**' : ''}`,
      aide: `Pour rester à ${d.seuil} ppp : au plus ${formaterFr(maxCm, 1)} cm de large (${formaterFr(maxCm * rs.tailleFinale.h / rs.tailleFinale.l, 1)} de haut), ou choisir une image plus grande.` });
  }
  if (a('feuilles-nombreuses')) A.push({ id: 'feuilles-nombreuses', bloquante: false, titre: 'Beaucoup de feuilles', corps: a('feuilles-nombreuses').message });
  if (a('sans-recouvrement')) A.push({ id: 'sans-recouvrement', bloquante: false, titre: 'Sans recouvrement', corps: a('sans-recouvrement').message });
  if (a('une-feuille')) A.push({ id: 'une-feuille', bloquante: false, titre: 'Une seule feuille', corps: a('une-feuille').message });
  if (a('sans-croix')) A.push({ id: 'sans-croix', bloquante: false, titre: 'Sans croix', corps: a('sans-croix').message });
  A.push(...alertesProfil(av));
  return A;
}
