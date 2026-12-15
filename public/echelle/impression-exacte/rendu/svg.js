// Contenu vectoriel -> SVG (apercu a l'ecran, export pour Inkscape / logiciels de decoupe). Unites : mm.
// Memes chemins que le PDF (aplatir) : ce que montre l'apercu est exactement ce qui sera imprime.
// Les calques deviennent des groupes « layer » (reconnus par Inkscape). Aucun DOM : on renvoie une chaine.
import { aplatir, boiteDessins } from '../vectoriel.js';
import { couleurPdf } from './vectoriel-pdf.js';

const n = (v) => String(Math.round(v * 1e4) / 1e4);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const FAMILLES = { Helvetica: 'Helvetica, Arial, sans-serif', Courier: '\'Courier New\', Courier, monospace' };

function couleurSvg(c) {
  const k = couleurPdf(c);
  const v = k.gris !== undefined ? [k.gris, k.gris, k.gris] : k.rvb;
  return `#${v.map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('')}`;
}

function cheminD(sousChemins) {
  return sousChemins.map((sc) => `M${n(sc.depart[0])} ${n(sc.depart[1])}${sc.segs.map((s) => (s[0] === 'L'
    ? `L${n(s[1])} ${n(s[2])}` : `C${s.slice(1).map(n).join(' ')}`)).join('')}${sc.ferme ? 'Z' : ''}`).join('');
}

/**
 * @param {object} contenu  contenuVectoriel
 * @param {{echelle?:number, marge?:number, fond?:any, calquesMasques?:string[]}} [o]  marge en mm autour du dessin
 * @returns {{svg:string, boite:object}}  svg : document autonome, width/height en mm (taille reelle a l'ecran a 100 %)
 */
export function contenuVersSvg(contenu, { echelle = 1, marge = 2, fond = null, calquesMasques = [] } = {}) {
  const { dessins } = aplatir(contenu, { echelle, calquesMasques });
  const b = boiteDessins(dessins, true);
  const x0 = b.x - marge, y0 = b.y - marge, L = b.l + 2 * marge, H = b.h + 2 * marge;
  const parCalque = new Map();
  for (const d of dessins) {
    let s;
    if (d.genre === 'texte') {
      const [a, bb, c, dd, e, f] = d.matrice; // espace texte (y vers le haut) -> SVG (y vers le bas) : matrice · diag(1, −1)
      const fam = FAMILLES[d.police.split('-')[0]];
      s = `<text transform="matrix(${[a, bb, -c, -dd, e, f].map(n).join(' ')})" font-family="${esc(fam)}"${d.police.endsWith('Bold') ? ' font-weight="bold"' : ''} font-size="${n(d.taille)}" fill="${couleurSvg(d.couleur)}">${esc(d.texte)}</text>`;
    } else {
      const t = d.trait, f = d.remplissage;
      if (!t && (f === null || f === undefined)) continue;
      const attrs = [`d="${cheminD(d.sousChemins)}"`, `fill="${f === null || f === undefined ? 'none' : couleurSvg(f)}"`];
      if (d.regle === 'pair-impair') attrs.push('fill-rule="evenodd"');
      if (t) {
        attrs.push(`stroke="${couleurSvg(t.couleur)}"`, `stroke-width="${n(t.epaisseur)}"`,
          `stroke-linecap="${{ plat: 'butt', rond: 'round', carre: 'square' }[t.extremite] ?? 'butt'}"`,
          `stroke-linejoin="${{ angle: 'miter', rond: 'round', biseau: 'bevel' }[t.jointure] ?? 'round'}"`);
        if (t.pointille) attrs.push(`stroke-dasharray="${t.pointille.map(n).join(' ')}"`, `stroke-dashoffset="${n(t.phase ?? 0)}"`);
      }
      s = `<path ${attrs.join(' ')}/>`;
    }
    if (!parCalque.has(d.calque)) parCalque.set(d.calque, []);
    parCalque.get(d.calque).push(s);
  }
  const groupes = [...parCalque].map(([nom, l], i) => `<g id="calque-${i}" inkscape:groupmode="layer" inkscape:label="${esc(nom)}">${l.join('')}</g>`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${n(L)}mm" height="${n(H)}mm" viewBox="${[x0, y0, L, H].map(n).join(' ')}">`
    + (fond === null ? '' : `<rect x="${n(x0)}" y="${n(y0)}" width="${n(L)}" height="${n(H)}" fill="${couleurSvg(fond)}"/>`)
    + groupes.join('') + '</svg>';
  return { svg, boite: { x: x0, y: y0, l: L, h: H } };
}
