// Primitives de dessin en millimetres pour pdf-lib (module reutilisable : PWA Echelle, Gabarit ceramique).
// Convention : coordonnees en mm depuis le coin HAUT-GAUCHE de la page (y vers le bas).
// Conversion interne en points PDF (1 mm = 72 / 25,4 pt, origine PDF en bas a gauche).
// pdf-lib n'est jamais importe ici (module sans dependance) : l'appelant l'injecte une fois via initialiserDessin().
import { PT_PAR_MM } from '../unites.js';

export { PT_PAR_MM };
export const mm = (v) => v * PT_PAR_MM;
export let NOIR;
let degrees;

/** A appeler une fois avec les exports de pdf-lib ({ rgb, degrees } suffisent). */
export function initialiserDessin(pdfLib) {
  NOIR = pdfLib.rgb(0, 0, 0);
  degrees = pdfLib.degrees;
}

/** Trait droit, epaisseur en mm. */
export function drawLine(page, x1, y1, x2, y2, epaisseurMm = 0.2) {
  const H = page.getHeight();
  // Trait axial pose sur un bord de page : rentre de la demi-epaisseur pour que la boite englobante reste la page.
  const Wmm = page.getWidth() / PT_PAR_MM, Hmm = H / PT_PAR_MM, d = epaisseurMm / 2;
  const cl = (v, max) => Math.min(Math.max(v, d), max - d);
  if (x1 === x2) { x1 = x2 = cl(x1, Wmm); } else if (y1 === y2) { y1 = y2 = cl(y1, Hmm); }
  page.drawLine({
    start: { x: mm(x1), y: H - mm(y1) },
    end: { x: mm(x2), y: H - mm(y2) },
    thickness: mm(epaisseurMm),
    color: NOIR,
  });
}

/** Rectangle trace (x,y = coin haut-gauche, mm). */
export function drawRectStroke(page, x, y, w, h, epaisseurMm = 0.2) {
  const H = page.getHeight();
  page.drawRectangle({
    x: mm(x), y: H - mm(y + h), width: mm(w), height: mm(h),
    borderWidth: mm(epaisseurMm), borderColor: NOIR,
  });
}

/** Polygone plein noir, points [[x,y],...] en mm. */
export function drawPolygonFill(page, pts) {
  const H = page.getHeight();
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'} ${x} ${y}`).join(' ') + ' Z';
  // drawSvgPath : y vers le bas depuis (x:0, y:H) ; scale convertit mm -> pt.
  page.drawSvgPath(d, { x: 0, y: H, scale: PT_PAR_MM, color: NOIR });
}

/**
 * Texte. y = ligne de base (mm). align : 'left' | 'center' | 'right'.
 * rotate90 : texte lu de bas en haut ; l'alignement s'applique alors le long de y.
 */
export function drawLabel(page, str, x, y, { font, size = 8, align = 'left', rotate90 = false } = {}) {
  const H = page.getHeight();
  const w = font.widthOfTextAtSize(str, size) / PT_PAR_MM; // largeur en mm
  const dec = align === 'center' ? w / 2 : align === 'right' ? w : 0;
  if (rotate90) {
    page.drawText(str, { x: mm(x), y: H - mm(y + dec), size, font, color: NOIR, rotate: degrees(90) });
  } else {
    page.drawText(str, { x: mm(x - dec), y: H - mm(y), size, font, color: NOIR });
  }
}

/** Hauteur de chiffre (approx. 0,6 em) en mm : sert a centrer verticalement un libelle. */
export const demiChiffreMm = (sizePt) => (0.3 * sizePt) / PT_PAR_MM;

const LONG = { 1: 2, 5: 3.5, 10: 6, bout: 9 }; // longueurs de graduation (mm)

/**
 * Regle graduee au mm.
 *  orientation 'h' : ligne de base horizontale a y = pos, graduations vers le BAS, libelles dessous.
 *  orientation 'v' : ligne de base verticale a x = pos, graduations vers la GAUCHE, libelles a DROITE.
 *  s0 / longueurMm : segment de mesure (coordonnee le long de l'axe, mm), numerote 0..longueurMm/10 (cm).
 *  debut / fin : etendue totale de la ligne de base (ex. 0 -> 210), graduee jusqu'aux bords.
 *  Hors segment : numerotation en distance au bord (mm), tous les 5 mm jusqu'a distMaxLibelle.
 */
