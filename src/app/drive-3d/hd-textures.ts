/**
 * Texturas del modo HD, generadas por código con un `<canvas>`: no son archivos, así que no suman
 * descargas y el modo estándar no las crea. Están en tonos grises claros (media cerca de 0.93) para
 * multiplicar el color del material sin cambiarle el tono. Se repiten sin costura: una sola por tipo
 * de superficie, con los UV en metros dividido por el tamaño del mosaico (`HD_LOOK.*TileM`).
 */
import * as THREE from 'three';

const TEXTURE_SIZE = 256;

/** Números al azar repetibles: la misma textura sale igual cada vez. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function newCanvas(): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = TEXTURE_SIZE;
  canvas.height = TEXTURE_SIZE;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No se pudo crear el canvas de la textura');
  return { canvas, context };
}

function toTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Mancha suave que se repite sin cortes: se dibuja también corrida un mosaico hacia cada lado. */
function drawWrappedBlob(context: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string): void {
  for (const dx of [-TEXTURE_SIZE, 0, TEXTURE_SIZE]) {
    for (const dy of [-TEXTURE_SIZE, 0, TEXTURE_SIZE]) {
      const gradient = context.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, radius);
      gradient.addColorStop(0, color);
      gradient.addColorStop(1, 'rgba(128,128,128,0)');
      context.fillStyle = gradient;
      context.fillRect(x + dx - radius, y + dy - radius, radius * 2, radius * 2);
    }
  }
}

/** Suma ruido de grano a cada píxel (más o menos `amount` niveles de gris). */
function addGrain(context: CanvasRenderingContext2D, random: () => number, amount: number): void {
  const image = context.getImageData(0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
  for (let i = 0; i < image.data.length; i += 4) {
    const noise = (random() - 0.5) * amount;
    image.data[i] += noise;
    image.data[i + 1] += noise;
    image.data[i + 2] += noise;
  }
  context.putImageData(image, 0, 0);
}

/** Asfalto: grano fino, manchas claras y oscuras, piedritas y unas pocas grietas. */
export function createAsphaltTexture(): THREE.CanvasTexture {
  const { canvas, context } = newCanvas();
  const random = seededRandom(7);
  context.fillStyle = 'rgb(240,240,240)';
  context.fillRect(0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
  for (let i = 0; i < 40; i++) {
    drawWrappedBlob(context, random() * TEXTURE_SIZE, random() * TEXTURE_SIZE, 8 + random() * 18, random() < 0.5 ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.12)');
  }
  // Grano grueso: parches de unos pocos píxeles, que se siguen viendo de lejos.
  for (let i = 0; i < 2200; i++) {
    const shade = random() < 0.5 ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.16)';
    context.fillStyle = shade;
    context.fillRect(random() * TEXTURE_SIZE, random() * TEXTURE_SIZE, 3 + random() * 5, 3 + random() * 5);
  }
  addGrain(context, random, 44);
  // Piedritas: puntos chicos más claros y más oscuros.
  for (let i = 0; i < 700; i++) {
    context.fillStyle = random() < 0.5 ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.3)';
    context.fillRect(random() * TEXTURE_SIZE, random() * TEXTURE_SIZE, 1 + random() * 1.5, 1 + random() * 1.5);
  }
  // Grietas finas, lejos del borde para que el mosaico no marque cortes.
  context.strokeStyle = 'rgba(50,50,50,0.6)';
  context.lineWidth = 1;
  for (let crack = 0; crack < 3; crack++) {
    let x = 30 + random() * (TEXTURE_SIZE - 60);
    let y = 30 + random() * (TEXTURE_SIZE - 60);
    context.beginPath();
    context.moveTo(x, y);
    for (let step = 0; step < 24; step++) {
      x = Math.min(TEXTURE_SIZE - 20, Math.max(20, x + (random() - 0.5) * 14));
      y = Math.min(TEXTURE_SIZE - 20, Math.max(20, y + (random() - 0.35) * 8));
      context.lineTo(x, y);
    }
    context.stroke();
  }
  return toTexture(canvas);
}

/**
 * Desgaste de la pintura de las líneas, para usar como `alphaMap`: blanco donde hay pintura y negro
 * donde se gastó. Manchones irregulares y rayas finas.
 */
export function createWornPaintTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No se pudo crear el canvas de la textura');
  const random = seededRandom(11);
  context.fillStyle = '#fff';
  context.fillRect(0, 0, size, size);
  context.fillStyle = '#000';
  // Manchones: varios rectángulos chicos juntos, para que el borde no sea redondo.
  for (let patch = 0; patch < 26; patch++) {
    const [px, py] = [random() * size, random() * size];
    const pieces = 3 + Math.floor(random() * 4);
    for (let i = 0; i < pieces; i++) {
      context.fillRect(px + (random() - 0.5) * 12, py + (random() - 0.5) * 12, 2 + random() * 7, 2 + random() * 7);
    }
  }
  // Rayas finas.
  context.strokeStyle = '#000';
  context.lineWidth = 1;
  for (let i = 0; i < 20; i++) {
    const [x, y] = [random() * size, random() * size];
    context.beginPath();
    context.moveTo(x, y);
    context.lineTo(x + (random() - 0.5) * 40, y + (random() - 0.5) * 10);
    context.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/** Pasto: manchas de claro y oscuro, matas, hojas cortas y unos parches de tierra (tono cálido). */
export function createGrassTexture(): THREE.CanvasTexture {
  const { canvas, context } = newCanvas();
  const random = seededRandom(23);
  context.fillStyle = 'rgb(238,238,238)';
  context.fillRect(0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
  // Manchas suaves y chicas: las grandes y los parches de tierra se repetían a la vista (ver `breakTextureRepetition`).
  for (let i = 0; i < 36; i++) {
    drawWrappedBlob(context, random() * TEXTURE_SIZE, random() * TEXTURE_SIZE, 8 + random() * 16, random() < 0.5 ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)');
  }
  // Matas: grupos de rectángulos claros y oscuros de unos pocos píxeles.
  for (let i = 0; i < 1800; i++) {
    context.fillStyle = random() < 0.5 ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.18)';
    context.fillRect(random() * TEXTURE_SIZE, random() * TEXTURE_SIZE, 2 + random() * 5, 2 + random() * 6);
  }
  addGrain(context, random, 36);
  // Hojas: rayitas cortas casi verticales.
  for (let i = 0; i < 1500; i++) {
    const [x, y] = [random() * TEXTURE_SIZE, random() * TEXTURE_SIZE];
    context.strokeStyle = random() < 0.5 ? 'rgba(255,255,255,0.4)' : 'rgba(0,0,0,0.35)';
    context.beginPath();
    context.moveTo(x, y);
    context.lineTo(x + (random() - 0.5) * 3, y - 2 - random() * 4);
    context.stroke();
  }
  return toTexture(canvas);
}
