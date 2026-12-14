// Apercus Planche (plusieurs images deplacables sur une page) et Affiche (grille numerotee sur l'image).
// Meme habillage que l'apercu « Image » (regles, zone sure hachuree) : on reutilise Apercu.construire.
// Aucun style en attribut HTML (CSP) : uniquement CSSOM et attributs SVG.
import { Apercu } from './apercu.js';
import { echelleApercu, aimanter, bornerSurFeuille } from './apercu-geometrie.js';

const NS = 'http://www.w3.org/2000/svg';
const el = (tag, cls) => { const e = document.createElement(tag); if (cls) e.className = cls; return e; };
const sv = (tag, attrs = {}, cls) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (cls) e.setAttribute('class', cls);
  return e;
};
const px = (v) => `${Math.round(v * 100) / 100}px`;

/** Page de planche : images deplacables au doigt, traits de coupe, zone sure. */
export class ApercuPlanche extends Apercu {
  /** @param {{wMax:number,hMax:number,onDeplacer:(id:string,pos:{x:number,y:number})=>void,onChoisir?:(id:string)=>void}} o */
  constructor(conteneur, o) { super(conteneur, { ...o, regles: true, interactif: true, cotes: false }); this.items = new Map(); }

  brancher() { /* le glissement est branche sur chaque image (voir creerItem) */ }

