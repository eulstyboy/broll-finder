// Lecture d'une image choisie ou partagee : format, dimensions en pixels, orientation EXIF.
// Les parties « pures » (dimensions, rapport) tournent sous Node (tests). Le decodage reel (apercu, WebP)
// utilise le navigateur et n'est appele que depuis lireImage(). L'image d'origine n'est jamais modifiee.
import { detecterFormat, lireOrientationJpeg, orientationEchangeLesCotes } from '../impression-exacte/index.js';
import { webpVersPng } from './webp-vers-png.js';

export const MESSAGES = {
  format: 'Format non pris en charge. Choisir une image JPEG, PNG ou WebP.',
  illisible: 'Cette image ne peut pas être lue. Essayer une autre image.',
};

/** Dimensions (pixels du FICHIER) d'un JPEG, lues dans le marqueur SOFn. null si introuvable. */
export function dimensionsJpeg(o) {
  let p = 2;
  while (p + 9 < o.length) {
    if (o[p] !== 0xff) { p++; continue; }
    const m = o[p + 1];
    if (m === 0xff) { p++; continue; }
    if ((m >= 0xd0 && m <= 0xd8) || m === 0x01) { p += 2; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { hauteurPx: (o[p + 5] << 8) | o[p + 6], largeurPx: (o[p + 7] << 8) | o[p + 8] };
    }
    if (m === 0xda || m === 0xd9) return null;
    p += 2 + ((o[p + 2] << 8) | o[p + 3]);
  }
  return null;
}

/** Dimensions d'un PNG (bloc IHDR). */
export function dimensionsPng(o) {
  if (o.length < 24) return null;
  const u32 = (i) => ((o[i] << 24) | (o[i + 1] << 16) | (o[i + 2] << 8) | o[i + 3]) >>> 0;
  return { largeurPx: u32(16), hauteurPx: u32(20) };
}

/** « 4:3 », « 3:2 »... : plus petit rapport entier (denominateur <= 20) a 1 % pres, sinon decimal. */
export function rapportTexte(l, h) {
  const r = l / h;
  for (let d = 1; d <= 20; d++) {
    const n = Math.round(r * d);
    if (n >= 1 && Math.abs(n / d - r) / r < 0.01) return `${n}:${d}`;
  }
  return r >= 1 ? `${r.toFixed(2).replace('.', ',')}:1` : `1:${(1 / r).toFixed(2).replace('.', ',')}`;
}

/**
 * Analyse des octets. Pure sauf pour le WebP (conversion canvas, navigateur uniquement).
 * @returns {Promise<{format:'jpeg'|'png', octets:Uint8Array, largeurPx:number, hauteurPx:number, orientationExif:number, depuisWebp:boolean}>}
 *  largeurPx/hauteurPx = pixels du fichier (avant orientation) ; octets = ce qui sera insere dans le PDF.
 */
export async function analyserOctets(octets, { convertirWebp = webpVersPng } = {}) {
  const fmt = detecterFormat(octets);
  if (!fmt) throw Object.assign(new Error(MESSAGES.format), { code: 'format' });
  let d, orientation = 1;
  if (fmt === 'jpeg') { d = dimensionsJpeg(octets); orientation = lireOrientationJpeg(octets); }
  else if (fmt === 'png') d = dimensionsPng(octets);
  else {
    let conv;
    try { conv = await convertirWebp(octets); } catch { throw Object.assign(new Error(MESSAGES.illisible), { code: 'illisible' }); }
    return { format: 'png', octets: conv.octets, largeurPx: conv.largeurPx, hauteurPx: conv.hauteurPx, orientationExif: 1, depuisWebp: true };
  }
  if (!d || !(d.largeurPx > 0 && d.hauteurPx > 0)) throw Object.assign(new Error(MESSAGES.illisible), { code: 'illisible' });
  return { format: fmt, octets, ...d, orientationExif: orientation, depuisWebp: false };
}

/** Pixels tels qu'affiches (orientation EXIF appliquee). */
export function pixelsAffiches(img) {
  return orientationEchangeLesCotes(img.orientationExif)
    ? { l: img.hauteurPx, h: img.largeurPx } : { l: img.largeurPx, h: img.hauteurPx };
}

/** Navigateur : fichier -> image prete (octets, dimensions, URL d'apercu). Erreurs : code 'format' ou 'illisible'. */
export async function lireImage(fichier) {
  const octets = new Uint8Array(await fichier.arrayBuffer());
  const a = await analyserOctets(octets);
  // Verifie que le navigateur sait l'afficher (apercu) : sinon le fichier est corrompu.
  const url = URL.createObjectURL(new Blob([octets], { type: fichier.type || 'application/octet-stream' }));
  try {
    const el = new Image(); el.src = url; await el.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw Object.assign(new Error(MESSAGES.illisible), { code: 'illisible' });
  }
  return { ...a, nom: fichier.name || 'image', url };
}
