// Affiche : un grand visuel decoupe sur plusieurs feuilles. Fonctions pures, mm REELS (espace papier, avant correction).
// Le plan produit a le meme format que composerImageSeule / composerPlanche : rendu/pdf.js le dessine avec la meme
// matrice kx, ky sur chaque page. L'image est incrustee UNE fois et reutilisee sur toutes les pages (decoupe = clip).
//
// L'idee (en une phrase) : on coupe l'affiche comme un gateau en colonnes et en rangees de meme taille ; chaque feuille
// imprime sa part, plus une petite bande de part et d'autre de chaque coupure, et une croix posee SUR la coupure.
// A l'assemblage, la feuille de droite (ou du dessous) est coupee sur sa ligne et posee sur sa voisine : les deux
// moities de chaque croix doivent se prolonger. On n'aligne jamais sur le bord du papier (decalage ±1 mm par feuille) :
// les reperes sont imprimes avec l'image, ils subissent exactement le meme decalage qu'elle.
//
//   colonne 1            colonne 2
//   ┌──────────────┬─┐  ┌─┬──────────────┐
//   │  part A1     │b│  │b│  part A2     │   b = bande de recouvrement (r/2 de chaque cote de la coupure)
//   │            ──┼─┼──┼─┼──  croix     │   la croix est centree sur la coupure, presente sur les deux feuilles
//   └──────────────┴─┘  └─┴──────────────┘
//                   ^ ligne de raccord (coupure) : « couper ici » sur A2, « bord de A2 ici » sur A1
import { ErreurImpression, EPS, formaterFr, MM_PAR_POUCE, PT_PAR_MM } from './unites.js';
import { orientationEchangeLesCotes } from './exif.js';
import { transformation, zoneVisible, retrait, rect, MARGE_SECURITE_DEFAUT } from './correction.js';
import { papier as papierNomme, papierPersonnalise } from './papiers.js';
import { SEUIL_PPP_DEFAUT } from './nettete.js';
import { aplatir, boiteDessins } from './vectoriel.js';

export const RECOUVREMENT_DEFAUT = 5;           // mm
export const RECOUVREMENTS = Object.freeze([0, 5, 10]); // choix proposes par l'interface (le moteur accepte 0..20)
/** Croix d'alignement : bras de `bras` mm de chaque cote du centre, petit cercle, trait noir sur halo blanc. */
export const CROIX = Object.freeze({ bras: 2.5, rayon: 1.2, trait: 0.1, halo: 0.35, pasMax: 100 });
export const LIGNE_RACCORD = Object.freeze({ trait: 0.1, halo: 0.35 });
/** Bandeau de numero sous l'image de chaque feuille (cache par la feuille du dessous, ou coupe avec le blanc). */
export const ETIQUETTE = Object.freeze({ hauteur: 7, ligne1: 3.2, ligne2: 6.2, corps1: 7, corps2: 5.5 });
export const FEUILLES_NOMBREUSES = 20;
export const FEUILLES_MAX = 400;
/** 1 minute d'angle (acuite visuelle courante) : un pixel de pas p (mm) se fond a partir de p / tan(1') ≈ 3438·p. */
export const DISTANCE_PAR_PAS = 1 / Math.tan(Math.PI / (180 * 60));

const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;
const largeurTexte = (s, corps) => (0.6 * corps * s.length) / PT_PAR_MM; // Courier : chasse fixe 0,6 em

// ---------------------------------------------------------------------------------------------------------------
// Numerotation : LETTRE = rangee (A en haut), CHIFFRE = colonne (1 a gauche). A1 = coin haut-gauche.
// Ordre des feuilles dans le PDF = ordre de lecture : A1, A2, A3, B1, B2...

