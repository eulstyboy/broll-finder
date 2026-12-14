// Cote appli (DOM autorise) : WebP -> PNG sans perte, car pdf-lib ne lit pas le WebP.
// Le PNG est ensuite insere comme n'importe quelle image ; l'original n'est jamais modifie.
// createImageBitmap applique l'orientation du fichier : on passe donc orientationExif = 1 pour la source convertie.
export async function webpVersPng(octets) {
  const bitmap = await createImageBitmap(new Blob([octets], { type: 'image/webp' }));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return { octets: new Uint8Array(await blob.arrayBuffer()), largeurPx: bitmap.width, hauteurPx: bitmap.height, orientationExif: 1, mime: 'image/png' };
}