export function drawRuler(page, o) {
  const { orientation = 'h', pos, s0, longueurMm = 180, debut, fin, fonts,
    distMaxLibelle = 30, epaisseurBase = 0.3, epaisseurTrait = 0.2 } = o;
  const h = orientation === 'h';
  const P = (s, n) => (h ? [s, pos + n] : [pos - n, s]); // n > 0 : cote des graduations
  const trait = (s, n1, n2, ep = epaisseurTrait) => {
    const [x1, y1] = P(s, n1); const [x2, y2] = P(s, n2);
    drawLine(page, x1, y1, x2, y2, ep);
  };
  const s1 = s0 + longueurMm;

  // ligne de base sur toute l'etendue
  { const [xa, ya] = P(debut, 0); const [xb, yb] = P(fin, 0); drawLine(page, xa, ya, xb, yb, epaisseurBase); }

  const longueur = (k, bout) => (bout ? LONG.bout : k % 10 === 0 ? LONG[10] : k % 5 === 0 ? LONG[5] : LONG[1]);
  const texte = (str, s, nLabel, font, size) => {
    if (h) { const [x, y] = P(s, nLabel); drawLabel(page, str, x, y, { font, size, align: 'center' }); }
    else { const [x, y] = P(s, nLabel); drawLabel(page, str, x, y + demiChiffreMm(size), { font, size, align: 'left' }); }
  };
  const nCm = h ? 12.8 : -2.6;   // libelles des cm
  const nBord = h ? 9.2 : -2.6;  // libelles de distance au bord

  // segment de mesure
  const nbMm = Math.round(longueurMm);
  for (let k = 0; k <= nbMm; k++) {
    const bout = k === 0 || k === nbMm;
    trait(s0 + k, 0, longueur(k, bout));
    if (k % 10 === 0) texte(String(k / 10), s0 + k, nCm, fonts.bold, 9);
  }
  // triangles de debut et de fin (pointe exacte sur la ligne de base)
  for (const s of [s0, s1]) {
    drawPolygonFill(page, [P(s, 0), P(s - 1.3, 4), P(s + 1.3, 4)]);
  }
  // parties hors segment, graduees jusqu'aux bords. Le pas de 1 mm part du segment (pas de trou) ;
  // seul le dernier intervalle, contre le bord, peut etre plus court si le segment n'est pas sur un mm entier.
  // Numeros = distance au bord (entiere si le segment est sur un mm entier, sinon x,5).
  for (const cote of ['avant', 'apres']) {
    const sBout = cote === 'avant' ? s0 : s1;
    const sBord = cote === 'avant' ? debut : fin;
    const dist = Math.abs(sBout - sBord);
    const entier = Math.abs(dist - Math.round(dist)) < 1e-9;
    const dir = cote === 'avant' ? -1 : 1;
    const nPas = Math.floor(dist + 1e-9);
    for (let k = 1; k <= nPas + (entier ? 0 : 1); k++) {
      const bord = k > nPas || Math.abs(k - dist) < 1e-9;
      const s = bord ? sBord : sBout + dir * k;
      const d = Math.abs(s - sBord);
      const m = entier ? d : (bord ? 0 : k); // indice pour les longueurs et libelles
      if (bord && !entier || k <= nPas) trait(s, 0, longueur(Math.round(m), false));
      const lab = entier ? (d % 5 === 0 && d <= distMaxLibelle) : (!bord && k % 10 === 0 && d <= distMaxLibelle) || (bord && !entier);
      if (lab) {
        const dec = bord ? (cote === 'avant' ? 0.9 : -0.9) : 0;
        texte(String(d).replace('.', ','), s + dec, nBord, fonts.regular, 6);
      }
    }
  }
}

