// Profil d'imprimante : JSON versionne, exportable.
//
// kx, ky : echelle appliquee par le chemin d'impression (mesure / nominal, ex. 0,9717).
// decalage : position (mm, sur la feuille) du coin haut-gauche de la page PDF une fois imprimee (papier de reference).
// blancs : blancs mesures entre bord de feuille et bord de page imprimee (informatif, mm).
import { ErreurImpression } from './unites.js';

export const FORMAT_REGLAGES = 'impression-exacte/reglages';
export const VERSION_FORMAT = 1;

/** Geometrie de la page d'etalonnage A4 (regles de 180 mm). Partagee avec outils/etalonnage-v0.mjs. */
export const REGLE = { longueur: 180, xA0Nominal: 15, yB0Nominal: 58.5 };

const MODES = ['ajuster', 'remplir'];
const SERVICES = ['android', 'hpsmart'];

export function creerProfil({ id, nom, chemin, kx, ky, decalage = { x: 0, y: 0 }, blancs = null,
  papierReference = 'A4', date = new Date().toISOString(), source = 'mesure', notes = '' }) {
  if (!SERVICES.includes(chemin?.service) || !MODES.includes(chemin?.mode)) {
    throw new ErreurImpression('profil-invalide', 'Chemin d\'impression : service android ou hpsmart, mode ajuster ou remplir.');
  }
  if (!(kx > 0.5 && kx < 1.5 && ky > 0.5 && ky < 1.5)) {
    throw new ErreurImpression('profil-invalide', `Correction improbable (kx=${kx}, ky=${ky}) : relevez de nouveau les règles.`);
  }
  return {
    id: id ?? `${nom}-${chemin.service}-${chemin.mode}`.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    nom, chemin: { service: chemin.service, mode: chemin.mode }, kx, ky, decalage, blancs, papierReference,
    creeLe: date, source, notes,
  };
}

/**
 * Calcule le profil depuis les 4 releves de la page d'etalonnage (mm, lus a la regle depuis le bord de la feuille) :
 * xA0 / xA18 : traits 0 et 18 cm de la regle horizontale A ; yB0 / yB18 : idem regle verticale B.
 * Les traits sont nominalement a x = 15 et 195, y = 58,5 et 238,5 sur la page PDF.
 */
export function profilDepuisReleves({ xA0, xA18, yB0, yB18, nom, chemin, blancs = null, papierReference = 'A4', date, notes }) {
  for (const [n, v] of Object.entries({ xA0, xA18, yB0, yB18 })) {
    if (!Number.isFinite(v)) throw new ErreurImpression('releve-invalide', `Relevé ${n} manquant.`);
  }
  const kx = (xA18 - xA0) / REGLE.longueur;
  const ky = (yB18 - yB0) / REGLE.longueur;
  blancs ??= blancsDepuisReleves({ xA0, xA18, yB0, yB18 });
  const decalage = { x: xA0 - kx * REGLE.xA0Nominal, y: yB0 - ky * REGLE.yB0Nominal };
  return creerProfil({ nom, chemin, kx, ky, decalage, blancs, papierReference, date, notes });
}

/**
 * Blancs (mm) entre le bord de la feuille et la page imprimee, derives des 4 releves (decision 14/12) :
 * G = xA0 - 15·kx ; D = 210 - xA18 - 15·kx ; H = yB0 - 58,5·ky ; B = 297 - yB18 - 58,5·ky.
 * Valables pour la page d'etalonnage A4 (regles a x = 15..195, y = 58,5..238,5).
 */
export function blancsDepuisReleves({ xA0, xA18, yB0, yB18 }) {
  const kx = (xA18 - xA0) / REGLE.longueur, ky = (yB18 - yB0) / REGLE.longueur;
  return { gauche: xA0 - REGLE.xA0Nominal * kx, droite: 210 - xA18 - REGLE.xA0Nominal * kx,
    haut: yB0 - REGLE.yB0Nominal * ky, bas: 297 - yB18 - REGLE.yB0Nominal * ky };
}

