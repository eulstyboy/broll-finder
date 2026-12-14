// Alertes communes a Planche et Affiche : correction d'imprimante (profil absent, papier non etalonne, mode « Remplir »).
// Memes textes que l'ecran « Image » (calcul.js) pour que les trois modes parlent pareil.

/** @param {{code:string,message:string}[]} av  avertissements d'un plan */
export function alertesProfil(av) {
  const A = [];
  const a = (code) => av.find((x) => x.code === code);
  if (a('format-non-etalonne')) {
    A.push({ id: 'format-non-etalonne', bloquante: false, titre: 'Papier non étalonné', corps: a('format-non-etalonne').message,
      action: { id: 'etalonner', libelle: 'Page de contrôle', versControle: true } });
  }
  if (a('remplir-rogne')) A.push({ id: 'remplir', bloquante: false, titre: 'Mode « Remplir »', corps: a('remplir-rogne').message });
  if (a('sans-profil')) {
    A.push({ id: 'sans-profil', bloquante: false, titre: 'Sans correction',
      corps: 'Sans profil, la taille imprimée peut être plus petite que demandée (souvent de 2 à 3 % avec « Ajuster »). Pour une taille juste à la règle, étalonner l\'imprimante.',
      action: { id: 'etalonner', libelle: 'Étalonner l\'imprimante' } });
  }
  return A;
}
