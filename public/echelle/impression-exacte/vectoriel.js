// Contenu VECTORIEL en mm reels (patrons, cotes, grilles) : modele pur, sans DOM, sans pdf-lib.
//
// L'idee (en une phrase) : on decrit le dessin comme sur une feuille de papier millimetre, en mm, y vers le BAS
// (meme convention que le reste du module) ; le moteur le transforme en traits droits et en courbes de Bezier
// cubiques (le seul « arc » que connait le PDF), puis le rendu PDF le pose sur la page comme une image.
//
// Conventions
// - Longueurs en mm, angles en RADIANS. Un point d'angle a vaut (cx + r·cos a, cy + r·sin a). Comme y descend,
//   a croissant tourne dans le sens HORAIRE a l'ecran (a = π/2 pointe vers le bas). Meme convention que cerametre.
// - Groupe : transformation rigide { tx, ty, rotation } : P' = R(rotation)·P + (tx, ty), rotation autour de
//   l'origine du groupe, horaire a l'ecran. Un arc reste un arc : les boites englobantes restent exactes.
// - Style : `trait` { epaisseur (mm), couleur, pointille: [tiret, blanc, ...] (mm), phase, extremite, jointure }
//   ou `trait: null` (pas de trait) ; `remplissage` (couleur) optionnel ; `regle` 'non-nul' | 'pair-impair' ;
//   `calque` (nom, devient un calque PDF). Un groupe transmet son `calque` et son `trait` a ses enfants.
//   Couleur : 0 = noir ... 1 = blanc, [r, g, b] (0..1) ou '#rrggbb'.
// - Echelle (optionnelle, affiche reduite, miniature) : la GEOMETRIE et les textes suivent l'echelle ; les
//   epaisseurs de trait et les pointilles restent en mm reels (un trait de coupe de 0,3 mm reste 0,3 mm).
//
// Arcs exacts : un arc de balayage φ est approche par une cubique de poignees k = 4/3·tan(φ/4). Ecart radial
// (toujours vers l'exterieur) : e(φ) = r · (2/27) · sin⁶(φ/4) / cos²(φ/4) (majorant sur, egal au vrai maximum a 1e-4
// pres pour φ ≤ π/2). On decoupe l'arc en n morceaux egaux, n = plus petit entier ≥ balayage/(π/2) avec e ≤ tolerance.
// Tolerance par defaut 0,001 mm (10 fois plus stricte que l'exigence de 0,01 mm). Exemples : quart de cercle de
// r = 50 mm -> 0,0136 mm en 1 morceau, donc 2 ; cercle de 50 mm -> 7 morceaux ; deroule de tasse R = 362 mm,
// 40° -> 1 morceau (0,0007 mm) ; aile de mug evase R = 1330 mm, 12° -> 1 morceau (0,000002 mm).
import { ErreurImpression } from './unites.js';

const DEUX_PI = 2 * Math.PI;
export const TOLERANCE_ARC = 0.001;     // mm, defaut
export const TOLERANCE_ARC_MAX = 0.01;  // mm, exigence (une tolerance plus large est refusee)
export const TRAIT_DEFAUT = Object.freeze({ epaisseur: 0.25, couleur: 0, pointille: null, phase: 0, extremite: 'plat', jointure: 'rond' });
export const TRAIT_MIN_CONSEILLE = 0.1; // mm : en dessous, une jet d'encre peut le perdre
export const POLICES = Object.freeze(['Helvetica', 'Helvetica-Bold', 'Courier', 'Courier-Bold']);
export const deg = (d) => (d * Math.PI) / 180;

// -----------------------------------------------------------------------------------------------------------------
// Constructeurs (simples raccourcis : le modele est du JSON pur, on peut aussi l'ecrire a la main)

