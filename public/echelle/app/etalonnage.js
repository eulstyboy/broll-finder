// Écran Étalonnage : profils, page d'étalonnage (PDF V0), saisie des 4 mesures, contrôle 10 cm, export / import JSON, réglages.
import {
  analyserReleves, creerProfil, composerControle, papier, rendrePdfOctets, PROFIL_TANGO_X, ErreurImpression,
  MARGE_SECURITE_DEFAUT, SEUIL_PPP_DEFAUT,
} from '../impression-exacte/index.js';
import { S, $, fr, fixe, filtrerNombre, profilActif, sauver, notifier } from './etat.js';
import { lireNombre } from './calcul.js';
import { exporter, importer } from './stockage.js';
import { pdfEnFichier, partagerOuTelecharger, telecharger } from './sortie.js';
import { versEtalonnage } from './main.js';

const SERVICES = { android: 'Android', hpsmart: 'HP Smart' };
const MODES = { ajuster: 'Ajuster', remplir: 'Remplir' };
const URL_PAGE = 'etalonnage/echelle_etalonnage_A4.pdf';
const CHAMPS = ['xA0', 'xA18', 'yB0', 'yB18'];
let cbRetour = () => {};

export const ouvrirEtalonnage = (o) => versEtalonnage(o);

function schema(id, haut, lib0, lib18, bord, legende) {
  const el = $(id);
  el.innerHTML = `<svg viewBox="0 0 210 76" role="img" aria-label="${legende}">
    <rect x="0" y="0" width="210" height="76" fill="#f2efe6"/>
    <line x1="17" y1="46" x2="192" y2="46" stroke="#111" stroke-width="6" stroke-dasharray="0.7 9.02"/>
    <line x1="17" y1="46" x2="192" y2="46" stroke="#111" stroke-width="0.8"/>
    <line x1="17" y1="38" x2="17" y2="58" stroke="#ff5a1f" stroke-width="1.4"/>
    <line x1="192" y1="38" x2="192" y2="58" stroke="#ff5a1f" stroke-width="1.4"/>
    <line x1="0" y1="14" x2="17" y2="14" stroke="#ff5a1f" stroke-width="1.2"/>
    <line x1="0" y1="26" x2="192" y2="26" stroke="#ff5a1f" stroke-width="1.2"/>
    <line x1="17" y1="14" x2="17" y2="38" stroke="#ff5a1f" stroke-width=".6" stroke-dasharray="2 2"/>
    <line x1="192" y1="26" x2="192" y2="38" stroke="#ff5a1f" stroke-width=".6" stroke-dasharray="2 2"/>
    <rect x="0" y="0" width="2.5" height="76" fill="#111"/>
    <text x="21" y="12" font-size="10" fill="#111" font-weight="600">${lib0}</text>
    <text x="90" y="23" font-size="10" fill="#111" font-weight="600">${lib18}</text>
    <text x="8" y="70" font-size="9" fill="#111">${bord}</text>
    <text x="22" y="56" font-size="9" fill="#111">0</text>
    <text x="192" y="56" font-size="9" fill="#111" text-anchor="end">18 cm</text>
  </svg><figcaption></figcaption>`;
  el.querySelector('figcaption').textContent = haut;
}

