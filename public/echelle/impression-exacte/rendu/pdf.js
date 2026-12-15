// Adaptateur plan -> PDF. SEUL endroit du module (avec dessin/controle.js) qui convertit des mm en points.
// pdf-lib est injecte : `import * as pdfLib from 'pdf-lib'` (Node) ou la copie locale de vendor/ (navigateur).
//
// Images : les octets d'origine sont inseres tels quels (embedJpg / embedPng) : pas de recompression, pas de
// decodage, pas de canvas. WebP : pdf-lib ne le lit pas ; l'appli convertit d'abord en PNG sans perte (voir LISEZMOI).
// Orientation EXIF : appliquee par la matrice de placement, jamais en reencodant.
import { PT_PAR_MM, ErreurImpression } from '../unites.js';
import { detecterFormat, matriceImageMm, nettoyerJpeg } from '../exif.js';
import { initialiserDessin, drawLine, drawRectStroke, drawLabel, drawSquare } from '../dessin/controle.js';
import { creerRenduVectoriel } from './vectoriel-pdf.js';

const OK = new Set(['jpeg', 'png']);

/**
 * Les 6 nombres de la matrice `cm` de correction d'une page (espace papier en pt, y vers le haut -> page PDF), pour
 * qu'un autre moteur PDF applique la meme correction sans recopier la formule : Q = (P − T) / K.
 * @param {{kx:number, ky:number, tx:number, ty:number}} t  transformation (correction.js), tx/ty en mm
 * @param {number} hauteurMm  hauteur du papier
 */
export function matriceCorrectionPt(t, hauteurMm) {
  const Hpt = hauteurMm * PT_PAR_MM;
  return [1 / t.kx, 0, 0, 1 / t.ky, -t.tx * PT_PAR_MM / t.kx, Hpt * (1 - 1 / t.ky) + t.ty * PT_PAR_MM / t.ky];
}

/**
 * @param {object} plan  PlanDocument
 * @param {{pdfLib:object, images?:Record<string,Uint8Array>, vecteurs?:Record<string,object>, calquesMasques?:string[], date?:Date}} o
 *   images : octets d'origine par id de source ; vecteurs : contenus vectoriels par id (sinon plan.contenus)
 * @returns {Promise<import('pdf-lib').PDFDocument>}
 */
