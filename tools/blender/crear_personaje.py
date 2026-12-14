"""
Genera al protagonista, el cadete de mandados, y lo exporta a public/models/personaje.glb.

Se corre desde Blender (Scripting > Run Script) o con el MCP de Blender:
    exec(open(r'<ruta>/tools/blender/crear_personaje.py', encoding='utf-8').read())

El archivo trae:
  - La malla `personaje`, una sola, con un material por pieza: piel, pelo, ojos, remera, pantalon,
    zapatillas, suela, mochila, mochila_detalle, reflectivo y logo. Los colores son de partida:
    en three.js se cambian por nombre de material (la remera, la piel, etc.).
  - El esqueleto `personaje_esqueleto` (raíz en los pies, cadera, columna, pecho, cuello, cabeza,
    brazos, antebrazos, manos, muslos, piernas y pies).
  - Tres animaciones en el lugar, para repetir en bucle: `quieto` (2 s), `caminar` (1 s, dos
    pasos: va bien a ~1,4 m/s) y `correr` (0,66 s: va bien a ~4 m/s). El juego mueve al personaje.

Ejes de Blender: mira hacia -Y, Z arriba (el exportador pasa a Y arriba y el frente queda en +Z,
que es el frente de glTF). Medidas en metros; mide 1,76 m y apoya en z = 0.
"""
import math
import os

import bmesh
import bpy
from mathutils import Matrix, Vector

# Raíz de este repo: sale de la ubicación del script; al correrlo con exec() (MCP de Blender)
# `__file__` no existe y se usa la variable de entorno VENADO_ABIERTO_RAIZ o la carpeta actual.
RAIZ_REPO = os.environ.get('VENADO_ABIERTO_RAIZ', os.getcwd())
if '__file__' in globals():
    RAIZ_REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SALIDA = os.path.join(RAIZ_REPO, 'public', 'models', 'personaje.glb')

NOMBRE = 'personaje'
NOMBRE_ESQUELETO = 'personaje_esqueleto'

# Colores de partida (sRGB). La remera naranja y la mochila verde agua se distinguen de lejos y no
# son los colores de ningún club de la ciudad.
COLORES = {
    'piel': 0xC68A62,
    'pelo': 0x2B1D14,
    'ojos': 0x1A1A1A,
    'remera': 0xF07A1A,
    'pantalon': 0x34506E,
    'zapatillas': 0xE9E9E4,
    'suela': 0x6E6E6E,
    'mochila': 0x1FA39A,
    'mochila_detalle': 0x1E2B2A,
    'reflectivo': 0xD8DDE0,
    'logo': 0xF5F0E6,
}
MATERIALES = list(COLORES)


def lineal(hex_srgb):
    """Color sRGB (0xRRGGBB) a lineal, que es lo que espera el nodo de Blender."""
    canales = [((hex_srgb >> s) & 255) / 255 for s in (16, 8, 0)]
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in canales) + (1.0,)


# ---------- Esqueleto ----------

# (hueso, cabeza, cola, padre). Los del lado izquierdo (+X) se espejan para el derecho.
HUESOS_CENTRO = [
    ('raiz', (0, 0, 0), (0, 0, 0.25), None),
    ('cadera', (0, 0, 0.93), (0, 0, 1.06), 'raiz'),
    ('columna', (0, 0, 1.06), (0, 0, 1.30), 'cadera'),
    ('pecho', (0, 0, 1.30), (0, 0, 1.45), 'columna'),
    ('cuello', (0, 0, 1.45), (0, 0, 1.55), 'pecho'),
    ('cabeza', (0, 0, 1.55), (0, 0, 1.76), 'cuello'),
]
HUESOS_LADO = [
    ('brazo', (0.215, 0, 1.43), (0.244, 0.008, 1.13), 'pecho'),
    ('antebrazo', (0.244, 0.008, 1.13), (0.252, 0, 0.88), 'brazo'),
    ('mano', (0.252, 0, 0.88), (0.255, 0, 0.75), 'antebrazo'),
    ('muslo', (0.10, 0, 0.93), (0.10, -0.008, 0.51), 'cadera'),
    ('pierna', (0.10, -0.008, 0.51), (0.10, 0, 0.09), 'muslo'),
    ('pie', (0.10, 0, 0.09), (0.10, -0.13, 0.03), 'pierna'),
]
LADOS = (('L', 1), ('R', -1))