export const ligne = (de, a, o = {}) => ({ type: 'ligne', de, a, ...o });
export const polyligne = (points, o = {}) => ({ type: 'polyligne', points, ...o });
export const polygone = (points, o = {}) => ({ type: 'polygone', points, ...o });
export const bezier = (de, c1, c2, a, o = {}) => ({ type: 'bezier', de, c1, c2, a, ...o });
/** Arc de a0 a a1 (a1 < a0 : sens anti-horaire a l'ecran), |a1 − a0| ≤ 2π. */
export const arc = (centre, rayon, a0, a1, o = {}) => ({ type: 'arc', centre, rayon, a0, a1, ...o });
export const cercle = (centre, rayon, o = {}) => ({ type: 'cercle', centre, rayon, ...o });
/** Secteur de couronne (deroule d'un tronc de cone) ; rInt = 0 : secteur de disque ; a1 − a0 = 2π : couronne complete. */
export const couronne = (centre, rInt, rExt, a0, a1, o = {}) => ({ type: 'couronne', centre, rInt, rExt, a0, a1, ...o });
export const rectangle = (x, y, l, h, o = {}) => ({ type: 'rect', x, y, l, h, ...o });
/** Texte : `pos` = point d'ancrage sur la ligne de base ; `taille` = corps en mm ; `ancre` 'debut'|'milieu'|'fin' ; `rotation` (rad) ; `lisible` : jamais a l'envers une fois les groupes appliques. */
export const texte = (pos, chaine, o = {}) => ({ type: 'texte', pos, texte: chaine, ...o });
export const groupe = (enfants, transformation = {}, o = {}) => ({ type: 'groupe', enfants, transformation, ...o });
export const contenuVectoriel = (elements, o = {}) => ({ type: 'contenu-vectoriel', version: 1, elements, ...o });

// -----------------------------------------------------------------------------------------------------------------
// Arcs -> Beziers

/** Ecart radial maximal (rayon 1) d'une cubique qui approche un arc de balayage φ (majorant sur). */
export function erreurArcUnite(phi) {
  const q = Math.abs(phi) / 4;
  return ((2 / 27) * Math.sin(q) ** 6) / Math.cos(q) ** 2;
}

/** Nombre de cubiques pour un arc de rayon r (mm) et de balayage donne, a la tolerance tol (mm). */
export function segmentsArc(r, balayage, tol = TOLERANCE_ARC) {
  const b = Math.abs(balayage);
  if (!(b > 0)) return 0;
  let n = Math.max(1, Math.ceil(b / (Math.PI / 2) - 1e-12));
  while (r * erreurArcUnite(b / n) > tol) n++;
  return n;
}

/** Cubiques ['C', x1, y1, x2, y2, x, y] de l'arc ; le point de depart (cx + r cos a0, cy + r sin a0) n'est pas repete. */
export function arcEnBeziers(cx, cy, r, a0, a1, tol = TOLERANCE_ARC) {
  const n = segmentsArc(r, a1 - a0, tol);
  const phi = (a1 - a0) / n, k = (4 / 3) * Math.tan(phi / 4);
  const segs = [];
  for (let i = 0; i < n; i++) {
    const a = a0 + i * phi, b = i === n - 1 ? a1 : a0 + (i + 1) * phi;
    const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
    segs.push(['C', cx + r * (ca - k * sa), cy + r * (sa + k * ca), cx + r * (cb + k * sb), cy + r * (sb - k * cb), cx + r * cb, cy + r * sb]);
  }
  return segs;
}

export const longueurArc = (r, a0, a1) => r * Math.abs(a1 - a0);

// -----------------------------------------------------------------------------------------------------------------
// Deroule d'un tronc de cone (tasse, gobelet, aile d'assiette) : orientation canonique de cerametre (§1.4).

/**
 * @param {{diametreHaut:number, diametreBas:number, hauteur?:number, paroi?:number, centre?:number[]}} o
 *   hauteur = hauteur VERTICALE de la piece ; paroi = longueur le long de la paroi (prioritaire si donnee)
 * @returns {{s, R1, R2, theta, a0, a1, centre, arcHaut, arcBas, hautEst:'exterieur'|'interieur', corde, fleche}}
 *   R1 = grand rayon, R2 = petit rayon ; haut = arc exterieur si le haut est plus large (bissectrice vers le haut)
 */