  construire(papier) {
    super.construire(papier);
    this.items = new Map();
    this.img.hidden = true; this.fmt.hidden = true;
    this.couche = el('div', 'pv-couche');
    this.feuille.append(this.couche);
    this.coupes = sv('svg', { viewBox: `0 0 ${papier.largeur} ${papier.hauteur}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' }, 'pv-coupes');
    this.feuille.append(this.coupes);
  }

  creerItem(id) {
    const div = el('div', 'pv-img pv-it'); const pic = el('img'); pic.alt = ''; pic.decoding = 'async'; div.append(pic);
    div.addEventListener('pointerdown', (e) => {
      const b = this.boites.get(id); if (!b) return;
      div.setPointerCapture(e.pointerId);
      this.drag = { id, px: e.clientX, py: e.clientY, x: b.x, y: b.y, l: b.l, h: b.h }; this.aimantePrec = false;
      div.classList.add('glisse'); this.o.onChoisir?.(id); e.preventDefault();
    });
    div.addEventListener('pointermove', (e) => {
      const d = this.drag; if (!d || d.id !== id) return;
      const brut = { x: d.x + (e.clientX - d.px) / this.s, y: d.y + (e.clientY - d.py) / this.s };
      const taille = { l: d.l, h: d.h };
      const a = aimanter(bornerSurFeuille(brut, taille, this.papier), taille, this.zoneSure, this.papier);
      if (a.aimante && !this.aimantePrec && navigator.userActivation?.hasBeenActive) navigator.vibrate?.(10);
      this.aimantePrec = a.aimante;
      this.o.onDeplacer(id, { x: a.x, y: a.y });
    });
    const fin = (e) => {
      if (!this.drag || this.drag.id !== id) return;
      this.drag = null; div.classList.remove('glisse');
      try { div.releasePointerCapture(e.pointerId); } catch { /* deja libere */ }
    };
    div.addEventListener('pointerup', fin); div.addEventListener('pointercancel', fin);
    return { div, pic };
  }

  /**
   * @param {{papier:object, sure:object, etiquette:string, coupes:{de:number[],a:number[]}[],
   *   items:{id:string,boite:object,url:string,tourne:boolean,warn:boolean,choisi:boolean}[]}} d
   */
  maj(d) {
    const cle = `${d.papier.largeur}x${d.papier.hauteur}`;
    if (cle !== this.cle) { this.cle = cle; this.construire(d.papier); }
    const s = this.s;
    this.papier = d.papier; this.zoneSure = d.sure; this.boites = new Map(d.items.map((i) => [i.id, i.boite]));
    this.pv.setAttribute('aria-label', d.etiquette);
    Object.assign(this.sure.style, { left: px(d.sure.x * s), top: px(d.sure.y * s), width: px(d.sure.l * s), height: px(d.sure.h * s) });
    const presents = new Set(d.items.map((i) => i.id));
    for (const [id, it] of this.items) if (!presents.has(id)) { it.div.remove(); this.items.delete(id); }
    for (const i of d.items) {
      let it = this.items.get(i.id);
      if (!it) { it = this.creerItem(i.id); this.items.set(i.id, it); this.couche.append(it.div); }
      const b = i.boite;
      Object.assign(it.div.style, { left: px(b.x * s), top: px(b.y * s), width: px(b.l * s), height: px(b.h * s) });
      if (it.pic.dataset.url !== i.url) { it.pic.src = i.url; it.pic.dataset.url = i.url; }
      // image tournee d'un quart de tour horaire : l'<img> a les cotes echanges, centre, puis tourne
      if (i.tourne) {
        Object.assign(it.pic.style, { position: 'absolute', width: px(b.h * s), height: px(b.l * s), left: px((b.l - b.h) * s / 2), top: px((b.h - b.l) * s / 2), transform: 'rotate(90deg)' });
      } else {
        Object.assign(it.pic.style, { position: '', width: '', height: '', left: '', top: '', transform: '' });
      }
      it.div.classList.toggle('warn', !!i.warn);
      it.div.classList.toggle('choisi', !!i.choisi);
    }
    // traits de coupe
    this.coupes.textContent = '';
    for (const c of d.coupes) this.coupes.append(sv('line', { x1: c.de[0], y1: c.de[1], x2: c.a[0], y2: c.a[1] }));
  }
}

/** Affiche entiere (miniature) : image + lignes de coupe, bandes de recouvrement et numeros des feuilles. */
export class ApercuAffiche {
  constructor(conteneur, { wMax = 340, hMax = 400 } = {}) { this.c = conteneur; this.wMax = wMax; this.hMax = hMax; }

  /**
   * @param {{url:string, L:number, H:number, bornesX:number[], bornesY:number[], recouvrement:number, feuilles:{nom:string,visible:object}[], etiquette:string}} d
   */
  maj(d) {
    const cle = JSON.stringify([d.url, d.L, d.H, d.bornesX, d.bornesY, d.recouvrement, d.feuilles.map((f) => f.nom), d.etiquette]);
    if (cle === this.cle) return;
    this.cle = cle;
    const s = echelleApercu({ largeur: d.L, hauteur: d.H }, this.wMax, this.hMax);
    this.c.textContent = '';
    const cadre = el('div', 'af-cadre');
    cadre.setAttribute('role', 'img'); cadre.setAttribute('aria-label', d.etiquette);
    cadre.style.width = px(d.L * s); cadre.style.height = px(d.H * s);
    const pic = el('img'); pic.alt = ''; pic.src = d.url; pic.decoding = 'async';
    const svg = sv('svg', { viewBox: `0 0 ${d.L} ${d.H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' }, 'af-grille');
    const r = d.recouvrement;
    const interieurs = (b) => b.slice(1, -1);
    if (r > 0) {
      for (const x of interieurs(d.bornesX)) svg.append(sv('rect', { x: x - r / 2, y: 0, width: r, height: d.H }, 'bande'));
      for (const y of interieurs(d.bornesY)) svg.append(sv('rect', { x: 0, y: y - r / 2, width: d.L, height: r }, 'bande'));
    }
    for (const x of interieurs(d.bornesX)) svg.append(sv('line', { x1: x, y1: 0, x2: x, y2: d.H }, 'coupe'));
    for (const y of interieurs(d.bornesY)) svg.append(sv('line', { x1: 0, y1: y, x2: d.L, y2: y }, 'coupe'));
    // numeros : ~12 px a l'ecran, reduits si la feuille est trop petite pour les contenir
    for (const f of d.feuilles) {
      const v = f.visible, cx = v.x + v.l / 2, cy = v.y + v.h / 2;
      const souhaitee = 12 / s, tient = Math.min(v.l / (0.62 * f.nom.length + 0.9), v.h / 1.6);
      const taille = Math.min(souhaitee, tient);
      const w = taille * (0.62 * f.nom.length + 0.7), hh = taille * 1.4;
      svg.append(sv('rect', { x: cx - w / 2, y: cy - hh / 2, width: w, height: hh }, 'etiquette'));
      const t = sv('text', { x: cx, y: cy, 'font-size': taille, 'text-anchor': 'middle', 'dominant-baseline': 'central' }, 'num');
      t.textContent = f.nom; svg.append(t);
    }
    cadre.append(pic, svg);
    this.c.append(cadre);
  }
}
