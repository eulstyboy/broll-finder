// Apercu a l'echelle de la feuille (DOM). Les positions sont calculees en px a partir des mm : rien n'est recopie de la maquette.
// Aucun style en attribut HTML (CSP) : uniquement des proprietes CSSOM (el.style.x = ...).
import { echelleApercu, aimanter, bornerSurFeuille } from './apercu-geometrie.js';
import { formaterFr } from '../impression-exacte/index.js';

const el = (tag, cls) => { const e = document.createElement(tag); if (cls) e.className = cls; return e; };
const px = (v) => `${Math.round(v * 100) / 100}px`;

export class Apercu {
  /**
   * @param {HTMLElement} conteneur
   * @param {{wMax:number,hMax:number,regles:boolean,interactif:boolean,cotes:boolean,onDeplacer?:(pos:{x:number,y:number})=>void}} o
   */
  constructor(conteneur, o) {
    this.c = conteneur; this.o = o; this.cle = ''; this.drag = null; this.aimantePrec = false;
  }

  /** Reconstruit la grille quand le papier change. */
  construire(papier) {
    const s = echelleApercu(papier, this.o.wMax, this.o.hMax);
    this.s = s;
    const R = this.o.regles ? 16 : 0;
    this.c.textContent = '';
    const pv = el('div', 'pv');
    pv.setAttribute('role', 'img');
    pv.style.gridTemplateColumns = `${R}px ${px(papier.largeur * s)}`;
    pv.style.gridTemplateRows = `${R}px ${px(papier.hauteur * s)}`;
    this.pv = pv;
    if (this.o.regles) {
      const rx = el('div', 'pv-rx'), ry = el('div', 'pv-ry');
      rx.setAttribute('aria-hidden', 'true'); ry.setAttribute('aria-hidden', 'true');
      const pas = 10 * s; // une graduation par cm
      rx.style.background = `linear-gradient(90deg,currentColor 1px,transparent 1px) 0 100%/${pas}px 5px repeat-x`;
      ry.style.background = `linear-gradient(180deg,currentColor 1px,transparent 1px) 100% 0/5px ${pas}px repeat-y`;
      for (let mm = 0; mm <= papier.largeur; mm += 50) { const i = el('i'); i.textContent = String(mm / 10); i.style.left = px(mm * s); rx.append(i); }
      for (let mm = 0; mm <= papier.hauteur; mm += 50) { const i = el('i'); i.textContent = String(mm / 10); i.style.top = px(mm * s); ry.append(i); }
      pv.append(rx, ry);
    }
    const feuille = el('div', 'pv-sheet');
    feuille.style.gridColumn = this.o.regles ? '2' : '1'; feuille.style.gridRow = this.o.regles ? '2' : '1';
    feuille.style.width = px(papier.largeur * s); feuille.style.height = px(papier.hauteur * s);
    this.feuille = feuille;
    this.sure = el('div', 'pv-safe'); this.fmt = el('div', 'pv-fmt'); this.img = el('div', 'pv-img');
    this.pic = el('img'); this.pic.alt = ''; this.pic.decoding = 'async'; this.img.append(this.pic);
    feuille.append(this.sure, this.fmt, this.img);
    if (this.o.cotes) {
      this.cw = el('span', 'pv-cote'); this.ch = el('span', 'pv-cote');
      feuille.append(this.cw, this.ch);
    }
    pv.append(feuille);
    this.c.append(pv);
    if (this.o.interactif) this.brancher();
  }

  brancher() {
    const img = this.img;
    img.addEventListener('pointerdown', (e) => {
      if (!this.boite) return;
      img.setPointerCapture(e.pointerId);
      this.drag = { px: e.clientX, py: e.clientY, x: this.boite.x, y: this.boite.y };
      this.aimantePrec = false;
      img.classList.add('glisse');
      e.preventDefault();
    });
    img.addEventListener('pointermove', (e) => {
      if (!this.drag) return;
      const brut = { x: this.drag.x + (e.clientX - this.drag.px) / this.s, y: this.drag.y + (e.clientY - this.drag.py) / this.s };
      const b = bornerSurFeuille(brut, this.boite, this.papier);
      const a = aimanter(b, this.boite, this.zoneSure, this.papier);
      if (a.aimante && !this.aimantePrec && navigator.userActivation?.hasBeenActive) navigator.vibrate?.(10);
      this.aimantePrec = a.aimante;
      this.o.onDeplacer?.({ x: a.x, y: a.y });
    });
    const fin = (e) => {
      if (!this.drag) return;
      this.drag = null; img.classList.remove('glisse');
      try { img.releasePointerCapture(e.pointerId); } catch { /* deja libere */ }
    };
    img.addEventListener('pointerup', fin);
    img.addEventListener('pointercancel', fin);
  }

  /**
   * @param {{papier:object, sure:object, boite:object|null, cadreFormat:object|null, url:string|null, hors:boolean, etiquette:string, cotes?:boolean}} d
   */
  maj(d) {
    const cle = `${d.papier.largeur}x${d.papier.hauteur}`;
    if (cle !== this.cle) { this.cle = cle; this.construire(d.papier); }
    const s = this.s;
    this.papier = d.papier; this.zoneSure = d.sure; this.boite = d.boite;
    this.pv.setAttribute('aria-label', d.etiquette);
    Object.assign(this.sure.style, { left: px(d.sure.x * s), top: px(d.sure.y * s), width: px(d.sure.l * s), height: px(d.sure.h * s) });
    const visible = !!d.boite;
    this.img.hidden = !visible;
    if (this.cw) { this.cw.hidden = !visible; this.ch.hidden = !visible; }
    this.fmt.hidden = !d.cadreFormat;
    if (d.cadreFormat) Object.assign(this.fmt.style, { left: px(d.cadreFormat.x * s), top: px(d.cadreFormat.y * s), width: px(d.cadreFormat.l * s), height: px(d.cadreFormat.h * s) });
    if (!visible) return;
    const b = d.boite;
    Object.assign(this.img.style, { left: px(b.x * s), top: px(b.y * s), width: px(b.l * s), height: px(b.h * s) });
    if (d.url && this.pic.dataset.url !== d.url) { this.pic.src = d.url; this.pic.dataset.url = d.url; }
    this.img.classList.toggle('warn', !!d.hors);
    if (this.cw) {
      const dehorsH = b.y * s < 14, dehorsV = b.x * s < 34;
      const dedans = dehorsH || dehorsV;
      this.cw.textContent = formaterFr(b.l, 1); this.ch.textContent = formaterFr(b.h, 1);
      this.cw.classList.toggle('dedans', dedans); this.ch.classList.toggle('dedans', dedans);
      if (!dedans) {
        Object.assign(this.cw.style, { left: px((b.x + b.l / 2) * s), top: px(b.y * s - 14), transform: 'translateX(-50%)' });
        Object.assign(this.ch.style, { left: px(b.x * s - 4), top: px((b.y + b.h / 2) * s), transform: 'translate(-100%,-50%)' });
      } else {
        Object.assign(this.cw.style, { left: px((b.x + b.l / 2) * s), top: px(b.y * s + 3), transform: 'translateX(-50%)' });
        Object.assign(this.ch.style, { left: px(b.x * s + 3), top: px((b.y + b.h / 2) * s), transform: 'translateY(-50%)' });
      }
    }
  }
}