/* ---------- liste des profils ---------- */
function rendreProfils() {
  const liste = $('liste-profils');
  liste.textContent = '';
  const ajouter = (id, a, b, r1, r2) => {
    const it = document.createElement('button');
    it.type = 'button'; it.className = 'pitem'; it.setAttribute('role', 'radio'); it.setAttribute('aria-checked', String(S.actif === id));
    it.innerHTML = '<span class="rd"></span><span class="tx"><span class="a"></span><span class="b"></span></span><span class="r"></span>';
    it.querySelector('.a').textContent = a; it.querySelector('.b').textContent = b;
    it.querySelector('.r').append(document.createTextNode(r1), document.createElement('br'), document.createTextNode(r2));
    it.addEventListener('click', () => { S.actif = id; sauver(); notifier(); rendreEtalonnage(); });
    liste.append(it);
  };
  for (const p of S.profils) {
    const etalonne = p.source !== 'brouillon';
    ajouter(p.id, p.nom, `${SERVICES[p.chemin.service]} · ${MODES[p.chemin.mode]} · ${p.papierReference}`,
      etalonne ? `×${fixe(1 / p.kx, 3)}` : 'non étalonné', etalonne ? `×${fixe(1 / p.ky, 3)}` : '');
  }
  ajouter(null, 'Sans correction', 'Impression telle quelle, sans profil', '×1,000', '×1,000');
  $('nb-profils').textContent = String(S.profils.length);
  $('btn-restaurer-tango').hidden = S.profils.some((p) => p.id === PROFIL_TANGO_X.id);
}

function rendreEtalonnage() {
  rendreProfils();
  const p = profilActif();
  $('bloc-profil').hidden = !p;
  $('btn-supprimer').hidden = !p;
  if (p) {
    if (document.activeElement !== $('p-nom')) $('p-nom').value = p.nom;
    for (const b of $('seg-service').children) b.setAttribute('aria-pressed', String(b.dataset.service === p.chemin.service));
    for (const b of $('seg-mode').children) b.setAttribute('aria-pressed', String(b.dataset.mode === p.chemin.mode));
    $('chemin-texte').textContent = `par ${SERVICES[p.chemin.service]}, en « ${MODES[p.chemin.mode]} »`;
  }
  if (document.activeElement !== $('r-marge')) $('r-marge').value = fr(S.prefs.margeSecurite, 1);
  if (document.activeElement !== $('r-seuil')) $('r-seuil').value = String(S.prefs.seuilPpp);
  rendreReleves();
}

function modifierProfil(patch) {
  const p = profilActif(); if (!p) return;
  const nouveau = creerProfil({ ...p, ...patch, date: p.creeLe });
  S.profils = S.profils.map((x) => (x.id === p.id ? nouveau : x));
  sauver(); notifier(); rendreEtalonnage();
}

/* ---------- mesures ---------- */
function lireReleves() {
  return Object.fromEntries(CHAMPS.map((c) => [c, lireNombre($(`r-${c}`).value)]));
}
let analyse = null;
function rendreReleves() {
  const r = lireReleves();
  const remplis = CHAMPS.filter((c) => $(`r-${c}`).value.trim() !== '');
  analyse = analyserReleves(r);
  const note = $('note-releves');
  for (const c of CHAMPS) {
    const champ = document.querySelector(`[data-releve="${c}"]`);
    const manque = remplis.length > 0 && analyse.manquants.includes(c);
    champ.classList.toggle('err', manque);
    champ.classList.toggle('ok', Number.isFinite(r[c]));
  }
  let msg = '';
  if (remplis.length && analyse.manquants.length) msg = `Saisie incomplète : il manque ${analyse.manquants.join(', ')}.`;
  else if (analyse.erreurs.length) msg = analyse.erreurs.join(' ');
  note.hidden = !msg; note.textContent = msg;
  const res = $('resultat-etalonnage');
  res.hidden = !analyse.ok;
  $('btn-enregistrer-profil').disabled = !analyse.ok || !profilActif();
  if (analyse.ok) {
    $('res-x').textContent = `Largeur · imprimé à ${fixe(analyse.kx * 100, 2)} %`;
    $('res-y').textContent = `Hauteur · imprimé à ${fixe(analyse.ky * 100, 2)} %`;
    const bx = document.createElement('b'); bx.textContent = `×${fixe(1 / analyse.kx, 3)}`; $('res-x').append(bx);
    const by = document.createElement('b'); by.textContent = `×${fixe(1 / analyse.ky, 3)}`; $('res-y').append(by);
    const m = analyse.blancs;
    $('mg-g').textContent = fr(m.gauche, 1); $('mg-h').textContent = fr(m.haut, 1); $('mg-d').textContent = fr(m.droite, 1); $('mg-b').textContent = fr(m.bas, 1);
  }
}

