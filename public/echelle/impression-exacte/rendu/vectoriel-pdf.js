// Contenu vectoriel -> PDF. Chaque contenu devient UN Form XObject (un « tampon » PDF), dessine en mm, y vers le bas,
// et reutilise sur toutes les pages qui le montrent (affiche : une tuile = le meme tampon + un rectangle de decoupe).
// Cle de cache : (id du contenu, echelle) ; l'affiche en fabrique deux : taille reelle et miniature du plan.
//
// Epaisseur de trait : le tampon est pose DANS la matrice de correction de la page (1/kx, 1/ky). Le crayon PDF est
// donc une ellipse w/kx × w/ky dans le fichier (anisotropie kx/ky − 1 ≈ 0,17 % pour la Tango X, soit 0,0005 mm sur un
// trait de 0,3 mm) que l'imprimante, en reduisant de kx et ky, ramene a un disque de diametre w : le trait IMPRIME
// mesure exactement w dans toutes les directions, comme la geometrie. Decision : on garde ce choix (aucune
// compensation), c'est le seul qui donne la bonne epaisseur sur la feuille. Detail : LISEZMOI, § Vectoriel.
import { ErreurImpression } from '../unites.js';
import { aplatir, boiteDessins } from '../vectoriel.js';

const r5 = (v) => Math.round(v * 1e5) / 1e5; // 10 nm : sans effet mesurable, flux plus court
const EXTREMITES = { plat: 0, rond: 1, carre: 2 };
const JOINTURES = { angle: 0, rond: 1, biseau: 2 };
const NOMS_POLICES = { Helvetica: 'Helvetica', 'Helvetica-Bold': 'HelveticaBold', Courier: 'Courier', 'Courier-Bold': 'CourierBold' };

/** Couleur du modele -> [r, g, b] ou niveau de gris. */
export function couleurPdf(c) {
  if (typeof c === 'number') return { gris: Math.min(1, Math.max(0, c)) };
  if (Array.isArray(c) && c.length === 3) return { rvb: c.map((v) => Math.min(1, Math.max(0, v))) };
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(c));
  if (m) return { rvb: [m[1], m[2], m[3]].map((h) => parseInt(h, 16) / 255) };
  throw new ErreurImpression('couleur-invalide', `Couleur illisible : ${JSON.stringify(c)} (0..1, [r,g,b] ou '#rrggbb').`);
}

/**
 * @param {import('pdf-lib').PDFDocument} pdf
 * @param {object} pdfLib  exports de pdf-lib
 */