export function developperTroncDeCone({ diametreHaut: Dh, diametreBas: Db, hauteur, paroi, centre = [0, 0] }) {
  if (!(Dh > 0 && Db >= 0)) throw new ErreurImpression('vectoriel-invalide', 'Tronc de cône : diamètres invalides.');
  const dr = Math.abs(Dh - Db) / 2;
  const s = paroi ?? Math.hypot(hauteur, dr);
  if (!(s > 0)) throw new ErreurImpression('vectoriel-invalide', 'Tronc de cône : hauteur ou paroi manquante.');
  if (dr < 1e-9) throw new ErreurImpression('cylindre', `Diamètres égaux : le déroulé est un rectangle de ${(Math.PI * Dh).toFixed(2)} × ${s.toFixed(2)} mm.`, { largeur: Math.PI * Dh, hauteur: s });
  if (s < dr - 1e-9) throw new ErreurImpression('paroi-trop-courte', `La paroi (${s.toFixed(2)} mm) est plus courte que l'écart des rayons (${dr.toFixed(2)} mm).`);
  const D1 = Math.max(Dh, Db), D2 = Math.min(Dh, Db);
  const R1 = (s * D1) / (D1 - D2), R2 = R1 - s;
  const theta = Math.min(DEUX_PI, (Math.PI * (D1 - D2)) / s);
  const hautEst = Dh >= Db ? 'exterieur' : 'interieur';
  const bis = hautEst === 'exterieur' ? -Math.PI / 2 : Math.PI / 2; // bissectrice : vers le haut si le haut est l'arc exterieur
  return {
    s, R1, R2, theta, a0: bis - theta / 2, a1: bis + theta / 2, centre, hautEst, bissectrice: bis,
    arcHaut: (hautEst === 'exterieur' ? R1 : R2) * theta, arcBas: (hautEst === 'exterieur' ? R2 : R1) * theta,
    corde: 2 * R1 * Math.sin(Math.min(theta, Math.PI) / 2), fleche: R1 * (1 - Math.cos(Math.min(theta, Math.PI) / 2)),
  };
}

// -----------------------------------------------------------------------------------------------------------------
// Transformations rigides : { c, s, tx, ty } avec x' = c·x − s·y + tx, y' = s·x + c·y + ty

const IDENTITE = Object.freeze({ c: 1, s: 0, tx: 0, ty: 0, rot: 0 });
function matriceDe(t = {}) {
  const r = t.rotation ?? 0;
  return { c: Math.cos(r), s: Math.sin(r), tx: t.tx ?? 0, ty: t.ty ?? 0, rot: r };
}
/** A apres B. */
function composer(A, B) {
  return { c: A.c * B.c - A.s * B.s, s: A.s * B.c + A.c * B.s, tx: A.c * B.tx - A.s * B.ty + A.tx, ty: A.s * B.tx + A.c * B.ty + A.ty, rot: A.rot + B.rot };
}
const appliquer = (M, [x, y]) => [M.c * x - M.s * y + M.tx, M.s * x + M.c * y + M.ty];

// -----------------------------------------------------------------------------------------------------------------
// Polices standard (PDF base 14) : largeurs Adobe (1/1000 em) des caracteres WinAnsi, pour une boite exacte sans pdf-lib.

const W_HELV = '278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500';
const W_HELVB = '278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556';
const EXTRAS = [0x20ac, 0x2013, 0x2014, 0x2019, 0x2018, 0x201c, 0x201d, 0x2022, 0x2026, 0x0152, 0x0153, 0x2122];
const W_EXTRAS = { Helvetica: [556, 556, 1000, 222, 222, 333, 333, 350, 1000, 1000, 944, 1000], 'Helvetica-Bold': [556, 556, 1000, 278, 278, 500, 500, 350, 1000, 1000, 944, 1000] };
function table(s, police) {
  const w = s.split(',').map(Number), m = new Map();
  let i = 0;
  for (let c = 32; c <= 126; c++) m.set(c, w[i++]);
  for (let c = 160; c <= 255; c++) m.set(c, w[i++]);
  EXTRAS.forEach((c, j) => m.set(c, W_EXTRAS[police][j]));
  return m;
}
let TABLES = null;
const tables = () => (TABLES ??= { Helvetica: table(W_HELV, 'Helvetica'), 'Helvetica-Bold': table(W_HELVB, 'Helvetica-Bold') });
/** Hauteurs (em) au-dessus et au-dessous de la ligne de base : boite de police Adobe (FontBBox), majorant sur. */
const HAUTEURS = { Helvetica: [0.931, 0.225], 'Helvetica-Bold': [0.962, 0.228], Courier: [0.805, 0.25], 'Courier-Bold': [0.801, 0.25] };

const REMPLACEMENTS = { '−': '-', '↑': '^', '↓': 'v', '→': '->', '←': '<-', '≈': '~', '≤': '<=', '≥': '>=',
  'θ': 'theta', 'π': 'pi', 'Δ': 'D', '⌀': 'Ø', ' ': ' ', ' ': ' ', '′': "'", '″': '"' };
const encodable = (c) => (c >= 32 && c <= 126) || (c >= 160 && c <= 255) || EXTRAS.includes(c);

