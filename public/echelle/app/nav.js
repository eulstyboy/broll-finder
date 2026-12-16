// Navigation entre ecrans, branchee sur l'historique du navigateur : le bouton « retour » d'Android revient a l'ecran precedent
// (au lieu de quitter l'appli) et ferme d'abord une feuille ouverte. Un seul document, un ecran visible a la fois.
// `idx` = nombre d'entrees d'historique empilees depuis l'ecran de depart ; sert a « remettre a zero » (retour a l'accueil).
const ecrans = () => document.querySelectorAll('.ecran');
const reduit = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

let idx = 0;
let courant = null;
let pendant = null;            // ecran a afficher quand le retour en arriere (reinitialiser) sera termine
let attenteFermeture = null;   // resolution de fermerFeuille()
let garde = (nom) => nom;      // peut rediriger vers un autre ecran (ex. flux sans image)
let rendu = () => {};
let feuilleOuverte = null;

export const ecranCourant = () => courant;

function montrer(nom, { frais = true } = {}) {
  const cible = garde(nom) ?? nom;
  if (cible !== nom) { history.replaceState({ ecran: cible, idx }, ''); }
  const change = cible !== courant;
  for (const e of ecrans()) e.hidden = e.dataset.ecran !== cible;
  courant = cible;
  rendu(cible);
  if (change && frais) {
    window.scrollTo({ top: 0, behavior: 'auto' });
    const titre = document.querySelector(`[data-ecran="${cible}"] [id^="t-"]`);
    titre?.focus({ preventScroll: true });
  }
}

export function demarrer(nom, { garde: g, rendu: r }) {
  garde = g ?? garde; rendu = r ?? rendu;
  idx = 0;
  history.replaceState({ ecran: nom, idx: 0 }, '');
  window.addEventListener('popstate', surRetour);
  montrer(nom);
}

export function aller(nom) {
  idx += 1;
  history.pushState({ ecran: nom, idx }, '');
  montrer(nom);
}

/** Remplace l'ecran courant (pas de nouvelle entree d'historique). */
export function remplacer(nom) {
  history.replaceState({ ecran: nom, idx }, '');
  montrer(nom);
}

/** Retour : l'ecran precedent ; sans historique (point de depart), on va a l'accueil. */
export function retour() {
  if (idx > 0) history.back();
  else remplacer('accueil');
}

/** Revient au point de depart de l'historique puis y affiche `nom` : « retour » ne rejoue pas le parcours termine. */
export function reinitialiser(nom) {
  if (idx === 0) { fermerSansHistorique(); remplacer(nom); return; }
  pendant = nom;
  history.go(-idx);
}

function surRetour(e) {
  const s = e.state;
  if (!s || !s.ecran) return;
  idx = s.idx ?? 0;
  const ouverte = feuilleOuverte;
  if (ouverte && !s.feuille) { fermerSansHistorique(); }
  if (pendant && idx === 0) {
    const cible = pendant; pendant = null;
    history.replaceState({ ecran: cible, idx: 0 }, '');
    montrer(cible);
  } else if (!pendant) {
    montrer(s.ecran, { frais: !ouverte });
  }
  if (attenteFermeture) { const r = attenteFermeture; attenteFermeture = null; r(); }
}

/* ---------- feuilles modales (<dialog>) : une entree d'historique par feuille ouverte ---------- */
export function ouvrirFeuille(id) {
  const d = document.getElementById(id);
  if (!d || d.open) return;
  idx += 1;
  history.pushState({ ecran: courant, idx, feuille: id }, '');
  feuilleOuverte = d;
  d.addEventListener('close', surFermetureNative, { once: true });
  d.showModal();
  d.querySelector('input:not([hidden]), button')?.focus?.({ preventScroll: true });
}

function surFermetureNative() {
  // fermeture par Echap ou par un bouton : on depile l'entree d'historique de la feuille
  if (feuilleOuverte && history.state?.feuille) { feuilleOuverte = null; history.back(); }
  else feuilleOuverte = null;
}

function fermerSansHistorique() {
  const d = feuilleOuverte; feuilleOuverte = null;
  if (d?.open) { d.removeEventListener('close', surFermetureNative); d.close(); }
}

/** Ferme la feuille ouverte ; la promesse se resout quand l'historique est revenu a l'ecran. */
export function fermerFeuille() {
  const d = feuilleOuverte;
  if (!d) return Promise.resolve();
  return new Promise((resolve) => {
    attenteFermeture = resolve;
    d.close(); // -> surFermetureNative -> history.back() -> surRetour
  });
}

export { reduit };