/** 0 -> A, 25 -> Z, 26 -> AA, 27 -> AB... */
export function lettreRangee(i) {
  let s = '', n = i + 1;
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
export const nomFeuille = (ligne, colonne) => `${lettreRangee(ligne)}${colonne + 1}`;

// ---------------------------------------------------------------------------------------------------------------
// Decoupage le long d'un axe.
// A : place disponible sur une feuille le long de l'axe (zone sure). p : reserve de chaque cote d'une coupure
// interieure = max(r/2, bras de croix) : la demi-bande de recouvrement, et le debord eventuel de la croix.
// Une feuille d'extremite perd p (une coupure), une feuille du milieu 2p.

/** Plus grande longueur d'affiche couverte par n feuilles : A si n = 1, sinon n·A − 2(n−1)·p. */
export function capaciteAxe(n, A, p) {
  return n <= 1 ? A : n * A - 2 * (n - 1) * p;
}

/** Plus petit n tel que capaciteAxe(n) >= L. */
export function feuillesNecessaires(L, A, p) {
  if (L <= A + EPS) return 1;
  if (A - 2 * p <= EPS) return Infinity;
  return Math.max(2, Math.ceil((L - 2 * p) / (A - 2 * p) - 1e-9));
}

/**
 * Repartition de L en n parts visibles. Parts EGALES (L/n) si chaque feuille peut les porter ; sinon parts
 * proportionnelles a la capacite de chaque feuille (les deux feuilles d'extremite, qui n'ont qu'une coupure, prennent
 * p de plus). Jamais de derniere colonne minuscule : l'ecart entre deux parts est au plus 2p·L/capacite (≈ 5 mm).
 * @returns {{parts:number[], bornes:number[], mode:'egal'|'proportionnel'}}  bornes : 0 = b0 < b1 < ... < bn = L
 */
export function repartir(L, n, A, p) {
  const cap = (j) => A - p * ((j > 0 ? 1 : 0) + (j < n - 1 ? 1 : 0));
  const caps = Array.from({ length: n }, (_, j) => cap(j));
  let parts, mode;
  if (caps.every((c) => L / n <= c + EPS)) { parts = caps.map(() => L / n); mode = 'egal'; } else {
    const S = caps.reduce((s, c) => s + c, 0);
    parts = caps.map((c) => (c * L) / S); mode = 'proportionnel';
  }
  const bornes = [0];
  for (let j = 0; j < n - 1; j++) bornes.push(bornes[j] + parts[j]);
  bornes.push(L);
  return { parts, bornes, mode };
}

// ---------------------------------------------------------------------------------------------------------------
// Entrees

function pixelsAffiches(source) {
  if (!source || !(source.largeurPx > 0 && source.hauteurPx > 0)) throw new ErreurImpression('source-invalide', 'Image : dimensions en pixels manquantes.');
  const exif = source.orientationExif ?? 1;
  const ech = orientationEchangeLesCotes(exif);
  return { exif, l: ech ? source.hauteurPx : source.largeurPx, h: ech ? source.largeurPx : source.hauteurPx };
}

/**
 * Ce que l'on decoupe : une image (pixels) ou un contenu VECTORIEL (mm reels). Pour un contenu vectoriel, le
 * « visuel » est la boite du dessin (geometrie a l'echelle s) agrandie de m = demi-trait le plus epais sur chaque
 * bord : aucun trait ne depasse, et les epaisseurs restent reelles quelle que soit l'echelle.
 */
function visuelAffiche({ source, contenu, contenuId }) {
  if (contenu) {
    const { dessins } = aplatir(contenu);
    const bg = boiteDessins(dessins, false), traitMax = boiteDessins(dessins, true).traitMax;
    return { vectoriel: true, id: contenuId ?? contenu.id ?? 'vectoriel', contenu, bg, m: traitMax / 2, ratio: (bg.l + traitMax) / (bg.h + traitMax), exif: 1 };
  }
  const px = pixelsAffiches(source);
  return { vectoriel: false, ...px, ratio: px.l / px.h };
}

/** Taille finale d'un contenu vectoriel : echelle s, puis L = bg.l·s + 2m. Cible par defaut : taille reelle. */
function tailleVectorielle(cible, g, v) {
  const exige = (ok, msg) => { if (!ok) throw new ErreurImpression('taille-invalide', msg); };
  const m2 = 2 * v.m, { bg } = v;
  let s;
  switch (cible?.mode ?? 'reel') {
    case 'reel': s = 1; break;
    case 'echelle': exige(cible.valeur > 0, 'Échelle invalide.'); s = cible.valeur; break;
    case 'largeur': exige(cible.valeur > m2 && bg.l > 0, 'Largeur finale invalide.'); s = (cible.valeur - m2) / bg.l; break;
    case 'hauteur': exige(cible.valeur > m2 && bg.h > 0, 'Hauteur finale invalide.'); s = (cible.valeur - m2) / bg.h; break;
    case 'feuilles': {
      const { colonnes: nc, lignes: nr } = cible;
      exige(Number.isInteger(nc) && nc >= 1 && nc <= 50, 'Nombre de feuilles en largeur : un entier entre 1 et 50.');
      exige(nr === undefined || (Number.isInteger(nr) && nr >= 1 && nr <= 50), 'Nombre de feuilles en hauteur : un entier entre 1 et 50.');
      s = bg.l > 0 ? (capaciteAxe(nc, g.Ax, g.p) - m2) / bg.l : Infinity;
      if (nr !== undefined && bg.h > 0) s = Math.min(s, (capaciteAxe(nr, g.Ay, g.p) - m2) / bg.h);
      exige(s > 0 && Number.isFinite(s), 'Grille trop petite pour ce dessin.');
      break;
    }
    default: throw new ErreurImpression('taille-invalide', 'Cible vectorielle : { mode: "reel" | "echelle" | "largeur" | "hauteur" | "feuilles" }.');
  }
  return { l: bg.l * s + m2, h: bg.h * s + m2, s };
}

/** Le meme papier, tourne d'un quart de tour (A4 portrait <-> A4 paysage ; perso : cotes echanges). */
export function papierTourne(p) {
  if (p.nom === 'perso') return papierPersonnalise(p.hauteur, p.largeur);
  return papierNomme(p.nom, p.orientation === 'paysage' ? 'portrait' : 'paysage');
}

/** Zones et reserves pour un papier. */
function geometrie(papier, profil, margeSecurite, recouvrement, croix) {
  const t = transformation(profil, papier);
  const zone = zoneVisible(papier, t);
  const sure = retrait(zone, margeSecurite);
  const p = croix ? Math.max(recouvrement / 2, CROIX.bras) : recouvrement / 2;
  const Ax = sure.l, Ay = sure.h - ETIQUETTE.hauteur;
  return { papier, t, zone, sure, p, Ax, Ay };
}

function verifierOptions({ recouvrement, margeSecurite }) {
  if (!(Number.isFinite(recouvrement) && recouvrement >= 0 && recouvrement <= 20)) {
    throw new ErreurImpression('recouvrement-invalide', 'Recouvrement : entre 0 et 20 mm (0, 5 ou 10 conseillés).');
  }
  if (!(Number.isFinite(margeSecurite) && margeSecurite >= 0 && margeSecurite <= 50)) {
    throw new ErreurImpression('marge-invalide', 'Marge de sécurité : entre 0 et 50 mm.');
  }
}

/** Taille finale (mm) pour une cible, sur une geometrie donnee (la cible « feuilles » depend du papier). */
function tailleFinale(cible, ratio, g, v) {
  if (v?.vectoriel) return tailleVectorielle(cible, g, v);
  const exige = (ok, msg) => { if (!ok) throw new ErreurImpression('taille-invalide', msg); };
  switch (cible?.mode) {
    case 'largeur': exige(cible.valeur > 0, 'Largeur finale invalide.'); return { l: cible.valeur, h: cible.valeur / ratio };
    case 'hauteur': exige(cible.valeur > 0, 'Hauteur finale invalide.'); return { l: cible.valeur * ratio, h: cible.valeur };
    case 'feuilles': {
      const { colonnes: nc, lignes: nr } = cible;
      exige(Number.isInteger(nc) && nc >= 1 && nc <= 50, 'Nombre de feuilles en largeur : un entier entre 1 et 50.');
      exige(nr === undefined || (Number.isInteger(nr) && nr >= 1 && nr <= 50), 'Nombre de feuilles en hauteur : un entier entre 1 et 50.');
      let l = capaciteAxe(nc, g.Ax, g.p);
      if (nr !== undefined) l = Math.min(l, capaciteAxe(nr, g.Ay, g.p) * ratio);
      return { l, h: l / ratio };
    }
    default: throw new ErreurImpression('taille-invalide', 'Cible : { mode: "largeur" | "hauteur", valeur } ou { mode: "feuilles", colonnes }.');
  }
}

function evaluer(g, cible, ratio, v) {
  if (g.sure.l <= 0 || g.Ay <= 0) throw new ErreurImpression('zone-vide', `Il ne reste aucune place utile sur ${g.papier.libelle}.`);
  if (g.Ax - 2 * g.p <= EPS || g.Ay - 2 * g.p <= EPS) {
    throw new ErreurImpression('zone-trop-petite', `${g.papier.libelle} est trop petit pour une affiche avec ce recouvrement.`);
  }
  const { l, h, s } = tailleFinale(cible, ratio, g, v);
  const colonnes = feuillesNecessaires(l, g.Ax, g.p), lignes = feuillesNecessaires(h, g.Ay, g.p);
  return { g, l, h, s, colonnes, lignes, total: colonnes * lignes };
}

const libelleOrientation = (p) => (p.orientation === 'paysage' ? 'paysage' : 'portrait');
export const messageGrille = (nc, nr, papier) =>
  `${nc} × ${nr} = ${pluriel(nc * nr, 'feuille')} ${papier.libelle}${papier.nom === 'perso' ? '' : ` ${libelleOrientation(papier)}`}`;

/** ppp effectifs sur la taille finale et distance de vue a partir de laquelle l'oeil ne distingue plus les pixels. */
export function netteteAffiche({ pxL, pxH, l, h, seuil = SEUIL_PPP_DEFAUT }) {
  const ppp = Math.min(pxL / (l / MM_PAR_POUCE), pxH / (h / MM_PAR_POUCE));
  const distanceVue = (MM_PAR_POUCE / ppp) * DISTANCE_PAR_PAS; // mm
  const pixelsMini = Math.ceil((seuil * l) / MM_PAR_POUCE);
  const fmtDist = (d) => (d >= 1000 ? `${formaterFr(d / 1000, 1)} m` : `${Math.round(d / 10)} cm`);
  const avertissements = ppp < seuil - 1e-9 ? [{
    code: 'nettete',
    message: `Affiche peu nette de près : ${Math.round(ppp)} ppp sur ${formaterFr(l / 10)} × ${formaterFr(h / 10)} cm (seuil ${seuil}). `
      + `Elle paraîtra nette vue à partir d'environ ${fmtDist(distanceVue)}. Pour ${seuil} ppp, il faudrait ${pixelsMini} pixels de large.`,
    details: { ppp, seuil, pixelsMini, distanceVue, forte: ppp < seuil / 2 },
  }] : [];
  return { ppp, distanceVue, distanceVueTexte: fmtDist(distanceVue), avertissements };
}

/**
 * Estimation instantanee (a chaque frappe) : grille, nombre de feuilles, taille finale, nettete. Ne fabrique aucun element.
 * @param {object} o  memes options que composerAffiche
 * @returns {{colonnes:number, lignes:number, total:number, message:string, papier:object, orientation:string,
 *   tailleFinale:{l:number,h:number}, ppp:number, distanceVue:number, candidats:object[]}}
 */
export function estimerAffiche({ papier, orientation, source, contenu, contenuId, cible, profil = null, recouvrement = RECOUVREMENT_DEFAUT,
  margeSecurite = MARGE_SECURITE_DEFAUT, croix = true, seuilPpp = SEUIL_PPP_DEFAUT }) {
  verifierOptions({ recouvrement, margeSecurite });
  const v = visuelAffiche({ source, contenu, contenuId });
  const px = v;
  const ratio = v.ratio;
  let papiers;
  if (orientation === 'auto') papiers = [papier, papierTourne(papier)];
  else if (orientation === 'portrait' || orientation === 'paysage') {
    papiers = [libelleOrientation(papier) === orientation || papier.largeur === papier.hauteur ? papier : papierTourne(papier)];
  } else papiers = [papier];

  const candidats = papiers.map((pa) => evaluer(geometrie(pa, profil, margeSecurite, recouvrement, croix), cible, ratio, v));
  // Choix : le moins de feuilles ; a egalite, la plus grande affiche (cible « feuilles »), puis le papier tel que donne.
  const best = candidats.reduce((a, b) => (b.total < a.total || (b.total === a.total && b.l > a.l + 0.05) ? b : a));
  const n = v.vectoriel ? { ppp: null, distanceVue: null } : netteteAffiche({ pxL: px.l, pxH: px.h, l: best.l, h: best.h, seuil: seuilPpp });
  const pa = best.g.papier;
  return {
    colonnes: best.colonnes, lignes: best.lignes, total: best.total,
    message: Number.isFinite(best.total) ? messageGrille(best.colonnes, best.lignes, pa) : 'Trop de feuilles',
    papier: pa, orientation: libelleOrientation(pa), tailleFinale: { l: best.l, h: best.h },
    ppp: n.ppp, distanceVue: n.distanceVue, ...(v.vectoriel ? { echelle: best.s } : {}),
    candidats: candidats.map((c) => ({ orientation: libelleOrientation(c.g.papier), colonnes: c.colonnes, lignes: c.lignes, total: c.total,
      tailleFinale: { l: c.l, h: c.h } })),
    _interne: { best, px, ratio, v },
  };
}

/**
 * Plus grande affiche qui tient sur nc × nr feuilles (mm), sans contrainte de proportions : utile pour fabriquer une
 * image « qui remplit au mieux » une grille donnee.
 */
export function capaciteGrille({ papier, profil = null, colonnes, lignes, recouvrement = RECOUVREMENT_DEFAUT,
  margeSecurite = MARGE_SECURITE_DEFAUT, croix = true }) {
  verifierOptions({ recouvrement, margeSecurite });
  const g = geometrie(papier, profil, margeSecurite, recouvrement, croix);
  return { l: capaciteAxe(colonnes, g.Ax, g.p), h: capaciteAxe(lignes, g.Ay, g.p), reserve: g.p, zoneSure: g.sure };
}

// ---------------------------------------------------------------------------------------------------------------
// Elements de dessin (mm papier)

const trait = (de, a, role, extra = {}) => [
  { type: 'ligne', role: `${role}-halo`, de, a, epaisseur: LIGNE_RACCORD.halo, couleur: 1, ...extra },
  { type: 'ligne', role, de, a, epaisseur: LIGNE_RACCORD.trait, couleur: 0, ...extra },
];

/** Croix d'alignement centree en (x, y) papier ; `point` = meme point en mm de l'affiche (pour les tests et l'apercu). */
function croixAlignement(x, y, point) {
  const b = CROIX.bras, info = { point };
  return [
    { type: 'ligne', role: 'croix-halo', de: [x - b, y], a: [x + b, y], epaisseur: CROIX.halo, couleur: 1, ...info },
    { type: 'ligne', role: 'croix-halo', de: [x, y - b], a: [x, y + b], epaisseur: CROIX.halo, couleur: 1, ...info },
    { type: 'cercle', role: 'croix-halo', centre: [x, y], rayon: CROIX.rayon, epaisseur: CROIX.halo, couleur: 1, ...info },
    { type: 'ligne', role: 'croix', de: [x - b, y], a: [x + b, y], epaisseur: CROIX.trait, couleur: 0, ...info },
    { type: 'ligne', role: 'croix', de: [x, y - b], a: [x, y + b], epaisseur: CROIX.trait, couleur: 0, ...info },
    { type: 'cercle', role: 'croix', centre: [x, y], rayon: CROIX.rayon, epaisseur: CROIX.trait, couleur: 0, ...info },
  ];
}

/** Points des croix, en mm de l'affiche : le long de chaque coupure (1 croix par tranche de 100 mm, au milieu des
 * tranches) et a chaque carrefour de 4 feuilles. Chaque point est imprime sur toutes les feuilles qui le contiennent. */
export function pointsCroix(bx, by) {
  const pts = [];
  const nc = bx.length - 1, nr = by.length - 1;
  const le_long = (b0, b1) => {
    const n = Math.max(1, Math.round((b1 - b0) / CROIX.pasMax));
    return Array.from({ length: n }, (_, m) => b0 + ((b1 - b0) * (m + 0.5)) / n);
  };
  for (let k = 1; k < nc; k++) for (let i = 0; i < nr; i++) for (const y of le_long(by[i], by[i + 1])) pts.push([bx[k], y]);
  for (let k = 1; k < nr; k++) for (let j = 0; j < nc; j++) for (const x of le_long(bx[j], bx[j + 1])) pts.push([x, by[k]]);
  for (let k = 1; k < nc; k++) for (let m = 1; m < nr; m++) pts.push([bx[k], by[m]]);
  return pts;
}

const contient = (r, [x, y]) => x >= r.x - EPS && x <= r.x + r.l + EPS && y >= r.y - EPS && y <= r.y + r.h + EPS;

// ---------------------------------------------------------------------------------------------------------------
// Composition

/**
 * Affiche sur plusieurs feuilles.
 * @param {object} o
 * @param {object} o.papier       papier (papiers.js) ; son orientation sert si `orientation` est absent
 * @param {'portrait'|'paysage'|'auto'} [o.orientation]  auto = celle qui demande le moins de feuilles
 * @param {{id:string,largeurPx:number,hauteurPx:number,orientationExif?:number}} o.source  pixels du FICHIER
 * @param {{mode:'largeur'|'hauteur',valeur:number}|{mode:'feuilles',colonnes:number,lignes?:number}} o.cible
 *        taille finale en mm (proportions gardees) ou nombre de feuilles en largeur (plus grande affiche possible)
 * @param {object|null} [o.profil]
 * @param {number} [o.recouvrement]  mm, 0..20 (defaut 5 ; l'interface propose 0, 5, 10)
 * @param {number} [o.margeSecurite] mm en retrait de la zone imprimable (defaut 5)
 * @param {boolean} [o.croix]        croix d'alignement (defaut oui)
 * @param {boolean} [o.pageDePlan]   page de plan a la fin (defaut oui)
 * @param {number} [o.seuilPpp]
 */
export function composerAffiche(o) {
  const { source, profil = null, recouvrement: r = RECOUVREMENT_DEFAUT, margeSecurite = MARGE_SECURITE_DEFAUT,
    croix = true, pageDePlan = true, seuilPpp = SEUIL_PPP_DEFAUT } = o;
  const est = estimerAffiche({ ...o, recouvrement: r, margeSecurite, croix, seuilPpp });
  const { best, px, v: vis } = est._interne;
  // Contenu vectoriel : echelle s et position de son origine pour que sa boite (trait compris) tombe en (x, y)
  const posVec = (x, y, s, sTrait = 1) => [x + sTrait * vis.m - vis.bg.x * s, y + sTrait * vis.m - vis.bg.y * s];
  const { g, l: L, h: H, colonnes: nc, lignes: nr, total: N } = best;
  if (!Number.isFinite(N) || N > FEUILLES_MAX) {
    throw new ErreurImpression('trop-de-feuilles', `${Number.isFinite(N) ? N : 'Trop de'} feuilles : au-delà de ${FEUILLES_MAX}, choisissez une taille plus petite ou un plus grand papier.`, { total: N });
  }
  const { papier, t, zone, sure, p, Ax, Ay } = g;
  const E = ETIQUETTE.hauteur;
  const rx = repartir(L, nc, Ax, p), ry = repartir(H, nr, Ay, p);
  const bx = rx.bornes, by = ry.bornes;
  const croixPts = croix ? pointsCroix(bx, by) : [];
  const fmtCm = (v) => formaterFr(v / 10, 1);
  const titre = `Affiche ${fmtCm(L)} × ${fmtCm(H)} cm`;

  const feuilles = [];
  const pages = [];
  for (let i = 0; i < nr; i++) {
    for (let j = 0; j < nc; j++) {
      const nom = nomFeuille(i, j);
      const cote = { gauche: j > 0, droite: j < nc - 1, haut: i > 0, bas: i < nr - 1 };
      const h2 = r / 2;
      // partie imprimee (mm de l'affiche) = part visible + demi-bande de recouvrement de chaque cote interieur
      const visible = rect(bx[j], by[i], bx[j + 1] - bx[j], by[i + 1] - by[i]);
      const u0 = bx[j] - (cote.gauche ? h2 : 0), u1 = bx[j + 1] + (cote.droite ? h2 : 0);
      const v0 = by[i] - (cote.haut ? h2 : 0), v1 = by[i + 1] + (cote.bas ? h2 : 0);
      const imprime = rect(u0, v0, u1 - u0, v1 - v0);
      // bloc = reserves + image + bandeau, centre dans la zone sure
      const bw = visible.l + p * ((cote.gauche ? 1 : 0) + (cote.droite ? 1 : 0));
      const bh = visible.h + p * ((cote.haut ? 1 : 0) + (cote.bas ? 1 : 0)) + E;
      const blocX = sure.x + (sure.l - bw) / 2, blocY = sure.y + (sure.h - bh) / 2;
      const imgX = blocX + (cote.gauche ? p - h2 : 0), imgY = blocY + (cote.haut ? p - h2 : 0);
      const ox = imgX - u0, oy = imgY - v0; // affiche (u, v) -> feuille (u + ox, v + oy)
      const decoupe = rect(imgX, imgY, imprime.l, imprime.h);

      const elements = [vis.vectoriel
        ? { type: 'vectoriel', id: nom, source: vis.id, echelle: best.s, origine: posVec(ox, oy, best.s), boite: rect(ox, oy, L, H), decoupe }
        : { type: 'image', id: nom, source: source.id, orientationExif: px.exif, boite: rect(ox, oy, L, H), decoupe }];
      // lignes de raccord, sur toute la zone sure (pour couper a la regle)
      const xs0 = sure.x, xs1 = sure.x + sure.l, ys0 = sure.y, ys1 = sure.y + sure.h;
      if (cote.gauche) elements.push(...trait([ox + bx[j], ys0], [ox + bx[j], ys1], 'raccord', { cote: 'gauche', action: 'couper' }));
      if (cote.haut) elements.push(...trait([xs0, oy + by[i]], [xs1, oy + by[i]], 'raccord', { cote: 'haut', action: 'couper' }));
      if (cote.droite) elements.push(...trait([ox + bx[j + 1], ys0], [ox + bx[j + 1], ys1], 'raccord', { cote: 'droite', action: 'poser' }));
      if (cote.bas) elements.push(...trait([xs0, oy + by[i + 1]], [xs1, oy + by[i + 1]], 'raccord', { cote: 'bas', action: 'poser' }));
      // croix
      const sesCroix = croixPts.filter((q) => contient(imprime, q));
      for (const q of sesCroix) elements.push(...croixAlignement(q[0] + ox, q[1] + oy, q));
      // bandeau : numero, voisines, rappel
      const voisins = { gauche: cote.gauche ? nomFeuille(i, j - 1) : null, droite: cote.droite ? nomFeuille(i, j + 1) : null,
        haut: cote.haut ? nomFeuille(i - 1, j) : null, bas: cote.bas ? nomFeuille(i + 1, j) : null };
      const v = (n) => n ?? 'bord';
      const ligne1 = `${nom}    <- ${v(voisins.gauche)} | ${v(voisins.droite)} ->    haut : ${v(voisins.haut)} · bas : ${v(voisins.bas)}`;
      const k = i * nc + j + 1;
      let ligne2 = `Échelle · ${titre} · ${messageGrille(nc, nr, papier)} · feuille ${k}/${N} · recouvrement ${formaterFr(r)} mm`;
      if (largeurTexte(ligne2, ETIQUETTE.corps2) > bw) ligne2 = `${titre} · feuille ${k}/${N}`;
      const yb = blocY + bh - E, cx = blocX + bw / 2;
      elements.push(
        { type: 'texte', role: 'numero', texte: largeurTexte(ligne1, ETIQUETTE.corps1) > bw ? `${nom}  <-${v(voisins.gauche)}|${v(voisins.droite)}->  ^${v(voisins.haut)} v${v(voisins.bas)}` : ligne1,
          pos: [cx, yb + ETIQUETTE.ligne1], corps: ETIQUETTE.corps1, ancre: 'milieu', gras: true },
        { type: 'texte', role: 'legende', texte: ligne2, pos: [cx, yb + ETIQUETTE.ligne2], corps: ETIQUETTE.corps2, ancre: 'milieu' },
      );
      pages.push({ papier, transfo: { kx: t.kx, ky: t.ky, tx: t.tx, ty: t.ty }, corrige: t.corrige, zoneVisible: zone, zoneSure: sure,
        role: 'feuille', nom, elements });
      feuilles.push({ nom, ligne: i, colonne: j, page: pages.length - 1, visible, imprime, surFeuille: decoupe,
        decalage: { x: ox, y: oy }, voisins, voisinsTexte: `${voisins.gauche ? `← ${voisins.gauche}` : ''}${voisins.gauche && voisins.droite ? ' | ' : ''}${voisins.droite ? `${voisins.droite} →` : ''}`,
        croix: sesCroix });
    }
  }

  // Avertissements
  const avertissements = [...t.avertissements];
  const net = vis.vectoriel ? { ppp: null, distanceVue: null, distanceVueTexte: null, avertissements: [] }
    : netteteAffiche({ pxL: px.l, pxH: px.h, l: L, h: H, seuil: seuilPpp });
  avertissements.push(...net.avertissements);
  if (vis.vectoriel) avertissements.push(...aplatir(vis.contenu, { echelle: best.s }).avertissements);
  if (N > FEUILLES_NOMBREUSES) {
    avertissements.push({ code: 'feuilles-nombreuses', details: { total: N },
      message: `${N} feuilles : c'est beaucoup à assembler. Un papier plus grand ou une taille plus petite en demanderait moins.` });
  }
  if (N === 1) avertissements.push({ code: 'une-feuille', details: {}, message: 'L\'affiche tient sur une seule feuille : le mode « une image » suffit.' });
  if (r === 0) {
    avertissements.push({ code: 'sans-recouvrement', details: {},
      message: 'Recouvrement 0 : il faut couper exactement sur la ligne, la moindre erreur laisse un filet blanc. 5 mm est plus sûr.' });
  }
  if (!croix) avertissements.push({ code: 'sans-croix', details: {}, message: 'Sans croix, l\'alignement se fait à l\'œil sur l\'image.' });

  const resume = {
    message: messageGrille(nc, nr, papier), colonnes: nc, lignes: nr, total: N, orientation: libelleOrientation(papier),
    tailleFinale: { l: L, h: H }, ppp: net.ppp, distanceVue: net.distanceVue, distanceVueTexte: net.distanceVueTexte,
    recouvrement: r, margeSecurite, reserve: p, zoneSure: sure,
    repartition: { colonnes: rx.parts, lignes: ry.parts, mode: rx.mode === 'egal' && ry.mode === 'egal' ? 'egal' : 'proportionnel', bornesX: bx, bornesY: by },
    correction: { kx: t.kx, ky: t.ky }, numerotation: 'lettre = rangée (A en haut), chiffre = colonne (1 à gauche)',
    ordre: feuilles.map((f) => f.nom), feuilles, candidats: est.candidats,
    // Budget d'erreur : ±0,3 % sur k (lecture d'une regle de 180 mm au demi-mm) -> erreur possible sur la taille totale
    incertitudeTotale: { l: 0.003 * L, h: 0.003 * H },
    ...(vis.vectoriel ? { echelle: best.s, boiteDessin: { l: vis.bg.l * best.s, h: vis.bg.h * best.s }, demiTrait: vis.m } : {}),
  };

  const plan = {
    version: 1, type: 'affiche',
    nomFichier: `echelle_affiche_${fmtCm(L)}x${fmtCm(H)}cm_${nc}x${nr}_${papier.fichier}.pdf`,
    pages, avertissements, resume,
  };
  if (vis.vectoriel) plan.contenus = { [vis.id]: vis.contenu };
  const miniature = (mini, s) => (vis.vectoriel
    ? { type: 'vectoriel', id: 'plan', source: vis.id, echelle: best.s * s, origine: posVec(mini.x, mini.y, best.s * s, s), boite: mini, role: 'miniature' }
    : { type: 'image', id: 'plan', source: source.id, orientationExif: px.exif, boite: mini, role: 'miniature' });
  if (pageDePlan) pages.push(pagePlan({ papier, t, zone, sure, L, H, nc, nr, N, r, feuilles, miniature, profil, rx, ry, titre }));
  return plan;
}

// ---------------------------------------------------------------------------------------------------------------
// Page de plan : miniature de l'affiche, grille numerotee, taille finale, ordre d'assemblage.

function pagePlan({ papier, t, zone, sure, L, H, nc, nr, N, r, feuilles, miniature, profil, rx, ry, titre }) {
  const el = [];
  const mmTxt = (v) => formaterFr(v, 1);
  const egal = rx.mode === 'egal' && ry.mode === 'egal';
  const nomProfil = profil ? `profil « ${profil.nom} » (×${(1 / t.kx).toFixed(4)} en largeur, ×${(1 / t.ky).toFixed(4)} en hauteur)` : 'sans profil : aucune correction';
  const entete = [
    `${titre} · ${messageGrille(nc, nr, papier)} · recouvrement ${formaterFr(r)} mm`,
    `Correction : ${nomProfil}`,
  ];
  const consignes = [
    'Lettre = rangée (A en haut), chiffre = colonne (1 à gauche). Ordre : A1, A2... puis B1, B2...',
    '1. Coupez chaque feuille sur sa ligne de GAUCHE (sauf colonne 1) et sur sa ligne du HAUT (sauf rangée A).',
    '2. Posez A1. Chaque feuille suivante recouvre sa voisine de gauche et celle du dessus.',
    '3. Posez le bord coupé exactement sur la ligne de la voisine : les demi-croix et les demi-cercles',
    '   doivent se prolonger (cercles entiers, traits continus). Ne vous fiez jamais au bord du papier.',
    '4. Fixez au dos avec du ruban adhésif, puis coupez le blanc autour de l\'affiche, au bord de l\'image.',
    `Contrôle à la règle : largeur ${mmTxt(L)} mm, hauteur ${mmTxt(H)} mm (à 2 mm près).`,
    egal ? `Partie visible de chaque feuille, entre ses lignes : ${mmTxt(rx.parts[0])} × ${mmTxt(ry.parts[0])} mm.`
      : `Parties visibles : colonnes ${rx.parts.map(mmTxt).join(' / ')} mm ; rangées ${ry.parts.map(mmTxt).join(' / ')} mm.`,
  ];
  const plusLongue = Math.max(...[...entete, ...consignes].map((s) => s.length));
  const corps = Math.min(7, (sure.l * PT_PAR_MM) / (0.6 * plusLongue));
  const lh = (corps / PT_PAR_MM) * 1.45;
  let y = sure.y + 5;
  el.push({ type: 'texte', role: 'titre', texte: 'ÉCHELLE · plan d\'assemblage', pos: [sure.x, y], corps: Math.min(11, corps * 1.5), gras: true, ancre: 'debut' });
  y += lh * 1.6;
  for (const s of entete) { el.push({ type: 'texte', role: 'entete', texte: s, pos: [sure.x, y], corps, ancre: 'debut' }); y += lh; }
  const hautBoite = y + 2;
  const basBoite = sure.y + sure.h - (consignes.length + 0.6) * lh;
  // miniature (sous elle : la cote, puis les consignes)
  const bo = rect(sure.x, hautBoite, sure.l, basBoite - hautBoite - lh * 3);
  const s = Math.min(bo.l / L, bo.h / H);
  const mini = rect(bo.x + (bo.l - L * s) / 2, bo.y + (bo.h - H * s) / 2, L * s, H * s);
  el.push(miniature(mini, s));
  const corpsNom = Math.max(5, Math.min(10, (Math.min(rx.parts[0], ry.parts[0]) * s * PT_PAR_MM) / 3));
  for (const f of feuilles) {
    const c = rect(mini.x + f.visible.x * s, mini.y + f.visible.y * s, f.visible.l * s, f.visible.h * s);
    el.push({ type: 'rect', role: 'grille-halo', boite: c, epaisseur: 0.6, couleur: 1 });
    el.push({ type: 'rect', role: 'grille', boite: c, epaisseur: 0.25, couleur: 0 });
    const w = largeurTexte(f.nom, corpsNom) + 1.6, hh = corpsNom / PT_PAR_MM + 1.2;
    const cx = c.x + c.l / 2, cy = c.y + c.h / 2;
    el.push({ type: 'rect', role: 'etiquette-fond', boite: rect(cx - w / 2, cy - hh / 2, w, hh), remplissage: 1, couleur: 0, epaisseur: 0.15 });
    el.push({ type: 'texte', role: 'etiquette', texte: f.nom, pos: [cx, cy + (0.35 * corpsNom) / PT_PAR_MM], corps: corpsNom, ancre: 'milieu', gras: true });
  }
  el.push({ type: 'texte', role: 'cote', texte: `largeur ${mmTxt(L)} mm · hauteur ${mmTxt(H)} mm`, pos: [sure.x + sure.l / 2, mini.y + mini.h + lh * 1.2], corps, ancre: 'milieu' });
  y = basBoite + lh * 0.6;
  for (const s2 of consignes) { el.push({ type: 'texte', role: 'consigne', texte: s2, pos: [sure.x, y], corps, ancre: 'debut' }); y += lh; }
  return { papier, transfo: { kx: t.kx, ky: t.ky, tx: t.tx, ty: t.ty }, corrige: t.corrige, zoneVisible: zone, zoneSure: sure,
    role: 'plan', nom: 'plan', elements: el };
}

/** Utilitaire d'apercu : nombre de feuilles pour chaque recouvrement propose (0, 5, 10). */
export function comparerRecouvrements(o) {
  return RECOUVREMENTS.map((r) => { const e = estimerAffiche({ ...o, recouvrement: r }); return { recouvrement: r, total: e.total, message: e.message }; });
}