/** Texte encodable par les polices standard (WinAnsi) : ↑ -> ^, − -> -, ≤ -> <=, π -> pi ; le reste -> « ? ». */
export function texteEncodable(s) {
  let r = '';
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    if (encodable(c)) r += ch; else if (REMPLACEMENTS[ch] !== undefined) r += REMPLACEMENTS[ch]; else r += '?';
  }
  return r;
}

/** Largeur (mm) d'un texte DEJA encodable, au corps `taille` (mm). */
export function largeurTexte(s, police = 'Helvetica', taille = 3) {
  if (police.startsWith('Courier')) return 0.6 * taille * [...s].length;
  const t = tables()[police];
  if (!t) throw new ErreurImpression('police-inconnue', `Police « ${police} » : ${POLICES.join(', ')}.`);
  let w = 0;
  for (const ch of s) w += t.get(ch.codePointAt(0)) ?? 556;
  return (w / 1000) * taille;
}

// -----------------------------------------------------------------------------------------------------------------
// Aplatissement : contenu -> dessins (chemins en mm finaux, Beziers comprises) + geometrie exacte pour les boites

const fini = (v) => Number.isFinite(v);
const pointOk = (p) => Array.isArray(p) && p.length === 2 && fini(p[0]) && fini(p[1]);

function verifier(ok, message, chemin) {
  if (!ok) throw new ErreurImpression('vectoriel-invalide', `${message} (${chemin})`, { chemin });
}

function styleTrait(el, herite, chemin) {
  if (el.trait === null) return null;
  const t = { ...TRAIT_DEFAUT, ...(herite ?? {}), ...(el.trait ?? {}) };
  verifier(fini(t.epaisseur) && t.epaisseur > 0, 'Épaisseur de trait > 0 attendue', chemin);
  if (t.pointille) verifier(Array.isArray(t.pointille) && t.pointille.every((v) => fini(v) && v >= 0) && t.pointille.some((v) => v > 0), 'Pointillé : liste de longueurs en mm', chemin);
  return t;
}

/** Extremums exacts d'un arc (angles finaux) : extremites + points cardinaux balayes. */
function pointsExtremesArc(cx, cy, r, a0, a1) {
  const lo = Math.min(a0, a1), hi = Math.max(a0, a1);
  const pts = [[cx + r * Math.cos(a0), cy + r * Math.sin(a0)], [cx + r * Math.cos(a1), cy + r * Math.sin(a1)]];
  for (let k = Math.ceil(lo / (Math.PI / 2) - 1e-12); k * (Math.PI / 2) <= hi + 1e-12; k++) {
    const a = k * (Math.PI / 2);
    pts.push([cx + r * Math.round(Math.cos(a)), cy + r * Math.round(Math.sin(a))]);
  }
  return pts;
}

/** Extremums exacts d'une cubique (racines de la derivee). */
function pointsExtremesBezier(p0, p1, p2, p3) {
  const pts = [p0, p3];
  for (const ax of [0, 1]) {
    const a = -p0[ax] + 3 * p1[ax] - 3 * p2[ax] + p3[ax], b = 2 * (p0[ax] - 2 * p1[ax] + p2[ax]), c = p1[ax] - p0[ax];
    const ts = [];
    if (Math.abs(a) < 1e-12) { if (Math.abs(b) > 1e-12) ts.push(-c / b); } else {
      const d = b * b - 4 * a * c;
      if (d >= 0) { const r = Math.sqrt(d); ts.push((-b + r) / (2 * a), (-b - r) / (2 * a)); }
    }
    for (const t of ts) {
      if (t > 0 && t < 1) {
        const u = 1 - t;
        pts.push([0, 1].map((k) => u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k]));
      }
    }
  }
  return pts;
}

/**
 * Aplatit un contenu (ou une liste d'elements) : transformations appliquees, arcs convertis en Beziers.
 * @param {object} contenu  contenuVectoriel(...) ou { elements }
 * @param {{echelle?:number, tolerance?:number, calquesMasques?:string[]}} [o]
 * @returns {{dessins:object[], avertissements:object[], calques:string[]}}
 *   dessin chemin : { genre:'chemin', calque, trait, remplissage, regle, sousChemins:[{depart:[x,y], segs:[['L',x,y]|['C',...6]], ferme}], extremes:[[x,y]...] }
 *   dessin texte  : { genre:'texte', calque, texte, police, taille, couleur, matrice:[a,b,c,d,e,f], largeur, coins:[[x,y]x4] }
 *   (matrice : espace texte, mm, y vers le HAUT -> contenu, mm, y vers le bas)
 */