def lista_huesos():
    huesos = list(HUESOS_CENTRO)
    for sufijo, signo in LADOS:
        for nombre, cabeza, cola, padre in HUESOS_LADO:
            espejar = lambda p: (p[0] * signo, p[1], p[2])
            padre_lado = padre if padre in dict((h[0], h) for h in HUESOS_CENTRO) else f'{padre}.{sufijo}'
            huesos.append((f'{nombre}.{sufijo}', espejar(cabeza), espejar(cola), padre_lado))
    return huesos


# ---------- Geometría ----------

class Cuerpo:
    """Una malla con material por cara y cada vértice pesado a uno o dos huesos."""

    def __init__(self, huesos):
        self.bm = bmesh.new()
        self.deformar = self.bm.verts.layers.deform.verify()
        self.indice_hueso = {nombre: i for i, nombre in enumerate(huesos)}
        self.lado = 'L'
        self.signo = 1

    def hueso(self, nombre):
        """Los huesos de brazo y pierna se nombran sin lado: toma el del lado que se está armando."""
        if nombre in self.indice_hueso:
            return self.indice_hueso[nombre]
        return self.indice_hueso[f'{nombre}.{self.lado}']

    def vertice(self, punto, pesos):
        x, y, z = punto
        v = self.bm.verts.new((x * self.signo, y, z))
        for hueso, peso in pesos.items():
            v[self.deformar][self.hueso(hueso)] = peso
        return v

    def cara(self, vertices, material):
        if self.signo < 0:
            vertices = list(reversed(vertices))
        cara = self.bm.faces.new(vertices)
        cara.material_index = MATERIALES.index(material)
        return cara

    def loft(self, anillos, lados=8):
        """Tubo cerrado entre elipses horizontales, de abajo hacia arriba.

        Cada anillo: (z, (x, y) del centro, (radio x, radio y), pesos, material del tramo que sube).
        """
        vueltas = []
        for z, (cx, cy), (rx, ry), pesos, _ in anillos:
            vuelta = []
            for i in range(lados):
                a = 2 * math.pi * i / lados
                vuelta.append(self.vertice((cx + rx * math.cos(a), cy + ry * math.sin(a), z), pesos))
            vueltas.append(vuelta)
        for k in range(len(vueltas) - 1):
            abajo, arriba = vueltas[k], vueltas[k + 1]
            for i in range(lados):
                j = (i + 1) % lados
                self.cara([abajo[i], abajo[j], arriba[j], arriba[i]], anillos[k][4])
        self.cara(list(reversed(vueltas[0])), anillos[0][4])
        self.cara(vueltas[-1], anillos[-1][4])

    def caja(self, minimo, maximo, pesos, material):
        (x0, y0, z0), (x1, y1, z1) = minimo, maximo
        v = [self.vertice((x, y, z), pesos) for z in (z0, z1) for y in (y0, y1) for x in (x0, x1)]
        for indices in ((0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (2, 6, 7, 3), (0, 4, 6, 2), (1, 3, 7, 5)):
            self.cara([v[i] for i in indices], material)

    def prisma_x(self, perfil_yz, x0, x1, pesos, material):
        """Perfil (y, z) en sentido antihorario visto desde +X, extruido de x0 a x1."""
        a = [self.vertice((x0, y, z), pesos) for y, z in perfil_yz]
        b = [self.vertice((x1, y, z), pesos) for y, z in perfil_yz]
        self.cara(list(reversed(a)), material)
        self.cara(b, material)
        for i in range(len(perfil_yz)):
            j = (i + 1) % len(perfil_yz)
            self.cara([a[i], a[j], b[j], b[i]], material)

    def elipsoide(self, centro, radios, pesos, material, lados=10, pisos=8, latitud_min=-90.0, inclinar=0.0):
        """Elipsoide (o casquete desde latitud_min) inclinado `inclinar` grados alrededor de X."""
        giro = Matrix.Rotation(math.radians(inclinar), 3, 'X')
        c = Vector(centro)
        vueltas = []
        polo_abajo = None
        for p in range(pisos + 1):
            lat = math.radians(latitud_min + (90.0 - latitud_min) * p / pisos)
            if p == pisos:
                break
            if latitud_min <= -90.0 and p == 0:
                polo_abajo = self.vertice(tuple(c + giro @ Vector((0, 0, -radios[2]))), pesos)
                continue
            vuelta = []
            for i in range(lados):
                a = 2 * math.pi * i / lados
                local = Vector((radios[0] * math.cos(lat) * math.cos(a),
                                radios[1] * math.cos(lat) * math.sin(a),
                                radios[2] * math.sin(lat)))
                vuelta.append(self.vertice(tuple(c + giro @ local), pesos))
            vueltas.append(vuelta)
        polo_arriba = self.vertice(tuple(c + giro @ Vector((0, 0, radios[2]))), pesos)
        for k in range(len(vueltas) - 1):
            for i in range(lados):
                j = (i + 1) % lados
                self.cara([vueltas[k][i], vueltas[k][j], vueltas[k + 1][j], vueltas[k + 1][i]], material)
        for i in range(lados):
            j = (i + 1) % lados
            self.cara([vueltas[-1][i], vueltas[-1][j], polo_arriba], material)
            if polo_abajo is not None:
                self.cara([vueltas[0][j], vueltas[0][i], polo_abajo], material)
        if polo_abajo is None:
            self.cara(list(reversed(vueltas[0])), material)

    def a_objeto(self, nombre, huesos):
        bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces)
        malla = bpy.data.meshes.new(nombre)
        self.bm.to_mesh(malla)
        self.bm.free()
        for material in MATERIALES:
            malla.materials.append(material_de(material))
        objeto = bpy.data.objects.new(nombre, malla)
        for hueso in huesos:
            objeto.vertex_groups.new(name=hueso)
        bpy.context.scene.collection.objects.link(objeto)
        return objeto