export async function rendrePdf(plan, { pdfLib, images = {}, vecteurs = {}, calquesMasques = [], date = new Date(), auteur = 'Échelle' }) {
  const { PDFDocument, StandardFonts, pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject,
    rectangle, clip, endPath, rgb } = pdfLib;
  const gris = (g) => (Array.isArray(g) ? rgb(g[0], g[1], g[2]) : rgb(g, g, g)); // couleur : 0 = noir, 1 = blanc, ou [r,g,b]
  initialiserDessin(pdfLib);
  const pdf = await PDFDocument.create();
  pdf.setTitle(plan.nomFichier.replace(/\.pdf$/, ''));
  pdf.setAuthor(auteur);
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
  let vec = null; // cree a la premiere rencontre d'un element vectoriel : un PDF d'images reste identique a l'octet pres
  const contenuVectoriel = (id) => {
    const c = vecteurs[id] ?? plan.contenus?.[id];
    if (!c) throw new ErreurImpression('contenu-absent', `Contenu vectoriel « ${id} » manquant.`);
    return c;
  };

  for (const p of plan.pages) {
    const { papier: pa, transfo: t } = p;
    const page = pdf.addPage([pa.largeur * PT_PAR_MM, pa.hauteur * PT_PAR_MM]);
    const Hpt = pa.hauteur * PT_PAR_MM;
    // Correction : espace « intention » (papier, y vers le haut, en pt) -> page PDF. Voir correction.js.
    if (p.corrige) page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...matriceCorrectionPt(t, pa.hauteur)));
    for (const el of p.elements) {
      switch (el.type) {
        case 'image': {
          const emb = await image(el.source);
          const nom = page.node.newXObject('Image', emb.ref);
          const [a, b, c, d, e, f] = matriceImageMm(el.boite, el.orientationExif);
          // Affiche : `decoupe` (mm papier) = rectangle de decoupe (clip) ; seule cette partie de l'image est visible.
          // L'image reste incrustee une seule fois (cache `incrustees`) et chaque page n'en montre qu'un morceau.
          const decoupe = el.decoupe ? [rectangle(el.decoupe.x * PT_PAR_MM, Hpt - (el.decoupe.y + el.decoupe.h) * PT_PAR_MM,
            el.decoupe.l * PT_PAR_MM, el.decoupe.h * PT_PAR_MM), clip(), endPath()] : [];
          // mm (Y vers le bas) -> pt (y vers le haut) ; l'objet image PDF mesure 1 x 1 dans son repere
          page.pushOperators(pushGraphicsState(), ...decoupe,
            concatTransformationMatrix(a * PT_PAR_MM, -b * PT_PAR_MM, c * PT_PAR_MM, -d * PT_PAR_MM, e * PT_PAR_MM, Hpt - f * PT_PAR_MM),
            drawObject(nom), popGraphicsState());
          break;
        }
        case 'vectoriel': {
          // Meme pose qu'une image : un tampon (Form XObject) incruste une fois, place par une matrice, decoupe en option.
          // Repere du tampon = mm du contenu (y vers le bas) ; `origine` = point de la feuille (mm) ou tombe son (0, 0).
          vec ??= creerRenduVectoriel(pdf, pdfLib);
          const f = await vec.forme(el.source, contenuVectoriel(el.source), { echelle: el.echelle ?? 1, calquesMasques });
          const nom = page.node.newXObject('Form', f.ref);
          const [ox, oy] = el.origine;
          const decoupe = el.decoupe ? [rectangle(el.decoupe.x * PT_PAR_MM, Hpt - (el.decoupe.y + el.decoupe.h) * PT_PAR_MM,
            el.decoupe.l * PT_PAR_MM, el.decoupe.h * PT_PAR_MM), clip(), endPath()] : [];
          page.pushOperators(pushGraphicsState(), ...decoupe,
            concatTransformationMatrix(PT_PAR_MM, 0, 0, -PT_PAR_MM, ox * PT_PAR_MM, Hpt - oy * PT_PAR_MM),
            drawObject(nom), popGraphicsState());
          break;
        }
        case 'ligne':
          if (el.couleur === undefined) drawLine(page, el.de[0], el.de[1], el.a[0], el.a[1], el.epaisseur ?? 0.2);
          else page.drawLine({ start: { x: el.de[0] * PT_PAR_MM, y: Hpt - el.de[1] * PT_PAR_MM }, end: { x: el.a[0] * PT_PAR_MM, y: Hpt - el.a[1] * PT_PAR_MM },
            thickness: (el.epaisseur ?? 0.2) * PT_PAR_MM, color: gris(el.couleur) });
          break;
        case 'rect':
          if (el.remplissage === undefined && el.couleur === undefined) drawRectStroke(page, el.boite.x, el.boite.y, el.boite.l, el.boite.h, el.epaisseur ?? 0.2);
          else page.drawRectangle({ x: el.boite.x * PT_PAR_MM, y: Hpt - (el.boite.y + el.boite.h) * PT_PAR_MM,
            width: el.boite.l * PT_PAR_MM, height: el.boite.h * PT_PAR_MM,
            color: el.remplissage === undefined ? undefined : gris(el.remplissage),
            borderColor: el.couleur === undefined ? undefined : gris(el.couleur), borderWidth: el.couleur === undefined ? 0 : (el.epaisseur ?? 0.2) * PT_PAR_MM });
          break;
        case 'cercle': page.drawCircle({ x: el.centre[0] * PT_PAR_MM, y: Hpt - el.centre[1] * PT_PAR_MM, size: el.rayon * PT_PAR_MM,
          borderWidth: (el.epaisseur ?? 0.2) * PT_PAR_MM, borderColor: gris(el.couleur ?? 0) }); break;
        case 'texte': drawLabel(page, el.texte, el.pos[0], el.pos[1], {
          font: el.gras ? fonts.bold : fonts.regular, size: el.corps ?? 8,
          align: el.ancre === 'milieu' ? 'center' : el.ancre === 'fin' ? 'right' : 'left' }); break;
        case 'carre-controle': drawSquare(page, { x: el.x, y: el.y, tailleMm: el.cote }); break;
        default: throw new ErreurImpression('element-inconnu', `Élément de plan inconnu : ${el.type}`);
      }
    }
    if (p.corrige) page.pushOperators(popGraphicsState());
  }
  vec?.finaliser();
  return pdf;
}

/** Raccourci : plan -> octets du PDF (sans flux d'objets compresses : relisible et deterministe). */
export async function rendrePdfOctets(plan, o) {
  return (await rendrePdf(plan, o)).save({ useObjectStreams: false });
}