export function aplatir(contenu, { echelle = 1, tolerance = TOLERANCE_ARC, calquesMasques = [] } = {}) {
  verifier(fini(echelle) && echelle > 0, 'Échelle > 0 attendue', 'echelle');
  verifier(tolerance > 0 && tolerance <= TOLERANCE_ARC_MAX, `Tolérance d'arc entre 0 et ${TOLERANCE_ARC_MAX} mm`, 'tolerance');
  const elements = Array.isArray(contenu) ? contenu : contenu?.elements;
  verifier(Array.isArray(elements), 'Contenu vectoriel : { elements: [...] } attendu', 'contenu');
  const dessins = [], avertissements = [], calques = [];
  const masques = new Set(calquesMasques);
  const E = (M) => (p) => { const q = appliquer(M, p); return [q[0] * echelle, q[1] * echelle]; };

  function visiter(el, M, herite, chemin) {
    verifier(el && typeof el === 'object', 'Élément vide', chemin);
    const calque = el.calque ?? herite.calque ?? 'dessin';
    if (el.type === 'groupe') {
      verifier(Array.isArray(el.enfants), 'Groupe : enfants attendus', chemin);
      const t = el.transformation ?? {};
      verifier([t.tx ?? 0, t.ty ?? 0, t.rotation ?? 0].every(fini), 'Groupe : transformation { tx, ty, rotation } numérique', chemin);
      const M2 = composer(M, matriceDe(t));
      const h2 = { calque, trait: el.trait === undefined ? herite.trait : el.trait === null ? herite.trait : { ...(herite.trait ?? {}), ...el.trait } };
      el.enfants.forEach((e, i) => visiter(e, M2, h2, `${chemin}.enfants[${i}]`));
      return;
    }
    if (masques.has(calque)) return;
    if (!calques.includes(calque)) calques.push(calque);
    const P = E(M);
    if (el.type === 'texte') {
      verifier(pointOk(el.pos) && typeof el.texte === 'string', 'Texte : pos [x, y] et texte attendus', chemin);
      const police = el.police ?? 'Helvetica';
      verifier(POLICES.includes(police), `Police : ${POLICES.join(', ')}`, chemin);
      const taille0 = el.taille ?? 3;
      verifier(fini(taille0) && taille0 > 0, 'Texte : taille (mm) > 0', chemin);
      const s = texteEncodable(el.texte);
      if (s !== el.texte) avertissements.push({ code: 'texte-remplace', message: `Texte « ${el.texte} » : caractères hors police standard remplacés (« ${s} »).`, details: { chemin } });
      const taille = taille0 * echelle;
      const w = largeurTexte(s, police, taille);
      const dec = el.ancre === 'milieu' ? w / 2 : el.ancre === 'fin' ? w : 0;
      let a = (el.rotation ?? 0) + M.rot;
      let [px, py] = P(el.pos);
      // `lisible` : si, une fois tous les groupes appliques, le texte se lirait a l'envers, on le retourne d'un demi-tour
      // autour du centre de sa boite (ligne de base + 0,25 em) : il occupe exactement la meme place, dans le bon sens.
      if (el.lisible && Math.cos(a) < -1e-9) {
        const cx = px + Math.cos(a) * (w / 2 - dec) + Math.sin(a) * 0.25 * taille, cy = py + Math.sin(a) * (w / 2 - dec) - Math.cos(a) * 0.25 * taille;
        px = 2 * cx - px; py = 2 * cy - py; a += Math.PI;
      }
      const ca = Math.cos(a), sa = Math.sin(a);
      // espace texte (u vers la droite, v vers le HAUT) -> contenu (y vers le bas) : X = x + u·cos + v·sin, Y = y + u·sin − v·cos
      const matrice = [ca, sa, sa, -ca, px - dec * ca, py - dec * sa];
      const [asc, desc] = HAUTEURS[police];
      const coins = [[0, -desc * taille], [w, -desc * taille], [w, asc * taille], [0, asc * taille]]
        .map(([u, v]) => [matrice[0] * u + matrice[2] * v + matrice[4], matrice[1] * u + matrice[3] * v + matrice[5]]);
      dessins.push({ genre: 'texte', calque, texte: s, police, taille, couleur: el.couleur ?? 0, matrice, largeur: w, coins, chemin });
      return;
    }
    const trait = styleTrait(el, herite.trait, chemin);
    const remplissage = el.remplissage ?? null;
    const sousChemins = [], extremes = [];
    const polyl = (pts, ferme) => {
      verifier(Array.isArray(pts) && pts.length >= 2 && pts.every(pointOk), 'Au moins 2 points [x, y]', chemin);
      const q = pts.map(P);
      sousChemins.push({ depart: q[0], segs: q.slice(1).map((p) => ['L', p[0], p[1]]), ferme });
      extremes.push(...q);
    };
    // arc en coordonnees finales : centre transforme, angles tournes, rayon a l'echelle
    const arcFinal = (centre, r, a0, a1) => { const [cx, cy] = P(centre); return [cx, cy, r * echelle, a0 + M.rot, a1 + M.rot]; };
    const ajouterArc = (sc, cx, cy, r, a0, a1) => { sc.segs.push(...arcEnBeziers(cx, cy, r, a0, a1, tolerance)); extremes.push(...pointsExtremesArc(cx, cy, r, a0, a1)); };
    switch (el.type) {
      case 'ligne': verifier(pointOk(el.de) && pointOk(el.a), 'Ligne : de [x, y], a [x, y]', chemin); polyl([el.de, el.a], false); break;
      case 'polyligne': polyl(el.points, !!el.ferme); break;
      case 'polygone': verifier(el.points?.length >= 3, 'Polygone : au moins 3 points', chemin); polyl(el.points, true); break;
      case 'rect': {
        verifier([el.x, el.y, el.l, el.h].every(fini) && el.l > 0 && el.h > 0, 'Rectangle : x, y, l > 0, h > 0', chemin);
        polyl([[el.x, el.y], [el.x + el.l, el.y], [el.x + el.l, el.y + el.h], [el.x, el.y + el.h]], true); break;
      }
      case 'bezier': {
        verifier([el.de, el.c1, el.c2, el.a].every(pointOk), 'Bézier : de, c1, c2, a', chemin);
        const [p0, p1, p2, p3] = [el.de, el.c1, el.c2, el.a].map(P);
        sousChemins.push({ depart: p0, segs: [['C', ...p1, ...p2, ...p3]], ferme: false });
        extremes.push(...pointsExtremesBezier(p0, p1, p2, p3)); break;
      }
      case 'arc': case 'cercle': {
        verifier(pointOk(el.centre) && fini(el.rayon) && el.rayon > 0, 'Arc : centre [x, y] et rayon > 0', chemin);
        const plein = el.type === 'cercle';
        const a0 = plein ? (el.a0 ?? 0) : el.a0, a1 = plein ? a0 + DEUX_PI : el.a1;
        verifier(fini(a0) && fini(a1) && a0 !== a1 && Math.abs(a1 - a0) <= DEUX_PI + 1e-9, 'Arc : angles a0 ≠ a1, |a1 − a0| ≤ 2π (radians)', chemin);
        const [cx, cy, r, b0, b1] = arcFinal(el.centre, el.rayon, a0, a1);
        const sc = { depart: [cx + r * Math.cos(b0), cy + r * Math.sin(b0)], segs: [], ferme: plein };
        ajouterArc(sc, cx, cy, r, b0, b1); sousChemins.push(sc); break;
      }
      case 'couronne': {
        verifier(pointOk(el.centre) && fini(el.rInt) && fini(el.rExt) && el.rInt >= 0 && el.rExt > el.rInt, 'Couronne : centre, 0 ≤ rInt < rExt', chemin);
        verifier(fini(el.a0) && fini(el.a1) && el.a1 > el.a0 && el.a1 - el.a0 <= DEUX_PI + 1e-9, 'Couronne : a0 < a1, a1 − a0 ≤ 2π (radians)', chemin);
        const complete = el.a1 - el.a0 >= DEUX_PI - 1e-9;
        const [cx, cy, R, b0] = arcFinal(el.centre, el.rExt, el.a0, el.a1);
        const b1 = complete ? b0 + DEUX_PI : el.a1 + M.rot, r = el.rInt * echelle;
        const ext = { depart: [cx + R * Math.cos(b0), cy + R * Math.sin(b0)], segs: [], ferme: true };
        ajouterArc(ext, cx, cy, R, b0, b1);
        if (complete) {
          sousChemins.push(ext);
          if (r > 0) { // cercle interieur parcouru a l'envers : le trou reste vide en regle non-nulle comme en pair-impair
            const int = { depart: [cx + r * Math.cos(b1), cy + r * Math.sin(b1)], segs: [], ferme: true };
            ajouterArc(int, cx, cy, r, b1, b0); sousChemins.push(int);
          }
        } else {
          if (r > 0) { ext.segs.push(['L', cx + r * Math.cos(b1), cy + r * Math.sin(b1)]); ajouterArc(ext, cx, cy, r, b1, b0); } else { ext.segs.push(['L', cx, cy]); extremes.push([cx, cy]); }
          sousChemins.push(ext);
        }
        break;
      }
      default: verifier(false, `Type inconnu « ${el.type} » (ligne, polyligne, polygone, bezier, arc, cercle, couronne, rect, texte, groupe)`, chemin);
    }
    if (trait && trait.epaisseur < TRAIT_MIN_CONSEILLE) {
      avertissements.push({ code: 'trait-fin', message: `Trait de ${String(trait.epaisseur).replace('.', ',')} mm : sous ${String(TRAIT_MIN_CONSEILLE).replace('.', ',')} mm, il risque de ne pas s'imprimer.`, details: { chemin, epaisseur: trait.epaisseur } });
    }
    dessins.push({ genre: 'chemin', calque, trait, remplissage, regle: el.regle === 'pair-impair' ? 'pair-impair' : 'non-nul', sousChemins, extremes, chemin });
  }

  elements.forEach((e, i) => visiter(e, IDENTITE, { calque: contenu?.calque, trait: undefined }, `elements[${i}]`));
  return { dessins, avertissements, calques };
}

