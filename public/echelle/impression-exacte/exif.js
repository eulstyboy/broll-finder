// Orientation EXIF d'un JPEG (1 a 8), lue sur les octets. Pure : aucun decodage d'image, aucun reencodage.
// Renvoie 1 si absente ou illisible. PNG/WebP : 1.

/** @param {Uint8Array} o */
export function lireOrientationJpeg(o) {
  if (!(o?.length > 4 && o[0] === 0xff && o[1] === 0xd8)) return 1;
  let p = 2;
  while (p + 4 <= o.length) {
    if (o[p] !== 0xff) { p++; continue; }
    const marqueur = o[p + 1];
    if (marqueur === 0xff) { p++; continue; }
    if (marqueur === 0xda || marqueur === 0xd9) break;         // debut des donnees / fin : plus de metadonnees
    if (marqueur >= 0xd0 && marqueur <= 0xd8 || marqueur === 0x01) { p += 2; continue; }
    const long = (o[p + 2] << 8) | o[p + 3];
    if (marqueur === 0xe1 && o[p + 4] === 0x45 && o[p + 5] === 0x78 && o[p + 6] === 0x69 && o[p + 7] === 0x66) { // « Exif »
      return lireTiff(o, p + 10, Math.min(o.length, p + 2 + long));
    }
    p += 2 + long;
  }
  return 1;
}

function lireTiff(o, debut, fin) {
  if (debut + 8 > fin) return 1;
  const le = o[debut] === 0x49 && o[debut + 1] === 0x49;
  if (!le && !(o[debut] === 0x4d && o[debut + 1] === 0x4d)) return 1;
  const u16 = (i) => (le ? o[i] | (o[i + 1] << 8) : (o[i] << 8) | o[i + 1]);
  const u32 = (i) => (le ? (o[i] | (o[i + 1] << 8) | (o[i + 2] << 16) | (o[i + 3] << 24)) >>> 0
                          : ((o[i] << 24) | (o[i + 1] << 16) | (o[i + 2] << 8) | o[i + 3]) >>> 0);
  const ifd = debut + u32(debut + 4);
  if (ifd + 2 > fin) return 1;
  const n = u16(ifd);
  for (let k = 0; k < n; k++) {
    const e = ifd + 2 + 12 * k;
    if (e + 12 > fin) break;
    if (u16(e) === 0x0112) { const v = u16(e + 8); return v >= 1 && v <= 8 ? v : 1; }
  }
  return 1;
}

/**
 * Retire d'un JPEG les segments APP1 (EXIF, XMP), APP13 (IPTC) et COM (vie privee : appareil, date, lieu).
 * Garde APP0, APP2 (profil ICC), APP14 (Adobe) et tout le reste. Le flux compresse est recopie octet pour octet.
 * L'orientation doit etre lue AVANT (lireOrientationJpeg) : elle est appliquee par la matrice de placement.
 */
export function nettoyerJpeg(o) {
  if (!(o?.length > 4 && o[0] === 0xff && o[1] === 0xd8)) return o;
  const morceaux = [o.subarray(0, 2)];
  let p = 2;
  while (p + 4 <= o.length) {
    if (o[p] !== 0xff) break;
    const m = o[p + 1];
    if (m === 0xff) { p++; continue; }
    if (m === 0xda || m === 0xd9) break;
    if ((m >= 0xd0 && m <= 0xd7) || m === 0x01) { morceaux.push(o.subarray(p, p + 2)); p += 2; continue; }
    const fin = p + 2 + ((o[p + 2] << 8) | o[p + 3]);
    if (!(m === 0xe1 || m === 0xed || m === 0xfe)) morceaux.push(o.subarray(p, fin));
    p = fin;
  }
  morceaux.push(o.subarray(p));
  const sortie = new Uint8Array(morceaux.reduce((n, x) => n + x.length, 0));
  let i = 0; for (const x of morceaux) { sortie.set(x, i); i += x.length; }
  return sortie;
}

/** Orientations 5 a 8 : largeur et hauteur affichees sont echangees par rapport aux pixels du fichier. */
export const orientationEchangeLesCotes = (o) => o >= 5 && o <= 8;

/** Format du fichier d'apres ses premiers octets : 'jpeg' | 'png' | 'webp' | null. */
export function detecterFormat(o) {
  if (o?.length > 12) {
    if (o[0] === 0xff && o[1] === 0xd8) return 'jpeg';
    if (o[0] === 0x89 && o[1] === 0x50 && o[2] === 0x4e && o[3] === 0x47) return 'png';
    if (o[0] === 0x52 && o[1] === 0x49 && o[2] === 0x46 && o[3] === 0x46 && o[8] === 0x57 && o[9] === 0x45 && o[10] === 0x42 && o[11] === 0x50) return 'webp';
  }
  return null;
}

/**
 * Pour chaque orientation EXIF : (u, v) normalises dans l'image du FICHIER (v vers le bas)
 * -> (x, y) normalises dans l'image AFFICHEE (y vers le bas).
 */
export const TRANSFORMS_EXIF = {
  1: (u, v) => [u, v], 2: (u, v) => [1 - u, v], 3: (u, v) => [1 - u, 1 - v], 4: (u, v) => [u, 1 - v],
  5: (u, v) => [v, u], 6: (u, v) => [1 - v, u], 7: (u, v) => [1 - v, 1 - u], 8: (u, v) => [v, 1 - u],
};

/**
 * Matrice de placement d'une image dans `boite` (mm, espace papier, y vers le bas), orientation EXIF comprise.
 * Renvoie [a,b,c,d,e,f] : (s,t) dans le carre unite de l'objet image PDF (s vers la droite, t VERS LE HAUT,
 * donc t = 1 - v) -> (X, Y) en mm sur la feuille (Y vers le bas) :  X = a*s + c*t + e ;  Y = b*s + d*t + f.
 */
export function matriceImageMm(boite, orientation = 1) {
  const f = TRANSFORMS_EXIF[orientation] ?? TRANSFORMS_EXIF[1];
  const pt = (s, t) => { const [x, y] = f(s, 1 - t); return [boite.x + boite.l * x, boite.y + boite.h * y]; };
  const [ox, oy] = pt(0, 0), [sx, sy] = pt(1, 0), [tx, ty] = pt(0, 1);
  return [sx - ox, sy - oy, tx - ox, ty - oy, ox, oy];
}