export function creerRenduVectoriel(pdf, pdfLib) {
  const { PDFName, PDFHexString, PDFOperator, PDFOperatorNames: N, StandardFonts, pushGraphicsState, popGraphicsState,
    concatTransformationMatrix, setLineWidth, setDashPattern, setLineCap, setLineJoin, setStrokingGrayscaleColor,
    setStrokingRgbColor, setFillingGrayscaleColor, setFillingRgbColor, moveTo, lineTo, appendBezierCurve, closePath,
    stroke, fill, fillAndStroke, beginText, endText, setFontAndSize, showText, endMarkedContent } = pdfLib;
  const op = (nom, ...args) => PDFOperator.of(nom, args);
  const formes = new Map(), polices = new Map(), calques = new Map();
  let nCalque = 0;

  async function police(nom) {
    if (!polices.has(nom)) polices.set(nom, pdf.embedFont(StandardFonts[NOMS_POLICES[nom]]));
    return polices.get(nom);
  }
  function calque(nom) {
    if (!calques.has(nom)) {
      const ref = pdf.context.register(pdf.context.obj({ Type: 'OCG', Name: PDFHexString.fromText(nom) }));
      calques.set(nom, { ref, cle: `L${nCalque++}` });
    }
    return calques.get(nom);
  }
  const couleur = (c, trait) => {
    const k = couleurPdf(c);
    if (k.gris !== undefined) return trait ? setStrokingGrayscaleColor(k.gris) : setFillingGrayscaleColor(k.gris);
    return trait ? setStrokingRgbColor(...k.rvb) : setFillingRgbColor(...k.rvb);
  };

  /**
   * Form XObject d'un contenu, a une echelle donnee. Repere du tampon : mm du contenu, y vers le bas.
   * @returns {Promise<{ref:object, boite:object, avertissements:object[]}>}
   */
  async function forme(id, contenu, { echelle = 1, calquesMasques = [] } = {}) {
    const cle = `${id}@${echelle}@${calquesMasques.join(',')}`;
    if (formes.has(cle)) return formes.get(cle);
    const { dessins, avertissements } = aplatir(contenu, { echelle, calquesMasques });
    const boite = boiteDessins(dessins, true);
    const ops = [], ressPolices = {}, ressCalques = {};
    let calqueOuvert = null;
    for (const d of dessins) {
      if (d.calque !== calqueOuvert) {
        if (calqueOuvert !== null) ops.push(endMarkedContent());
        const c = calque(d.calque); ressCalques[c.cle] = c.ref;
        ops.push(op(N.BeginMarkedContentSequence, PDFName.of('OC'), PDFName.of(c.cle)));
        calqueOuvert = d.calque;
      }
      ops.push(pushGraphicsState());
      if (d.genre === 'texte') {
        const f = await police(d.police);
        ressPolices[d.police] ??= { cle: `F${Object.keys(ressPolices).length}`, ref: f.ref };
        const m = d.matrice.map(r5);
        ops.push(couleur(d.couleur, false), concatTransformationMatrix(...m), beginText(),
          setFontAndSize(ressPolices[d.police].cle, r5(d.taille)), showText(f.encodeText(d.texte)), endText());
      } else {
        const t = d.trait, rempli = d.remplissage !== null && d.remplissage !== undefined;
        if (!t && !rempli) { ops.push(popGraphicsState()); continue; }
        if (t) {
          ops.push(setLineWidth(r5(t.epaisseur)), couleur(t.couleur, true),
            setLineCap(EXTREMITES[t.extremite] ?? 0), setLineJoin(JOINTURES[t.jointure] ?? 1));
          if (t.pointille) ops.push(setDashPattern(t.pointille.map(r5), r5(t.phase ?? 0)));
        }
        if (rempli) ops.push(couleur(d.remplissage, false));
        for (const sc of d.sousChemins) {
          ops.push(moveTo(r5(sc.depart[0]), r5(sc.depart[1])));
          for (const s of sc.segs) ops.push(s[0] === 'L' ? lineTo(r5(s[1]), r5(s[2])) : appendBezierCurve(...s.slice(1).map(r5)));
          if (sc.ferme) ops.push(closePath());
        }
        const pi = d.regle === 'pair-impair';
        ops.push(t && rempli ? (pi ? op(N.FillEvenOddAndStroke) : fillAndStroke()) : rempli ? (pi ? op(N.FillEvenOdd) : fill()) : stroke());
      }
      ops.push(popGraphicsState());
    }
    if (calqueOuvert !== null) ops.push(endMarkedContent());
    const font = {};
    for (const v of Object.values(ressPolices)) font[v.cle] = v.ref;
    const marge = 1; // mm : la boite du tampon ne doit jamais rogner un trait
    const flux = pdf.context.formXObject(ops, {
      BBox: [boite.x - marge, boite.y - marge, boite.x + boite.l + marge, boite.y + boite.h + marge].map(r5),
      Resources: { Font: font, Properties: ressCalques },
    });
    const res = { ref: pdf.context.register(flux), boite, avertissements };
    formes.set(cle, res);
    return res;
  }

  /** Declare les calques (Optional Content) dans le catalogue : ils apparaissent dans le panneau Calques des lecteurs PDF. */
  function finaliser() {
    if (!calques.size) return;
    const refs = [...calques.values()].map((c) => c.ref);
    pdf.catalog.set(PDFName.of('OCProperties'), pdf.context.obj({ OCGs: refs, D: { Order: refs, ON: refs, Name: PDFHexString.fromText('Échelle') } }));
  }

  return { forme, finaliser, calques };
}