/**
 * Boite englobante (mm, repere du contenu, y vers le bas).
 * Sans `trait` : EXACTE pour la geometrie (arcs par leurs points cardinaux, Beziers par les racines de la derivee),
 * textes par leur boite de police (majorant). Avec `trait: true` : agrandie de la demi-epaisseur de chaque trace
 * (exact pour des extremites et jointures rondes ; les extremites plates restent dedans).
 * @returns {{x:number,y:number,l:number,h:number, traitMax:number}}
 */
export function boiteEnglobante(contenu, { echelle = 1, trait = false, tolerance = TOLERANCE_ARC, calquesMasques } = {}) {
  const { dessins } = Array.isArray(contenu?.dessins) ? contenu : aplatir(contenu, { echelle, tolerance, calquesMasques });
  return boiteDessins(dessins, trait);
}

export function boiteDessins(dessins, trait = false) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, traitMax = 0;
  for (const d of dessins) {
    const pts = d.genre === 'texte' ? d.coins : d.extremes;
    const m = trait && d.trait ? d.trait.epaisseur / 2 : 0;
    if (d.trait) traitMax = Math.max(traitMax, d.trait.epaisseur);
    for (const [x, y] of pts) { x0 = Math.min(x0, x - m); y0 = Math.min(y0, y - m); x1 = Math.max(x1, x + m); y1 = Math.max(y1, y + m); }
  }
  if (!fini(x0)) throw new ErreurImpression('vectoriel-vide', 'Le contenu vectoriel ne dessine rien.');
  return { x: x0, y: y0, l: x1 - x0, h: y1 - y0, traitMax };
}

