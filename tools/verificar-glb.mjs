// Revisa un .glb de autos: lista cada malla con sus triángulos y comprueba que estén
// <tipo>_pintura y <tipo>_detalle de los 4 tipos que lee `src/app/drive-3d/car-models.ts`.
//
// Uso: node tools/verificar-glb.mjs public/models/autos.glb [--min-triangulos N] [--max-triangulos N] [--max-bytes N]
//      node tools/verificar-glb.mjs public/models/entorno-hd.glb --mallas a,b,c [--max-triangulos-malla N] [--max-bytes N]
// Los topes de triángulos valen por tipo (pintura + detalle); --max-bytes es el peso del archivo.
// Con --mallas se exigen esas mallas por nombre (en lugar de los 4 tipos de auto) y --max-triangulos-malla vale por malla.
// Sale con 0 si está todo; con 1 si falta algo, algo queda fuera de rango o no se puede leer el archivo.
import { readFileSync, statSync } from 'node:fs';

const TIPOS = ['sedan', 'hatch', 'pickup', 'furgon'];
const PARTES = ['pintura', 'detalle'];

function leerGlb(ruta) {
  const datos = readFileSync(ruta);
  if (datos.length < 20 || datos.readUInt32LE(0) !== 0x46546c67) throw new Error('no es un archivo .glb');
  const largoJson = datos.readUInt32LE(12);
  if (datos.readUInt32LE(16) !== 0x4e4f534a) throw new Error('el primer bloque no es JSON');
  return JSON.parse(datos.subarray(20, 20 + largoJson).toString('utf8'));
}

function triangulos(gltf, malla) {
  let total = 0;
  for (const primitiva of malla.primitives ?? []) {
    const accesor = primitiva.indices ?? primitiva.attributes.POSITION;
    total += gltf.accessors[accesor].count / 3;
  }
  return total;
}

function leerOpciones(argumentos) {
  const opciones = {};
  const nombres = {
    '--min-triangulos': 'minTriangulos',
    '--max-triangulos': 'maxTriangulos',
    '--max-triangulos-malla': 'maxTriangulosMalla',
    '--max-bytes': 'maxBytes',
  };
  let ruta;
  for (let i = 0; i < argumentos.length; i++) {
    if (argumentos[i] === '--mallas') {
      const lista = argumentos[++i];
      if (!lista) {
        console.error('Falta la lista de mallas después de --mallas');
        process.exit(1);
      }
      opciones.mallas = lista.split(',').filter(Boolean);
      continue;
    }
    const clave = nombres[argumentos[i]];
    if (clave) {
      const valor = Number(argumentos[++i]);
      if (!Number.isFinite(valor)) {
        console.error(`Falta un número después de ${argumentos[i - 1]}`);
        process.exit(1);
      }
      opciones[clave] = valor;
    } else if (!ruta && !argumentos[i].startsWith('--')) {
      ruta = argumentos[i];
    } else {
      console.error(`Argumento desconocido: ${argumentos[i]}`);
      process.exit(1);
    }
  }
  return { ruta, opciones };
}

const { ruta, opciones } = leerOpciones(process.argv.slice(2));
if (!ruta) {
  console.error('Uso: node tools/verificar-glb.mjs <archivo.glb> [--min-triangulos N] [--max-triangulos N] [--max-bytes N] [--mallas a,b,c] [--max-triangulos-malla N]');
  process.exit(1);
}

let gltf;
let bytes;
try {
  bytes = statSync(ruta).size;
  gltf = leerGlb(ruta);
} catch (error) {
  console.error(`No se pudo leer ${ruta}: ${error.message}`);
  process.exit(1);
}

// El nombre del objeto de Blender queda en el nodo; el de la malla puede llevar un sufijo.
const nombres = new Map();
for (const nodo of gltf.nodes ?? []) {
  if (nodo.mesh !== undefined && nodo.name) nombres.set(nodo.name, gltf.meshes[nodo.mesh]);
}

console.log(`${ruta}: ${bytes} bytes, ${nombres.size} mallas`);
for (const [nombre, malla] of [...nombres].sort(([a], [b]) => a.localeCompare(b))) {
  console.log(`  ${nombre.padEnd(18)} ${String(triangulos(gltf, malla)).padStart(6)} triángulos`);
}

const esperadas = opciones.mallas ?? TIPOS.flatMap((tipo) => PARTES.map((parte) => `${tipo}_${parte}`));
const faltan = esperadas.filter((n) => !nombres.has(n));
if (faltan.length > 0) {
  console.error(`Faltan mallas: ${faltan.join(', ')}`);
  process.exit(1);
}

const fuera = [];
if (opciones.mallas) {
  for (const nombre of opciones.mallas) {
    const total = triangulos(gltf, nombres.get(nombre));
    if (opciones.maxTriangulosMalla !== undefined && total > opciones.maxTriangulosMalla) fuera.push(`${nombre}: ${total} > máximo por malla ${opciones.maxTriangulosMalla}`);
  }
} else {
  for (const tipo of TIPOS) {
    const total = PARTES.reduce((suma, parte) => suma + triangulos(gltf, nombres.get(`${tipo}_${parte}`)), 0);
    console.log(`  ${tipo.padEnd(18)} ${String(total).padStart(6)} triángulos en total`);
    if (opciones.minTriangulos !== undefined && total < opciones.minTriangulos) fuera.push(`${tipo}: ${total} < mínimo ${opciones.minTriangulos}`);
    if (opciones.maxTriangulos !== undefined && total > opciones.maxTriangulos) fuera.push(`${tipo}: ${total} > máximo ${opciones.maxTriangulos}`);
  }
}
if (opciones.maxBytes !== undefined && bytes > opciones.maxBytes) fuera.push(`archivo: ${bytes} bytes > máximo ${opciones.maxBytes}`);
if (fuera.length > 0) {
  console.error('Fuera de rango:');
  for (const motivo of fuera) console.error('  ' + motivo);
  process.exit(1);
}
console.log(opciones.mallas ? `OK: están las ${opciones.mallas.length} mallas pedidas.` : 'OK: están los 4 tipos con pintura y detalle.');