function enregistrerProfil() {
  if (!analyse?.ok) return;
  const r = lireReleves();
  const b = analyse.blancs;
  const p = profilActif();
  const nouveau = creerProfil({ ...p, kx: analyse.kx, ky: analyse.ky, decalage: { x: r.xA0 - analyse.kx * 15, y: r.yB0 - analyse.ky * 58.5 },
    blancs: b, papierReference: 'A4', source: 'mesure', date: new Date().toISOString() });
  S.profils = S.profils.map((x) => (x.id === p.id ? nouveau : x));
  sauver(); notifier(); rendreEtalonnage();
  const c = $('confirm-profil'); c.hidden = false; setTimeout(() => { c.hidden = true; }, 4000);
}

/* ---------- contrôle ---------- */
function rendreVerdict() {
  const l = lireNombre($('c-l').value), h = lireNombre($('c-h').value);
  const v = $('verdict');
  if (!Number.isFinite(l) || !Number.isFinite(h)) { v.hidden = true; return; }
  const ecart = Math.max(Math.abs(l - 100), Math.abs(h - 100));
  v.hidden = false;
  v.className = `verdict ${ecart <= 1 ? 'good' : 'bad'}`;
  v.textContent = '';
  const s = document.createElement('span');
  if (ecart <= 1) { const b = document.createElement('b'); b.textContent = 'Correction juste'; s.append(b, ` : écart de ${fr(ecart, 1)} mm, sous 1 mm.`); }
  else s.textContent = `Écart de ${fr(ecart, 1)} mm : refaire l'étalonnage.`;
  v.append(s);
}

/* ---------- livraison des pages ---------- */
async function pageEtalonnage() {
  const msg = $('msg-etalonnage'); msg.hidden = true;
  // Le PDF est un fichier statique du cache hors ligne. connect-src 'none' interdit fetch() : on lit le cache directement.
  try {
    const rep = typeof caches !== 'undefined' ? await caches.match(new URL(URL_PAGE, document.baseURI).href) : null;
    if (rep) { await partagerOuTelecharger(pdfEnFichier(await rep.arrayBuffer(), 'echelle_etalonnage_A4.pdf')); return; }
  } catch { /* on retombe sur le lien direct */ }
  const a = document.createElement('a'); a.href = URL_PAGE; a.download = 'echelle_etalonnage_A4.pdf'; a.hidden = true;
  document.body.append(a); a.click(); a.remove();
}

async function pageControle() {
  const msg = $('msg-etalonnage'); msg.hidden = true;
  try {
    const pdfLib = await import('../vendor/pdf-lib.esm.min.js');
    const plan = composerControle({ papier: papier('A4'), profil: profilActif(), margeSecurite: S.prefs.margeSecurite });
    await partagerOuTelecharger(pdfEnFichier(await rendrePdfOctets(plan, { pdfLib }), plan.nomFichier));
  } catch (e) { msg.textContent = `Impossible de fabriquer la page : ${e.message}`; msg.hidden = false; }
}