/**
 * Echelle de bord courte : `longMm` mm depuis un bord de page, graduee au mm, numerotee tous les 5 mm.
 *  bord 'droit'  : horizontale a y = pos, de x = pageL - longMm a pageL ; distance d lue depuis le bord droit.
 *  bord 'bas'    : verticale a x = pos, de y = pageH - longMm a pageH ; distance d lue depuis le bord bas.
 */
export function drawEdgeScale(page, o) {
  const { bord, pos, longMm = 30, pageL = 210, pageH = 297, fonts, legende } = o;
  const h = bord === 'droit';
  const bout = h ? pageL : pageH;
  const P = (d, n) => (h ? [bout - d, pos + n] : [pos + n, bout - d]);
  { const [xa, ya] = P(0, 0); const [xb, yb] = P(longMm, 0); drawLine(page, xa, ya, xb, yb, 0.3); }
  for (let d = 0; d <= longMm; d++) {
    const L = d % 10 === 0 ? 6 : d % 5 === 0 ? 3.5 : 2;
    const [x1, y1] = P(d, 0); const [x2, y2] = P(d, L);
    drawLine(page, x1, y1, x2, y2, 0.2);
    if (d % 5 === 0) {
      const dd = d === 0 ? 0.9 : 0; // decale vers l'interieur
      if (h) { const [x, y] = P(d + dd, 9); drawLabel(page, String(d), x, y, { font: fonts.regular, size: 6, align: 'center' }); }
      else { const [x, y] = P(d + dd, 8); drawLabel(page, String(d), x, y + demiChiffreMm(6), { font: fonts.regular, size: 6 }); }
    }
  }
  if (legende) {
    if (h) { const [x, y] = P(longMm, -2.2); drawLabel(page, legende, x, y, { font: fonts.bold, size: 6 }); }
    else { const [x, y] = P(longMm + 2.5, -1); drawLabel(page, legende, x, y, { font: fonts.bold, size: 6 }); }
  }
}

/** Carre de controle (x,y = coin haut-gauche, mm) avec croix centrale et graduations mm sur 10 mm a chaque coin. */
export function drawSquare(page, { x, y, tailleMm = 100, graduationCoinMm = 10, croixMm = 10 }) {
  drawRectStroke(page, x, y, tailleMm, tailleMm, 0.2);
  const cx = x + tailleMm / 2; const cy = y + tailleMm / 2;
  drawLine(page, cx - croixMm / 2, cy, cx + croixMm / 2, cy, 0.2);
  drawLine(page, cx, cy - croixMm / 2, cx, cy + croixMm / 2, 0.2);
  const coins = [[x, y, 1, 1], [x + tailleMm, y, -1, 1], [x, y + tailleMm, 1, -1], [x + tailleMm, y + tailleMm, -1, -1]];
  for (const [px, py, dx, dy] of coins) {
    for (let i = 0; i <= graduationCoinMm; i++) {
      const L = i % 10 === 0 ? 3.5 : i % 5 === 0 ? 2.5 : 1.5;
      drawLine(page, px + dx * i, py, px + dx * i, py + dy * L, 0.2); // sur le bord horizontal
      drawLine(page, px, py + dy * i, px + dx * L, py + dy * i, 0.2); // sur le bord vertical
    }
  }
}

/** Fleche pleine pointant vers le haut de la page (marqueur d'orientation). x = axe, yPointe = sommet. */
export function drawArrowUp(page, { x, yPointe, hauteurMm = 32, teteMm = 9, largeurTeteMm = 9 }) {
  drawPolygonFill(page, [[x, yPointe], [x - largeurTeteMm / 2, yPointe + teteMm], [x + largeurTeteMm / 2, yPointe + teteMm]]);
  drawLine(page, x, yPointe + teteMm, x, yPointe + hauteurMm, 0.8);
}

/** Case a cocher + libelle ; y = ligne de base du libelle. Renvoie le x de fin (mm). */
export function drawCheckbox(page, { x, y, label, font, size = 8, caseMm = 3.5 }) {
  drawRectStroke(page, x, y - caseMm + 0.3, caseMm, caseMm, 0.2);
  drawLabel(page, label, x + caseMm + 1.5, y, { font, size });
  return x + caseMm + 1.5 + font.widthOfTextAtSize(label, size) / PT_PAR_MM;
}