def material_de(nombre):
    material = bpy.data.materials.get(nombre) or bpy.data.materials.new(nombre)
    material.use_nodes = True
    principled = next(n for n in material.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    principled.inputs['Base Color'].default_value = lineal(COLORES[nombre])
    principled.inputs['Roughness'].default_value = 0.4 if nombre == 'reflectivo' else 0.85
    material.diffuse_color = lineal(COLORES[nombre])
    return material


def torso(c):
    anillos = [
        (0.86, (0, 0), (0.13, 0.09), {'cadera': 1}, 'pantalon'),
        (0.93, (0, 0), (0.175, 0.11), {'cadera': 1}, 'pantalon'),
        (1.00, (0, 0), (0.168, 0.105), {'cadera': 1}, 'pantalon'),
        (1.005, (0, 0.002), (0.178, 0.115), {'cadera': 1}, 'remera'),
        (1.10, (0, 0), (0.165, 0.105), {'cadera': 0.5, 'columna': 0.5}, 'remera'),
        (1.22, (0, 0), (0.172, 0.11), {'columna': 1}, 'remera'),
        (1.34, (0, 0), (0.19, 0.115), {'columna': 0.3, 'pecho': 0.7}, 'remera'),
        (1.42, (0, 0.005), (0.18, 0.105), {'pecho': 1}, 'remera'),
        (1.47, (0, 0.01), (0.11, 0.08), {'pecho': 1}, 'remera'),
        (1.49, (0, 0.01), (0.06, 0.055), {'pecho': 1}, 'remera'),
    ]
    c.loft(anillos, lados=10)
    c.loft([
        (1.43, (0, 0.01), (0.052, 0.05), {'pecho': 1}, 'piel'),
        (1.52, (0, 0.012), (0.05, 0.048), {'cuello': 1}, 'piel'),
        (1.58, (0, 0.012), (0.048, 0.046), {'cabeza': 1}, 'piel'),
    ])


def cabeza(c):
    p = {'cabeza': 1}
    c.elipsoide((0, 0, 1.645), (0.085, 0.098, 0.11), p, 'piel')
    c.elipsoide((0, 0.006, 1.655), (0.094, 0.108, 0.118), p, 'pelo', latitud_min=0, pisos=5, inclinar=-15)
    for s in (1, -1):
        c.caja((s * 0.032 - 0.008, -0.092, 1.641), (s * 0.032 + 0.008, -0.08, 1.663), p, 'ojos')
        c.caja((s * 0.087 - 0.008, -0.01, 1.618), (s * 0.087 + 0.008, 0.02, 1.663), p, 'piel')
    c.caja((-0.011, -0.113, 1.607), (0.011, -0.093, 1.642), p, 'piel')


def brazo(c):
    c.loft([
        (0.88, (0.252, 0), (0.026, 0.03), {'antebrazo': 1}, 'piel'),
        (1.00, (0.248, 0.003), (0.033, 0.037), {'antebrazo': 1}, 'piel'),
        (1.13, (0.244, 0.008), (0.036, 0.038), {'brazo': 0.5, 'antebrazo': 0.5}, 'piel'),
        (1.235, (0.240, 0.006), (0.04, 0.042), {'brazo': 1}, 'piel'),
        (1.24, (0.240, 0.006), (0.05, 0.052), {'brazo': 1}, 'remera'),
        (1.33, (0.235, 0.004), (0.054, 0.056), {'brazo': 1}, 'remera'),
        (1.42, (0.222, 0.002), (0.056, 0.058), {'brazo': 0.7, 'pecho': 0.3}, 'remera'),
        (1.47, (0.19, 0.0), (0.03, 0.04), {'pecho': 1}, 'remera'),
    ])
    c.caja((0.241, -0.035, 0.755), (0.269, 0.035, 0.885), {'mano': 1}, 'piel')


def pierna(c):
    c.loft([
        (0.095, (0.10, 0), (0.049, 0.052), {'pierna': 1}, 'pantalon'),
        (0.30, (0.10, 0), (0.048, 0.05), {'pierna': 1}, 'pantalon'),
        (0.49, (0.10, -0.006), (0.05, 0.053), {'pierna': 1}, 'pantalon'),
        (0.53, (0.10, -0.008), (0.054, 0.057), {'muslo': 0.5, 'pierna': 0.5}, 'pantalon'),
        (0.72, (0.10, -0.004), (0.066, 0.07), {'muslo': 1}, 'pantalon'),
        (0.90, (0.10, 0), (0.08, 0.085), {'muslo': 1}, 'pantalon'),
        (1.00, (0.095, 0), (0.07, 0.075), {'cadera': 1}, 'pantalon'),
    ])
    p = {'pie': 1}
    c.caja((0.052, -0.18, 0.0), (0.148, 0.07, 0.027), p, 'suela')
    perfil = [(0.065, 0.025), (0.065, 0.115), (-0.01, 0.115), (-0.11, 0.07), (-0.175, 0.05), (-0.175, 0.025)]
    c.prisma_x(list(reversed(perfil)), 0.056, 0.144, p, 'zapatillas')


def mochila(c):
    p = {'pecho': 1}
    c.caja((-0.16, 0.11, 1.02), (0.16, 0.33, 1.40), p, 'mochila')
    c.caja((-0.165, 0.105, 1.38), (0.165, 0.335, 1.43), p, 'mochila_detalle')
    c.caja((-0.162, 0.108, 1.15), (0.162, 0.333, 1.18), p, 'reflectivo')
    c.caja((-0.10, 0.329, 1.22), (0.10, 0.336, 1.35), p, 'logo')
    for s in (1, -1):
        x = s * 0.085
        c.caja((x - 0.02, -0.124, 1.20), (x + 0.02, -0.108, 1.47), p, 'mochila_detalle')
        c.caja((x - 0.02, -0.11, 1.465), (x + 0.02, 0.115, 1.485), p, 'mochila_detalle')


# ---------- Armado ----------

def borrar_anterior():
    for objeto in [o for o in bpy.data.objects if o.name.startswith(NOMBRE)]:
        bpy.data.objects.remove(objeto, do_unlink=True)
    for malla in [m for m in bpy.data.meshes if m.users == 0 and m.name.startswith(NOMBRE)]:
        bpy.data.meshes.remove(malla)
    for esqueleto in [a for a in bpy.data.armatures if a.users == 0 and a.name.startswith(NOMBRE)]:
        bpy.data.armatures.remove(esqueleto)
    for accion in [a for a in bpy.data.actions if a.name in ANIMACIONES]:
        bpy.data.actions.remove(accion)


def crear_esqueleto(huesos):
    datos = bpy.data.armatures.new(NOMBRE_ESQUELETO)
    objeto = bpy.data.objects.new(NOMBRE_ESQUELETO, datos)
    bpy.context.scene.collection.objects.link(objeto)
    if bpy.context.object and bpy.context.object.mode != 'OBJECT':
        bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = objeto
    objeto.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    for nombre, cabeza_, cola, padre in huesos:
        hueso = datos.edit_bones.new(nombre)
        hueso.head, hueso.tail, hueso.roll = cabeza_, cola, 0.0
        if padre:
            hueso.parent = datos.edit_bones[padre]
    bpy.ops.object.mode_set(mode='OBJECT')
    for hueso in objeto.pose.bones:
        hueso.rotation_mode = 'XYZ'
    return objeto


def crear_cuerpo(nombres_huesos):
    c = Cuerpo(nombres_huesos)
    torso(c)
    cabeza(c)
    mochila(c)
    for sufijo, signo in LADOS:
        c.lado, c.signo = sufijo, signo
        brazo(c)
        pierna(c)
    return c.a_objeto(NOMBRE, nombres_huesos)


# ---------- Animaciones ----------

def sentidos_adelante(esqueleto):
    """Para cada hueso, el signo de la rotación en X que lleva la cola hacia adelante (-Y)."""
    capa = bpy.context.view_layer
    sentidos = {}
    for hueso in esqueleto.pose.bones:
        antes = hueso.tail.y
        hueso.rotation_euler = (0.3, 0, 0)
        capa.update()
        sentidos[hueso.name] = 1 if hueso.tail.y < antes else -1
        hueso.rotation_euler = (0, 0, 0)
        capa.update()
    return sentidos


def pose_caminar(f):
    s, c = math.sin(f), math.cos(f)
    return {
        'muslo.L': (0.42 * s, 0), 'muslo.R': (-0.42 * s, 0),
        'pierna.L': (-(0.08 + 0.75 * max(0.0, c) ** 1.5), 0), 'pierna.R': (-(0.08 + 0.75 * max(0.0, -c) ** 1.5), 0),
        'pie.L': (0.15 * max(0.0, c), 0), 'pie.R': (0.15 * max(0.0, -c), 0),
        'brazo.L': (-0.32 * s, 0), 'brazo.R': (0.32 * s, 0),
        'antebrazo.L': (0.25 + 0.2 * max(0.0, -s), 0), 'antebrazo.R': (0.25 + 0.2 * max(0.0, s), 0),
        'cadera': (0, 0.07 * s), 'columna': (0.04, 0), 'pecho': (0, -0.10 * s), 'cabeza': (-0.03, 0.03 * s),
    }, 0.012 * math.cos(2 * f) - 0.012


def pose_correr(f):
    s, c = math.sin(f), math.cos(f)
    return {
        'muslo.L': (0.2 + 0.65 * s, 0), 'muslo.R': (0.2 - 0.65 * s, 0),
        'pierna.L': (-(0.3 + 1.3 * max(0.0, c)), 0), 'pierna.R': (-(0.3 + 1.3 * max(0.0, -c)), 0),
        'pie.L': (0.3 * max(0.0, c), 0), 'pie.R': (0.3 * max(0.0, -c), 0),
        'brazo.L': (-0.6 * s, 0), 'brazo.R': (0.6 * s, 0),
        'antebrazo.L': (1.25, 0), 'antebrazo.R': (1.25, 0),
        'cadera': (0, 0.12 * s), 'columna': (0.18, 0), 'pecho': (0, -0.18 * s), 'cuello': (-0.06, 0),
        'cabeza': (-0.08, 0.05 * s),
    }, 0.03 * math.cos(2 * f) - 0.04


def pose_quieto(f):
    s = math.sin(f)
    return {
        'brazo.L': (0.03 * s, 0), 'brazo.R': (0.03 * s, 0),
        'antebrazo.L': (0.12, 0), 'antebrazo.R': (0.12, 0),
        'pecho': (0.015 * s, 0), 'cabeza': (0.02 * math.sin(f + 1), 0),
    }, 0.004 * s


# nombre: (segundos por ciclo, pose(fase) -> ({hueso: (adelante, giro)}, subida de la cadera))
ANIMACIONES = {
    'quieto': (2.0, pose_quieto),
    'caminar': (1.0, pose_caminar),
    'correr': (0.66, pose_correr),
}


def animar(esqueleto, sentidos):
    fps = bpy.context.scene.render.fps / bpy.context.scene.render.fps_base
    datos_anim = esqueleto.animation_data_create()
    for nombre, (segundos, pose) in ANIMACIONES.items():
        accion = bpy.data.actions.new(nombre)
        accion.use_fake_user = True
        datos_anim.action = accion
        cuadros = max(2, round(segundos * fps))
        for cuadro in range(cuadros + 1):
            rotaciones, subida = pose(2 * math.pi * cuadro / cuadros)
            for hueso in esqueleto.pose.bones:
                if hueso.name == 'raiz':
                    continue
                adelante, giro = rotaciones.get(hueso.name, (0, 0))
                hueso.rotation_euler = (adelante * sentidos[hueso.name], giro, 0)
                hueso.keyframe_insert('rotation_euler', frame=cuadro, group=hueso.name)
            cadera = esqueleto.pose.bones['cadera']
            cadera.location = (0, subida, 0)  # Y local de la cadera apunta hacia arriba.
            cadera.keyframe_insert('location', frame=cuadro, group='cadera')
        accion.use_frame_range = True
        accion.frame_start, accion.frame_end = 0, cuadros
    datos_anim.action = None
    for hueso in esqueleto.pose.bones:
        hueso.rotation_euler = (0, 0, 0)
        hueso.location = (0, 0, 0)


def exportar(esqueleto, cuerpo):
    bpy.ops.object.select_all(action='DESELECT')
    esqueleto.select_set(True)
    cuerpo.select_set(True)
    bpy.context.view_layer.objects.active = esqueleto
    os.makedirs(os.path.dirname(SALIDA), exist_ok=True)
    opciones = dict(filepath=SALIDA, export_format='GLB', use_selection=True, export_apply=True, export_yup=True,
                    export_animations=True, export_skins=True)
    try:
        bpy.ops.export_scene.gltf(export_animation_mode='ACTIONS', **opciones)
    except TypeError:
        bpy.ops.export_scene.gltf(**opciones)
    print('exportado a', SALIDA, os.path.getsize(SALIDA), 'bytes')


def main(exportar_glb=True):
    borrar_anterior()
    huesos = lista_huesos()
    esqueleto = crear_esqueleto(huesos)
    cuerpo = crear_cuerpo([h[0] for h in huesos])
    cuerpo.parent = esqueleto
    modificador = cuerpo.modifiers.new('esqueleto', 'ARMATURE')
    modificador.object = esqueleto
    print('caras:', len(cuerpo.data.polygons), 'triángulos:', sum(len(p.vertices) - 2 for p in cuerpo.data.polygons))
    animar(esqueleto, sentidos_adelante(esqueleto))
    if exportar_glb:
        exportar(esqueleto, cuerpo)
    return esqueleto, cuerpo


# Para armarlo sin exportar: g = {'SOLO_DEFINIR': True}; exec(texto, g); g['main'](exportar_glb=False)
if 'SOLO_DEFINIR' not in globals():
    main()