/**
 * Controle de saisie des 4 releves pour l'ecran d'etalonnage. Ne leve jamais : renvoie la liste des problemes.
 * @param {{xA0?:number,xA18?:number,yB0?:number,yB18?:number}} r  mm, NaN/undefined si champ vide
 * @returns {{ok:boolean, manquants:string[], erreurs:string[], kx?:number, ky?:number, blancs?:object}}
 */
export function analyserReleves(r) {
  const champs = ['xA0', 'xA18', 'yB0', 'yB18'];
  const manquants = champs.filter((c) => !Number.isFinite(r[c]));
  if (manquants.length) return { ok: false, manquants, erreurs: [] };
  const erreurs = [];
  const dx = r.xA18 - r.xA0, dy = r.yB18 - r.yB0;
  const f = (v) => String(Math.round(v * 10) / 10).replace('.', ',');
  if (!(dx > 0)) erreurs.push('Valeur incohérente : xA18 doit être supérieur à xA0.');
  else if (dx < 0.9 * REGLE.longueur || dx > 1.1 * REGLE.longueur) erreurs.push(`L'écart mesuré (${f(dx)} mm) est trop loin de ${REGLE.longueur} mm. Vérifier la mesure.`);
  if (!(dy > 0)) erreurs.push('Valeur incohérente : yB18 doit être supérieur à yB0.');
  else if (dy < 0.9 * REGLE.longueur || dy > 1.1 * REGLE.longueur) erreurs.push(`L'écart mesuré (${f(dy)} mm) est trop loin de ${REGLE.longueur} mm. Vérifier la mesure.`);
  if (erreurs.length) return { ok: false, manquants: [], erreurs };
  return { ok: true, manquants: [], erreurs: [], kx: dx / REGLE.longueur, ky: dy / REGLE.longueur, blancs: blancsDepuisReleves(r) };
}

/** Releves conserves (14/12/2026, A4, Android + Ajuster), essais 1 et 1 bis, en mm depuis le bord de la feuille. */
export const RELEVES_TANGO_X = Object.freeze([
  Object.freeze({ essai: '1', xA0: 18.1, xA18: 193, yB0: 60, yB18: 234.5 }),
  Object.freeze({ essai: '1 bis', xA0: 16.9, xA18: 191.8, yB0: 59.8, yB18: 234.5 }),
]);
const moy = (c) => RELEVES_TANGO_X.reduce((s, r) => s + r[c], 0) / RELEVES_TANGO_X.length;

/** Profil fourni : moyenne des deux essais, calculee par profilDepuisReleves (kx ≈ 0,9717, ky ≈ 0,9700, decalage ≈ 2,9 / 3,15). */
export const PROFIL_TANGO_X = Object.freeze(profilDepuisReleves({
  xA0: moy('xA0'), xA18: moy('xA18'), yB0: moy('yB0'), yB18: moy('yB18'),
  nom: 'HP Tango X', chemin: { service: 'android', mode: 'ajuster' }, date: '2026-12-14T00:00:00.000Z',
  notes: "Moyenne des essais 1 et 1 bis (A4, Android + Ajuster). Décalage latéral variable d'environ 1 mm d'une feuille à l'autre.",
}));

/** Document exportable : { format, version, exporteLe, profils, preferences }. */
export function exporterReglages({ profils, preferences = {}, date = new Date().toISOString() }) {
  return JSON.stringify({ format: FORMAT_REGLAGES, version: VERSION_FORMAT, exporteLe: date, profils, preferences }, null, 2);
}

/** Lit un export (texte ou objet), le migre vers la version courante et le valide. */
export function importerReglages(entree) {
  const j = typeof entree === 'string' ? JSON.parse(entree) : entree;
  if (j?.format !== FORMAT_REGLAGES) throw new ErreurImpression('import-invalide', 'Ce fichier n\'est pas un export de réglages Échelle.');
  const m = migrer(j);
  m.profils = m.profils.map((p) => creerProfil({ ...p, date: p.creeLe }));
  return m;
}

/** Migration de version en version ; ne casse jamais un ancien fichier. */
export function migrer(j) {
  let v = j.version ?? 1;
  if (v > VERSION_FORMAT) throw new ErreurImpression('import-trop-recent', `Fichier de version ${v} : mettez l'appli à jour.`);
  return { ...j, version: VERSION_FORMAT, profils: j.profils ?? [], preferences: j.preferences ?? {} };
}