// -----------------------------------------------------------------------------------------------------------------
// Cotes (utiles aux patrons) : renvoient des groupes ordinaires.

const FLECHE = { longueur: 2, demiLargeur: 0.6 };

function flechePleine(pointe, dir, o) {
  const [ux, uy] = dir, nx = -uy, ny = ux, L = FLECHE.longueur, w = FLECHE.demiLargeur;
  return polygone([pointe, [pointe[0] - L * ux + w * nx, pointe[1] - L * uy + w * ny], [pointe[0] - L * ux - w * nx, pointe[1] - L * uy - w * ny]],
    { trait: null, remplissage: o.couleur ?? 0, calque: o.calque });
}

/**
 * Ligne de base d'un libelle de cote, tout entier du cote `dehors` (vecteur unitaire) de la ligne de cote, a 0,8 mm :
 * si le haut du texte regarde dehors, la ligne de base est a 0,8 + jambage ; sinon a 0,8 + hauteur de capitale.
 */
function posTexteCote(m, dehors, rotation, taille) {
  const haut = [Math.sin(rotation), -Math.cos(rotation)]; // « haut » du texte, en y vers le bas
  const d = haut[0] * dehors[0] + haut[1] * dehors[1] > 0 ? 0.8 + 0.22 * taille : 0.8 + 0.72 * taille;
  return [m[0] + dehors[0] * d, m[1] + dehors[1] * d];
}

