// Adaptateur plan -> PDF. SEUL endroit du module (avec dessin/controle.js) qui convertit des mm en points.
// pdf-lib est injecte : `import * as pdfLib from 'pdf-lib'` (Node) ou la copie locale de vendor/ (navigateur).
//
// Images : les octets d'origine sont inseres tels quels (embedJpg / embedPng) : pas de recompression, pas de
// decodage, pas de canvas. WebP : pdf-lib ne le lit pas ; l'appli convertit d'abord en PNG sans perte (voir LISEZMOI).
// Orientation EXIF : appliquee par la matrice de placement, jamais en reencodant.
import { PT_PAR_MM, ErreurImpression } from '../unites.js';
import { detecterFormat, matriceImageMm, nettoyerJpeg } from '../exif.js';
import { initialiserDessin, drawLine, drawRectStroke, drawLabel, drawSquare } from '../dessin/controle.js';

const OK = new Set(['jpeg', 'png']);

/**
 * @param {object} plan  PlanDocument
 * @param {{pdfLib:object, images?:Record<string,Uint8Array>, date?:Date}} o  images : octets d'origine par id de source
 * @returns {Promise<import('pdf-lib').PDFDocument>}
 */
export async function rendrePdf(plan, { pdfLib, images = {}, date = new Date() }) {
  const { PDFDocument, StandardFonts, pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } = pdfLib;
  initialiserDessin(pdfLib);
  const pdf = await PDFDocument.create();
  pdf.setTitle(plan.nomFichier.replace(/\.pdf$/, ''));
  pdf.setAuthor('Échelle');
  pdf.setCreator('impression-exacte');
  pdf.setProducer('pdf-lib');
  pdf.setCreationDate(date); pdf.setModificationDate(date);

  const fonts = { regular: await pdf.embedFont(StandardFonts.Courier), bold: await pdf.embedFont(StandardFonts.CourierBold) };
  const incrustees = new Map();
  async function image(id) {
    if (incrustees.has(id)) return incrustees.get(id);
    const octets = images[id];
    if (!octets) throw new ErreurImpression('image-absente', `Octets de l'image « ${id} » manquants.`);
    const fmt = detecterFormat(octets);
    if (!OK.has(fmt)) {
      throw new ErreurImpression('format-image', fmt === 'webp'
        ? 'WebP : convertissez d\'abord en PNG sans perte (canvas, côté appli), pdf-lib ne lit pas le WebP.'
        : 'Format d\'image non reconnu (JPEG, PNG ou WebP attendus).');
    }
    const e = await (fmt === 'jpeg' ? pdf.embedJpg(nettoyerJpeg(octets)) : pdf.embedPng(octets));
    incrustees.set(id, e);
    return e;
  }

  for (const p of plan.pages) {
    const { papier: pa, transfo: t } = p;
    const page = pdf.addPage([pa.largeur * PT_PAR_MM, pa.hauteur * PT_PAR_MM]);
    const Hpt = pa.hauteur * PT_PAR_MM;
    // Correction : espace « intention » (papier, y vers le haut, en pt) -> page PDF. Voir correction.js.
    if (p.corrige) {
      page.pushOperators(pushGraphicsState(), concatTransformationMatrix(
        1 / t.kx, 0, 0, 1 / t.ky, -t.tx * PT_PAR_MM / t.kx, Hpt * (1 - 1 / t.ky) + t.ty * PT_PAR_MM / t.ky));
    }
    for (const el of p.elements) {
      switch (el.type) {
        case 'image': {
          const emb = await image(el.source);
          const nom = page.node.newXObject('Image', emb.ref);
          const [a, b, c, d, e, f] = matriceImageMm(el.boite, el.orientationExif);
          // mm (Y vers le bas) -> pt (y vers le haut) ; l'objet image PDF mesure 1 x 1 dans son repere
          page.pushOperators(pushGraphicsState(),
            concatTransformationMatrix(a * PT_PAR_MM, -b * PT_PAR_MM, c * PT_PAR_MM, -d * PT_PAR_MM, e * PT_PAR_MM, Hpt - f * PT_PAR_MM),
            drawObject(nom), popGraphicsState());
          break;
        }
        case 'ligne': drawLine(page, el.de[0], el.de[1], el.a[0], el.a[1], el.epaisseur ?? 0.2); break;
        case 'rect': drawRectStroke(page, el.boite.x, el.boite.y, el.boite.l, el.boite.h, el.epaisseur ?? 0.2); break;
        case 'texte': drawLabel(page, el.texte, el.pos[0], el.pos[1], {
          font: el.gras ? fonts.bold : fonts.regular, size: el.corps ?? 8,
          align: el.ancre === 'milieu' ? 'center' : el.ancre === 'fin' ? 'right' : 'left' }); break;
        case 'carre-controle': drawSquare(page, { x: el.x, y: el.y, tailleMm: el.cote }); break;
        default: throw new ErreurImpression('element-inconnu', `Élément de plan inconnu : ${el.type}`);
      }
    }
    if (p.corrige) page.pushOperators(popGraphicsState());
  }
  return pdf;
}

/** Raccourci : plan -> octets du PDF (sans flux d'objets compresses : relisible et deterministe). */
export async function rendrePdfOctets(plan, o) {
  return (await rendrePdf(plan, o)).save({ useObjectStreams: false });
}