/* ---------- init ---------- */
export function initEtalonnage({ retour }) {
  cbRetour = retour;
  schema('schema-h', 'Règle horizontale A : distance du bord gauche. Schéma simplifié.', 'xA0', 'xA18', 'bord gauche', 'Schéma de la règle horizontale : distances du bord gauche aux repères A0 et A18');
  schema('schema-v', 'Règle verticale B, vue tournée d\'un quart de tour : le bord du haut est à gauche.', 'yB0', 'yB18', 'bord haut', 'Schéma de la règle verticale, vue tournée : distances du bord haut aux repères B0 et B18');

  $('btn-nouveau').addEventListener('click', () => {
    const p = creerProfil({ id: `p-${Date.now().toString(36)}`, nom: 'Nouvelle imprimante', chemin: { service: 'android', mode: 'ajuster' }, kx: 1, ky: 1, source: 'brouillon' });
    S.profils = [...S.profils, p]; S.actif = p.id; sauver(); notifier(); rendreEtalonnage(); $('p-nom').focus(); $('p-nom').select();
  });
  $('btn-restaurer-tango').addEventListener('click', () => {
    S.profils = [PROFIL_TANGO_X, ...S.profils.filter((p) => p.id !== PROFIL_TANGO_X.id)]; S.actif = PROFIL_TANGO_X.id; sauver(); notifier(); rendreEtalonnage();
  });
  $('p-nom').addEventListener('input', (e) => { const nom = e.target.value.trim(); if (nom) modifierProfil({ nom }); });
  for (const b of $('seg-service').children) b.addEventListener('click', () => modifierProfil({ chemin: { ...profilActif().chemin, service: b.dataset.service } }));
  for (const b of $('seg-mode').children) b.addEventListener('click', () => modifierProfil({ chemin: { ...profilActif().chemin, mode: b.dataset.mode } }));

  $('btn-page-etalonnage').addEventListener('click', pageEtalonnage);
  $('btn-page-controle').addEventListener('click', pageControle);
  for (const c of CHAMPS) $(`r-${c}`).addEventListener('input', (e) => { filtrerNombre(e.target); rendreReleves(); });
  $('btn-enregistrer-profil').addEventListener('click', enregistrerProfil);
  for (const id of ['c-l', 'c-h']) $(id).addEventListener('input', (e) => { filtrerNombre(e.target); rendreVerdict(); });

  $('btn-exporter').addEventListener('click', () => {
    telecharger(new Blob([exporter(S)], { type: 'application/json' }), 'echelle_reglages.json');
  });
  $('btn-importer').addEventListener('click', () => $('fichier-import').click());
  $('fichier-import').addEventListener('change', async (e) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    const m = $('msg-import'); m.hidden = false; m.classList.remove('erreur');
    try {
      const r = importer(await f.text(), S.profils);
      S.profils = r.profils;
      if (!profilActif() && S.profils.length) S.actif = S.profils[0].id;
      sauver(); notifier(); rendreEtalonnage();
      m.textContent = `${r.importes} profil${r.importes > 1 ? 's' : ''} importé${r.importes > 1 ? 's' : ''}.`;
    } catch (x) {
      m.classList.add('erreur'); m.textContent = 'Ce fichier n\'est pas un profil Échelle valide.';
    }
  });

  $('btn-supprimer').addEventListener('click', () => {
    const p = profilActif(); if (!p) return;
    const d = $('dlg-suppr');
    $('dlg-titre').textContent = `Supprimer le profil ${p.nom} ? Cette action est définitive.`;
    d.returnValue = '';
    d.addEventListener('close', () => {
      if (d.returnValue !== 'supprimer') return;
      S.profils = S.profils.filter((x) => x.id !== p.id);
      S.actif = S.profils[0]?.id ?? null;
      sauver(); notifier(); rendreEtalonnage();
    }, { once: true });
    d.showModal();
  });

  $('r-marge').addEventListener('input', (e) => {
    filtrerNombre(e.target);
    const v = lireNombre(e.target.value);
    if (Number.isFinite(v)) { S.prefs.margeSecurite = Math.min(10, Math.max(0, v)); sauver(); notifier(); }
  });
  $('r-marge').addEventListener('change', () => { $('r-marge').value = fr(S.prefs.margeSecurite, 1); });
  $('r-seuil').addEventListener('input', (e) => {
    filtrerNombre(e.target, { decimal: false });
    const v = parseInt(e.target.value, 10);
    if (Number.isFinite(v) && v >= 20) { S.prefs.seuilPpp = Math.min(600, v); sauver(); notifier(); }
  });
  $('r-seuil').addEventListener('change', () => { $('r-seuil').value = String(S.prefs.seuilPpp); });

  rendreEtalonnage();
}