/** Angle lisible (texte jamais a l'envers) pour une direction donnee. */
const angleLisible = (a) => { let b = Math.atan2(Math.sin(a), Math.cos(a)); if (b > Math.PI / 2 + 1e-9) b -= Math.PI; else if (b <= -Math.PI / 2 - 1e-9) b += Math.PI; return b; };

/**
 * Cote lineaire entre p1 et p2, decalee de `decalage` mm (positif = a gauche du sens p1 -> p2 a l'ecran).
 * @param {{decalage?:number, texte?:string, taille?:number, calque?:string, epaisseur?:number, couleur?:any, police?:string}} o
 */
export function coteLineaire(p1, p2, o = {}) {
  const { decalage = 6, taille = 2.5, calque = 'cotes', epaisseur = 0.15, couleur = 0, police = 'Helvetica' } = o;
  const dx = p2[0] - p1[0], dy = p2[1] - p1[1], L = Math.hypot(dx, dy);
  const u = [dx / L, dy / L], n = [u[1], -u[0]]; // n : a gauche a l'ecran (y vers le bas)
  const q1 = [p1[0] + decalage * n[0], p1[1] + decalage * n[1]], q2 = [p2[0] + decalage * n[0], p2[1] + decalage * n[1]];
  const sgn = Math.sign(decalage) || 1, deb = 1.5 * sgn;
  const trait = { epaisseur, couleur };
  const a = angleLisible(Math.atan2(dy, dx));
  const pos = posTexteCote([(q1[0] + q2[0]) / 2, (q1[1] + q2[1]) / 2], [n[0] * sgn, n[1] * sgn], a, taille);
  return groupe([
    ligne([p1[0] + n[0] * 0.8 * sgn, p1[1] + n[1] * 0.8 * sgn], [q1[0] + n[0] * deb, q1[1] + n[1] * deb], { trait }),
    ligne([p2[0] + n[0] * 0.8 * sgn, p2[1] + n[1] * 0.8 * sgn], [q2[0] + n[0] * deb, q2[1] + n[1] * deb], { trait }),
    ligne(q1, q2, { trait }),
    flechePleine(q1, [-u[0], -u[1]], { couleur, calque }), flechePleine(q2, u, { couleur, calque }),
    texte(pos, o.texte ?? `${L.toFixed(1).replace('.', ',')} mm`, { taille, ancre: 'milieu', rotation: a, couleur, police, lisible: true }),
  ], {}, { calque });
}

/**
 * Cote d'arc : arc concentrique de rayon r + decalage, fleches aux extremites, longueur d'arc du rayon `r` en texte.
 */
export function coteArc(centre, r, a0, a1, o = {}) {
  const { decalage = 6, taille = 2.5, calque = 'cotes', epaisseur = 0.15, couleur = 0, police = 'Helvetica' } = o;
  const rc = r + decalage, [cx, cy] = centre;
  const P = (a, rr) => [cx + rr * Math.cos(a), cy + rr * Math.sin(a)];
  const t0 = [Math.sin(a0), -Math.cos(a0)], t1 = [-Math.sin(a1), Math.cos(a1)]; // tangentes sortantes aux deux bouts
  const am = (a0 + a1) / 2, sgn = Math.sign(decalage) || 1;
  const rot = angleLisible(am + Math.PI / 2);
  const pos = posTexteCote(P(am, rc), [sgn * Math.cos(am), sgn * Math.sin(am)], rot, taille);
  const trait = { epaisseur, couleur };
  return groupe([
    ligne(P(a0, r + 0.8 * sgn), P(a0, rc + 1.5 * sgn), { trait }), ligne(P(a1, r + 0.8 * sgn), P(a1, rc + 1.5 * sgn), { trait }),
    arc(centre, rc, a0, a1, { trait }),
    flechePleine(P(a0, rc), t0, { couleur, calque }), flechePleine(P(a1, rc), t1, { couleur, calque }),
    texte(pos, o.texte ?? `${(r * Math.abs(a1 - a0)).toFixed(1).replace('.', ',')} mm`, { taille, ancre: 'milieu', rotation: rot, couleur, police, lisible: true }),
  ], {}, { calque });
}
