"""
Genera las piezas del entorno HD en Blender y las exporta a public/models/entorno-hd.glb.

Se corre desde Blender (Scripting > Run Script) o con el MCP de Blender:
    exec(open(r'<ruta>/tools/blender/crear_entorno.py', encoding='utf-8').read())

Cada pieza es una malla `entorno_<pieza>` de tamaño unitario y centrada en el origen, igual que
la forma simple que reemplaza en `src/app/drive-3d/corridor-scene.ts` (caja 1x1x1, cilindro de radio
0.5 y alto 1, o esfera de radio 0.5). La escena la escala por instancia, así que los detalles tienen
que aguantar el estiramiento: franjas, marcos y bordes.

Ejes de Blender: X a lo largo del corredor, Y a los costados (el exportador lo pasa a -Z de three.js),
Z arriba (pasa a Y). Una pieza escalada en la escena a (sx, sy, sz) se escala aquí a (sx, sz, sy).
Las piezas con color de vértice (edificio, marquesina, tablero) llevan las paredes en blanco para que
la instancia las tiña; las demás son de un solo color y la escena les pone su material.
"""
import os
import math
import random

import bmesh
import bpy
from mathutils import Matrix, Vector

# Raíz de este repo: sale de la ubicación del script; al correrlo con exec() (MCP de Blender)
# `__file__` no existe y se usa la variable de entorno VENADO_ABIERTO_RAIZ o la carpeta actual.
RAIZ_REPO = os.environ.get('VENADO_ABIERTO_RAIZ', os.getcwd())
if '__file__' in globals():
    RAIZ_REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SALIDA = os.path.join(RAIZ_REPO, 'public', 'models', 'entorno-hd.glb')


def lineal(hex_srgb):
    """Color sRGB (0xRRGGBB) a lineal, que es lo que espera glTF en COLOR_0."""
    canales = [((hex_srgb >> s) & 255) / 255 for s in (16, 8, 0)]
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in canales) + (1.0,)


BLANCO = lineal(0xFFFFFF)
CORONACION = lineal(0xD6D6D6)
ZOCALO = lineal(0x6B6F73)
VIDRIO = lineal(0x25323F)
PUERTA = lineal(0x3A3F45)
MARRON = lineal(0x5A4632)
GRIS = lineal(0x9AA0A6)
HORMIGON = lineal(0x8D8A82)


# ---------- Geometría ----------

class Parte:
    """Malla de caras con color de vértice, armada de a polígonos."""

    def __init__(self):
        self.bm = bmesh.new()
        self.capa = self.bm.loops.layers.color.new('Col')

    def cara(self, puntos, color):
        vertices = [self.bm.verts.new(p) for p in puntos]
        cara = self.bm.faces.new(vertices)
        for loop in cara.loops:
            loop[self.capa] = color

    def rectangulo(self, puntos, color, hacia):
        """Cara de 4 puntos con la normal hacia `hacia` (un vector), sin importar el orden dado."""
        p = [Vector(v) for v in puntos]
        if (p[1] - p[0]).cross(p[2] - p[0]).dot(Vector(hacia)) < 0:
            p.reverse()
        self.cara(p, color)

    def a_objeto(self, nombre):
        bmesh.ops.remove_doubles(self.bm, verts=self.bm.verts, dist=1e-5)
        malla = bpy.data.meshes.new(nombre)
        self.bm.to_mesh(malla)
        self.bm.free()
        objeto = bpy.data.objects.new(nombre, malla)
        bpy.context.scene.collection.objects.link(objeto)
        return objeto

    def solido(self, bm, color):
        """Copia las caras de un sólido de bmesh a esta parte con un solo color."""
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        for cara in bm.faces:
            self.cara([v.co.copy() for v in cara.verts], color)
        bm.free()


def caja(centro, tam):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(tam), verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector(centro), verts=bm.verts)
    return bm


def cilindro(centro, radio, alto, lados, radio_arriba=None):
    """Cilindro (o tronco de cono) con el eje en Z, centrado en `centro`."""
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=lados, radius1=radio,
                          radius2=radio if radio_arriba is None else radio_arriba, depth=alto)
    bmesh.ops.translate(bm, vec=Vector(centro), verts=bm.verts)
    return bm


def esfera(centro, radio, subdivisiones=2):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdivisiones, radius=radio)
    bmesh.ops.translate(bm, vec=Vector(centro), verts=bm.verts)
    return bm


# ---------- Piezas ----------

# Edificio: las aberturas se hunden en la fachada. La pieza es una caja unitaria que la escena estira al ancho, alto y
# fondo de cada local (de 8 a 34 m, de 3 a 12 m y de 12 a 37 m), así que las profundidades se dan en unidades de ese
# cubo: 0.004 de fondo son de 5 a 15 cm en las caras largas y 0.005 de ancho, de 4 a 17 cm en las cortas.
HUNDIDO_LARGA = 0.004
HUNDIDO_CORTA = 0.005
SEPARACION_VIDRIO = 0.001


def abertura(parte, eje, lado, a0, a1, z0, z1, hundido, color_vidrio, color_jamba, divisor=False):
    """Abertura en una cara: cuatro jambas que bajan `hundido` desde el plano de la fachada (c = ±0.5) y un vidrio al
    fondo. eje 'y': cara ±Y con (x, z); eje 'x': cara ±X con (y, z). Con `divisor`, un parante vertical al medio."""
    c = lado * 0.5
    fondo = c - lado * hundido

    def punto(a, z, plano):
        return (a, plano, z) if eje == 'y' else (plano, a, z)

    hacia = (0, lado, 0) if eje == 'y' else (lado, 0, 0)
    am, zm = (a0 + a1) / 2, (z0 + z1) / 2
    parte.rectangulo([punto(a0, z0, fondo), punto(a1, z0, fondo), punto(a1, z1, fondo), punto(a0, z1, fondo)], color_vidrio, hacia)
    jambas = [(a0, z0, a1, z0), (a0, z1, a1, z1), (a0, z0, a0, z1), (a1, z0, a1, z1)]
    for ja0, jz0, ja1, jz1 in jambas:
        parte.rectangulo([punto(ja0, jz0, c), punto(ja1, jz1, c), punto(ja1, jz1, fondo), punto(ja0, jz0, fondo)], color_jamba,
                         tuple(Vector(punto(am, zm, 0)) - Vector(punto((ja0 + ja1) / 2, (jz0 + jz1) / 2, 0))))
    if divisor:
        plano = fondo + lado * SEPARACION_VIDRIO
        ancho = (a1 - a0) * 0.04
        parte.rectangulo([punto(am - ancho, z0, plano), punto(am + ancho, z0, plano), punto(am + ancho, z1, plano), punto(am - ancho, z1, plano)],
                         color_jamba, hacia)


def tramo_fachada(parte, eje, lado, a0, a1, z0, z1):
    """Pedazo liso de pared sobre el plano de la fachada (c = ±0.5)."""
    c = lado * 0.5
    puntos = [(a0, z0), (a1, z0), (a1, z1), (a0, z1)]
    if eje == 'y':
        parte.rectangulo([(a, c, z) for a, z in puntos], BLANCO, (0, lado, 0))
    else:
        parte.rectangulo([(c, a, z) for a, z in puntos], BLANCO, (lado, 0, 0))


def edificio():
    """Local de una o dos plantas: paredes blancas (se tiñen por instancia) con las ventanas hundidas y su marco
    oscuro; en las dos caras largas (±Y), vidriera y puerta. Zócalo, cornisa y parapeto arriba. Caja de 1 x 1 x 1
    centrada (hasta 1.02 por el zócalo y el parapeto)."""
    parte = Parte()
    # El cuerpo queda un poco por detrás del fondo de las aberturas: el vidrio no pelea con la pared.
    parte.solido(caja((0, 0, -0.02), (1.0 - 2 * (HUNDIDO_CORTA + SEPARACION_VIDRIO), 1.0 - 2 * (HUNDIDO_LARGA + SEPARACION_VIDRIO), 0.96)), BLANCO)
    for lado in (-1, 1):
        parte.solido(caja((0, lado * 0.485, 0.49), (1.0, 0.03, 0.06)), CORONACION)
        parte.solido(caja((lado * 0.485, 0, 0.49), (0.03, 0.94, 0.06)), CORONACION)
        parte.solido(caja((0, lado * 0.51, 0.445), (1.04, 0.02, 0.03)), CORONACION)
        parte.solido(caja((lado * 0.51, 0, 0.445), (0.02, 1.0, 0.03)), CORONACION)
    parte.solido(caja((0, 0, -0.47), (1.02, 1.02, 0.06)), ZOCALO)

    base, tope = -0.44, 0.44
    z_abajo, z_arriba = 0.10, 0.34
    ancho_ventana = (0.88 - 5 * 0.03) / 6
    ventanas_x = [(-0.44 + i * (ancho_ventana + 0.03), -0.44 + i * (ancho_ventana + 0.03) + ancho_ventana) for i in range(6)]
    for lado in (-1, 1):
        # Caras largas: planta baja con vidriera y puerta, y seis ventanas arriba.
        for a0, a1, z0, z1 in ((-0.5, -0.42, base, -0.04), (-0.42, 0.08, base, -0.40), (-0.42, 0.08, -0.10, -0.04),
                               (0.08, 0.18, base, -0.04), (0.18, 0.36, base, -0.42), (0.36, 0.5, base, -0.04),
                               (-0.5, 0.5, -0.04, z_abajo), (-0.5, 0.5, z_arriba, tope)):
            tramo_fachada(parte, 'y', lado, a0, a1, z0, z1)
        bordes = [-0.5] + [x for ventana in ventanas_x for x in ventana] + [0.5]
        for k in range(0, len(bordes), 2):
            tramo_fachada(parte, 'y', lado, bordes[k], bordes[k + 1], z_abajo, z_arriba)
        abertura(parte, 'y', lado, -0.42, 0.08, -0.40, -0.10, HUNDIDO_LARGA, VIDRIO, ZOCALO, divisor=True)
        abertura(parte, 'y', lado, 0.18, 0.36, -0.42, -0.04, HUNDIDO_LARGA, PUERTA, ZOCALO)
        for a0, a1 in ventanas_x:
            abertura(parte, 'y', lado, a0, a1, z_abajo, z_arriba, HUNDIDO_LARGA, VIDRIO, ZOCALO, divisor=True)
        # Caras cortas: tres ventanas.
        ancho_lateral = (0.76 - 2 * 0.04) / 3
        laterales = [(-0.38 + i * (ancho_lateral + 0.04), -0.38 + i * (ancho_lateral + 0.04) + ancho_lateral) for i in range(3)]
        tramo_fachada(parte, 'x', lado, -0.5, 0.5, base, z_abajo)
        tramo_fachada(parte, 'x', lado, -0.5, 0.5, z_arriba, tope)
        bordes = [-0.5] + [y for ventana in laterales for y in ventana] + [0.5]
        for k in range(0, len(bordes), 2):
            tramo_fachada(parte, 'x', lado, bordes[k], bordes[k + 1], z_abajo, z_arriba)
        for a0, a1 in laterales:
            abertura(parte, 'x', lado, a0, a1, z_abajo, z_arriba, HUNDIDO_CORTA, VIDRIO, ZOCALO)
    return (parte.a_objeto('entorno_edificio'),)


def marco_cara(parte, eje, lado, a0, a1, z0, z1, grosor_a, grosor_z, color):
    """Marco de cuatro tiras pegado a una cara. eje 'y': cara ±Y con (x, z); eje 'x': cara ±X con (y, z)."""
    c = lado * 0.505

    def punto(a, z):
        return (a, c, z) if eje == 'y' else (c, a, z)

    hacia = (0, lado, 0) if eje == 'y' else (lado, 0, 0)
    tiras = [
        (a0, a1, z1 - grosor_z, z1), (a0, a1, z0, z0 + grosor_z),
        (a0, a0 + grosor_a, z0 + grosor_z, z1 - grosor_z), (a1 - grosor_a, a1, z0 + grosor_z, z1 - grosor_z),
    ]
    for ta0, ta1, tz0, tz1 in tiras:
        parte.rectangulo([punto(ta0, tz0), punto(ta1, tz0), punto(ta1, tz1), punto(ta0, tz1)], color, hacia)


def marquesina():
    """Cartel de fachada: cuerpo blanco (se tiñe por instancia) con un marco oscuro que sobresale de la cara, pilastras
    en los extremos, una franja de marca abajo y tres barras en relieve que sugieren letras, en las dos caras largas
    (±Y). Caja de 1 x 1 x 1 centrada; en la escena va a (ancho, 0.25, 1.1): el espesor de las piezas finas en Y se da
    en unidades de ese cubo (0.1 son 2.5 cm)."""
    parte = Parte()
    parte.solido(caja((0, 0, 0), (1.0, 1.0, 1.0)), BLANCO)
    saliente = 0.16
    for lado in (-1, 1):
        y_marco = lado * (0.5 + saliente / 2)
        parte.solido(caja((0, y_marco, 0.455), (1.0, saliente, 0.09)), ZOCALO)
        parte.solido(caja((0, y_marco, -0.455), (1.0, saliente, 0.09)), ZOCALO)
        for x in (-0.494, 0.494):
            parte.solido(caja((x, y_marco, 0), (0.012, saliente, 0.82)), ZOCALO)
        for x in (-0.47, 0.47):
            parte.solido(caja((x, lado * (0.5 + saliente * 0.75), 0), (0.03, saliente * 1.5, 1.0)), ZOCALO)
        parte.solido(caja((0, lado * 0.515, -0.30), (0.90, 0.03, 0.08)), PUERTA)
        for x0, x1 in ((-0.34, -0.14), (-0.06, 0.12), (0.22, 0.34)):
            parte.solido(caja(((x0 + x1) / 2, lado * 0.515, 0.08), (x1 - x0, 0.03, 0.36)), PUERTA)
    return (parte.a_objeto('entorno_marquesina'),)


def cartel_tablero():
    """Tablero de cartel publicitario: cuerpo blanco (se tiñe por instancia) con marco oscuro que sobresale en las dos
    caras grandes (±X), remate y tres luminarias arriba, y abajo una viga con dos tornapuntas hacia el poste. Caja de
    1 x 1 x 1 centrada (hasta 1.04); en la escena va a (0.3, largo, 2.4), con el largo en Y de Blender. Los espesores
    en X se dan en unidades de ese cubo (0.1 son 3 cm)."""
    parte = Parte()
    parte.solido(caja((0, 0, 0), (1.0, 1.0, 1.0)), BLANCO)
    saliente = 0.18
    for lado in (-1, 1):
        x_marco = lado * (0.5 + saliente / 2)
        parte.solido(caja((x_marco, 0, 0.475), (saliente, 1.0, 0.05)), ZOCALO)
        parte.solido(caja((x_marco, 0, -0.475), (saliente, 1.0, 0.05)), ZOCALO)
        for y in (-0.488, 0.488):
            parte.solido(caja((x_marco, y, 0), (saliente, 0.024, 0.90)), ZOCALO)
        for y in (-0.3, 0.0, 0.3):
            parte.solido(caja((lado * 0.78, y, 0.55), (0.55, 0.04, 0.04)), PUERTA)
    parte.solido(caja((0, 0, 0.51), (1.02, 1.02, 0.02)), ZOCALO)
    parte.solido(caja((0, 0, -0.52), (1.2, 0.9, 0.04)), PUERTA)
    for lado in (-1, 1):
        puntos = [(lado * 0.42, -0.50), (lado * 0.30, -0.50), (lado * 0.02, -0.95), (lado * 0.0, -0.95)]
        parte.solido(prisma_x(puntos if lado > 0 else list(reversed(puntos)), 0, 0.5), PUERTA)
    return (parte.a_objeto('entorno_cartel_tablero'),)


# Árbol: el tronco se modela en metros para un árbol de 6 m (la escena los hace de 4 a 8 m de alto y 0.35 m de ancho).
MEDIDA_TRONCO = (0.35, 0.35, 6.0)


def rama(desde, hasta, radio_desde, radio_hasta, lados=6):
    """Tronco de cono de `desde` a `hasta` (puntos en metros, en cualquier dirección), con tapas."""
    eje = Vector(hasta) - Vector(desde)
    largo = eje.length
    z_local = eje.normalized()
    ayuda = Vector((1.0, 0.0, 0.0)) if abs(z_local.x) < 0.9 else Vector((0.0, 1.0, 0.0))
    x_local = z_local.cross(ayuda).normalized()
    y_local = z_local.cross(x_local)
    bm = bmesh.new()
    anillos = []
    for punto, radio in ((Vector(desde), radio_desde), (Vector(hasta), radio_hasta)):
        anillo = []
        for k in range(lados):
            a = 2 * math.pi * k / lados
            anillo.append(bm.verts.new(punto + radio * (math.cos(a) * x_local + math.sin(a) * y_local)))
        anillos.append(anillo)
    for k in range(lados):
        n = (k + 1) % lados
        bm.faces.new([anillos[0][k], anillos[0][n], anillos[1][n], anillos[1][k]])
    bm.faces.new(anillos[0])
    bm.faces.new(list(reversed(anillos[1])))
    return bm


def arbol_tronco():
    """Tronco: base ensanchada que se afina, y tres ramas principales que salen de arriba hacia afuera y entran en la
    copa (la copa de la escena está 0.25 de su tamaño por encima de la punta del tronco). Radio 0.5 abajo y alto 1,
    centrado; en la escena va a (0.35, alto, 0.35): se modela en metros (z de -3 a 3)."""
    parte = Parte()
    base, tope = -3.0, 3.0
    parte.solido(en_unidades(cilindro((0, 0, base + 0.25), 0.30, 0.5, 8, 0.19), MEDIDA_TRONCO), MARRON)
    parte.solido(en_unidades(cilindro((0, 0, (base + 0.5 + tope) / 2), 0.19, tope - base - 0.5, 8, 0.12), MEDIDA_TRONCO), MARRON)
    for angulo, largo_horizontal, subida in ((15, 0.95, 1.25), (135, 0.80, 1.05), (255, 0.90, 1.15)):
        a = math.radians(angulo)
        desde = (0.0, 0.0, tope - 0.35)
        hasta = (largo_horizontal * math.cos(a), largo_horizontal * math.sin(a), tope + subida)
        parte.solido(en_unidades(rama(desde, hasta, 0.075, 0.03), MEDIDA_TRONCO), MARRON)
    return (parte.a_objeto('entorno_arbol_tronco'),)


def arbol_copa():
    """Copa: seis lóbulos de esfera de distinto tamaño, desparejos y algo irregulares, en blanco (se tiñe por
    instancia). Cabe en una esfera de radio 0.5; en la escena va escalada a (c, 0.85 c, c)."""
    parte = Parte()
    azar = random.Random(21)
    lobulos = (((0.0, 0.0, 0.0), 0.30), ((0.20, 0.06, 0.10), 0.27), ((-0.19, -0.09, 0.06), 0.27),
               ((0.05, -0.20, -0.12), 0.25), ((-0.04, 0.19, -0.08), 0.24), ((0.02, 0.0, 0.24), 0.22))
    for centro, radio in lobulos:
        bm = esfera(centro, radio, 2)
        for v in bm.verts:
            v.co += Vector((azar.uniform(-0.03, 0.03), azar.uniform(-0.03, 0.03), azar.uniform(-0.03, 0.03)))
        parte.solido(bm, BLANCO)
    return (parte.a_objeto('entorno_arbol_copa'),)


# Columnas de alumbrado: el poste y el brazo se modelan en metros con la medida de la forma estándar (`en_unidades`).
MEDIDA_COLUMNA_POSTE = (0.22, 0.22, 10.0)
MEDIDA_COLUMNA_BRAZO = (0.12, 3.0, 0.12)


def tubo_por_curva(puntos_yz, radios, lados=8):
    """Tubo que sigue una poligonal en el plano y-z (x = 0); `radios` da el radio en cada punto. Con tapas."""
    bm = bmesh.new()
    anillos = []
    for k, (y, z) in enumerate(puntos_yz):
        anterior = puntos_yz[max(k - 1, 0)]
        siguiente = puntos_yz[min(k + 1, len(puntos_yz) - 1)]
        tangente = Vector((0.0, siguiente[0] - anterior[0], siguiente[1] - anterior[1])).normalized()
        lado_x = Vector((1.0, 0.0, 0.0))
        lado_n = tangente.cross(lado_x)
        anillo = []
        for i in range(lados):
            a = 2 * math.pi * i / lados
            punto = Vector((0.0, y, z)) + radios[k] * (math.cos(a) * lado_x + math.sin(a) * lado_n)
            anillo.append(bm.verts.new(punto))
        anillos.append(anillo)
    for k in range(len(anillos) - 1):
        for i in range(lados):
            j = (i + 1) % lados
            bm.faces.new([anillos[k][i], anillos[k][j], anillos[k + 1][j], anillos[k + 1][i]])
    bm.faces.new(anillos[0])
    bm.faces.new(list(reversed(anillos[-1])))
    return bm


def columna_poste():
    """Poste de columna de alumbrado: tubo cónico de 12 lados sobre una placa cuadrada con cuatro bulones y un
    faldón que ensancha la base, con tapa arriba, collar donde llega el brazo y una tapa de inspección. Radio 0.5 y
    alto 1, centrado; en la escena va a (0.22, alto, 0.22) con alto de 10 m: se modela en metros (z de -5 a 5)."""
    parte = Parte()
    base, tope = -5.0, 5.0
    parte.solido(en_unidades(caja((0, 0, base + 0.015), (0.40, 0.40, 0.03)), MEDIDA_COLUMNA_POSTE), GRIS)
    for sx in (-1, 1):
        for sy in (-1, 1):
            parte.solido(en_unidades(caja((sx * 0.15, sy * 0.15, base + 0.05), (0.035, 0.035, 0.04)), MEDIDA_COLUMNA_POSTE), GRIS)
    parte.solido(en_unidades(cilindro((0, 0, base + 0.28), 0.17, 0.5, 12, 0.115), MEDIDA_COLUMNA_POSTE), GRIS)
    parte.solido(en_unidades(cilindro((0, 0, 0.14), 0.113, 9.72, 12, 0.062), MEDIDA_COLUMNA_POSTE), GRIS)
    parte.solido(en_unidades(cilindro((0, 0, tope - 0.03), 0.075, 0.06, 12, 0.05), MEDIDA_COLUMNA_POSTE), GRIS)
    parte.solido(en_unidades(cilindro((0, 0, tope - 0.10), 0.085, 0.14, 12), MEDIDA_COLUMNA_POSTE), GRIS)
    parte.solido(en_unidades(caja((0.105, 0, base + 1.0), (0.025, 0.12, 0.45)), MEDIDA_COLUMNA_POSTE), PUERTA)
    return (parte.a_objeto('entorno_columna_poste'),)


def columna_brazo():
    """Brazo de la columna: tubo curvo que sube en arco desde el poste y baja hacia la calle, con la carcasa de la
    luminaria en la punta. El extremo del poste es el de -Y de Blender (+Z de three.js, lado norte); en el lado sur
    la escena lo gira 180 grados. La carcasa (0.4 x 0.9 m) apoya sobre el difusor de `columna_luminaria`, que en la
    escena va a 0.15 m por debajo del centro del brazo y a 1.4 m de este hacia la punta. Se modela en metros."""
    parte = Parte()
    p0, p1, p2 = (-1.5, 0.10), (0.0, 1.0), (1.3, -0.10)
    puntos, radios = [], []
    pasos = 10
    for k in range(pasos + 1):
        s = k / pasos
        y = (1 - s) ** 2 * p0[0] + 2 * (1 - s) * s * p1[0] + s ** 2 * p2[0]
        z = (1 - s) ** 2 * p0[1] + 2 * (1 - s) * s * p1[1] + s ** 2 * p2[1]
        puntos.append((y, z))
        radios.append(0.060 - 0.028 * s)
    parte.solido(en_unidades(tubo_por_curva(puntos, radios, 8), MEDIDA_COLUMNA_BRAZO), GRIS)
    parte.solido(en_unidades(caja((0, 1.4, -0.136), (0.40, 0.90, 0.10)), MEDIDA_COLUMNA_BRAZO), GRIS)
    parte.solido(en_unidades(caja((0, 1.4, -0.051), (0.30, 0.70, 0.07)), MEDIDA_COLUMNA_BRAZO), GRIS)
    return (parte.a_objeto('entorno_columna_brazo'),)


def columna_luminaria():
    """Difusor de la luminaria: una placa plana por debajo, que es lo que se enciende de noche (la carcasa gris va en
    `columna_brazo`). Caja de 1 x 1 x 1 centrada; en la escena va a (0.4, 0.18, 0.9) con el largo en Y de Blender."""
    parte = Parte()
    parte.solido(caja((0, 0, -0.35), (0.86, 0.9, 0.30)), GRIS)
    return (parte.a_objeto('entorno_columna_luminaria'),)


# Postes de hormigón: se modelan en metros con la medida de la forma estándar (`en_unidades`).
MEDIDA_POSTE_HORMIGON = (0.3, 0.3, 9.0)
MEDIDA_CRUCETA = (0.15, 2.0, 0.15)


def prisma_x(puntos_yz, x_centro, grosor):
    """Polígono en el plano y-z extruido `grosor` a lo largo de X, centrado en `x_centro`."""
    bm = bmesh.new()
    atras = [bm.verts.new((x_centro - grosor / 2, y, z)) for y, z in puntos_yz]
    adelante = [bm.verts.new((x_centro + grosor / 2, y, z)) for y, z in puntos_yz]
    n = len(puntos_yz)
    bm.faces.new(atras)
    bm.faces.new(list(reversed(adelante)))
    for k in range(n):
        j = (k + 1) % n
        bm.faces.new([atras[k], atras[j], adelante[j], adelante[k]])
    return bm


def poste_hormigon():
    """Poste de hormigón de 10 lados, troncocónico (0.19 m de radio abajo, 0.11 arriba), con un zócalo ancho al pie,
    un anillo que marca el empotramiento a 1.5 m del suelo y una tapa. Radio 0.5 y alto 1, centrado; en la escena va a
    (0.3, 9, 0.3): se modela en metros (z de -4.5 a 4.5)."""
    parte = Parte()
    base, tope = -4.5, 4.5
    parte.solido(en_unidades(cilindro((0, 0, base + 0.15), 0.22, 0.30, 10), MEDIDA_POSTE_HORMIGON), HORMIGON)
    parte.solido(en_unidades(cilindro((0, 0, 0.0), 0.19, 9.0, 10, 0.11), MEDIDA_POSTE_HORMIGON), HORMIGON)
    parte.solido(en_unidades(cilindro((0, 0, base + 1.5), 0.197, 0.12, 10), MEDIDA_POSTE_HORMIGON), HORMIGON)
    parte.solido(en_unidades(cilindro((0, 0, tope - 0.02), 0.12, 0.04, 10, 0.09), MEDIDA_POSTE_HORMIGON), HORMIGON)
    return (parte.a_objeto('entorno_poste_hormigon'),)


def poste_cruceta():
    """Cruceta: viga de 2 m a lo largo de Y de Blender con dos tornapuntas hacia el poste y tres aisladores arriba, a
    -0.8, 0 y 0.8 m (donde van los tres cables, que salen a 0.1 m sobre el centro de la viga). Cada aislador es un
    perno con tres platos y una tapa. Se modela en metros."""
    parte = Parte()
    parte.solido(en_unidades(caja((0, 0, 0), (0.15, 2.0, 0.15)), MEDIDA_CRUCETA), HORMIGON)
    for lado in (-1, 1):
        puntos = [(lado * 0.95, -0.075), (lado * 0.80, -0.075), (lado * 0.06, -0.62), (lado * 0.0, -0.62)]
        parte.solido(en_unidades(prisma_x(puntos if lado > 0 else list(reversed(puntos)), 0, 0.03), MEDIDA_CRUCETA), HORMIGON)
    for y in (-0.8, 0.0, 0.8):
        parte.solido(en_unidades(cilindro((0, y, 0.0875), 0.012, 0.025, 6), MEDIDA_CRUCETA), PUERTA)
        for dz, radio in ((0.10, 0.050), (0.118, 0.042), (0.136, 0.034)):
            parte.solido(en_unidades(cilindro((0, y, dz), radio, 0.012, 8), MEDIDA_CRUCETA), PUERTA)
        parte.solido(en_unidades(cilindro((0, y, 0.152), 0.018, 0.024, 8, 0.01), MEDIDA_CRUCETA), PUERTA)
    return (parte.a_objeto('entorno_poste_cruceta'),)


def cartel_poste():
    """Poste del cartel publicitario: cilindro de 8 lados que se afina, sobre una placa cuadrada con cuatro bulones y
    un faldón, con dos abrazaderas y una brida arriba. Radio 0.5 y alto 1, centrado; en la escena va a (0.35, alto,
    0.35) con el alto de 6 a 9 m: los espesores en Z se dan en unidades de ese alto (0.01 son de 6 a 9 cm)."""
    parte = Parte()
    parte.solido(cilindro((0, 0, 0.02), 0.46, 0.96, 8, 0.40), HORMIGON)
    parte.solido(caja((0, 0, -0.494), (1.5, 1.5, 0.012)), HORMIGON)
    parte.solido(cilindro((0, 0, -0.45), 0.60, 0.08, 8, 0.47), HORMIGON)
    for sx in (-1, 1):
        for sy in (-1, 1):
            parte.solido(caja((sx * 0.55, sy * 0.55, -0.482), (0.1, 0.1, 0.016)), HORMIGON)
    for z in (-0.10, 0.25):
        parte.solido(cilindro((0, 0, z), 0.56, 0.014, 8), HORMIGON)
    parte.solido(cilindro((0, 0, 0.49), 0.64, 0.02, 8), HORMIGON)
    return (parte.a_objeto('entorno_cartel_poste'),)


# ---------- Semáforos ----------
# Estas piezas se modelan en metros, con la medida de la forma estándar que reemplazan, y se pasan a unidades con
# `en_unidades`: en la escena van escaladas a la caja (bounding box) de esa forma. Ejes de Blender: X hacia donde mira
# el cabezal, Y a lo ancho (a lo largo en el brazo), Z arriba.

MEDIDA_GABINETE = (0.4, 0.48, 1.3)
MEDIDA_FONDO = (0.04, 0.82, 1.7)
MEDIDA_POSTE = (0.4, 0.4, 7.1)
LARGO_BRAZO = 7.0
MEDIDA_BRAZO = (0.14, LARGO_BRAZO, 0.14)


def en_unidades(bm, medida):
    """Divide las coordenadas por la medida (x, y, z) de la forma estándar: deja la pieza en unidades de esa caja."""
    for v in bm.verts:
        v.co.x /= medida[0]
        v.co.y /= medida[1]
        v.co.z /= medida[2]
    return bm


def caja_biselada(centro, tam, bisel):
    bm = caja(centro, tam)
    bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bisel, segments=1, affect='EDGES')
    return bm


def visera_arco(y, z, radio_interno, pared, x_base, profundidad, segmentos=10):
    """Visera sobre una luz: arco de 10 a 190 grados en el plano y-z, de pared fina, que sale hacia +X desde `x_base`."""
    bm = bmesh.new()
    secciones = []
    for i in range(segmentos + 1):
        a = math.radians(-10 + 200 * i / segmentos)
        c, s = math.cos(a), math.sin(a)
        seccion = []
        for radio, x in ((radio_interno, x_base), (radio_interno + pared, x_base), (radio_interno + pared, x_base + profundidad), (radio_interno, x_base + profundidad)):
            seccion.append(bm.verts.new((x, y + radio * c, z + radio * s)))
        secciones.append(seccion)
    for i in range(segmentos):
        for k in range(4):
            bm.faces.new([secciones[i][k], secciones[i][(k + 1) % 4], secciones[i + 1][(k + 1) % 4], secciones[i + 1][k]])
    bm.faces.new(secciones[0])
    bm.faces.new(list(reversed(secciones[-1])))
    return bm


def semaforo_caja():
    """Gabinete del cabezal: caja de 0.4 x 0.48 x 1.3 m con las aristas biseladas y una visera sobre cada una de las
    tres luces (a 0.42, 0 y -0.42 m del centro). La cara del frente queda en +X, donde las lámparas; las viseras salen
    de la caja hacia +X."""
    parte = Parte()
    parte.solido(en_unidades(caja_biselada((0, 0, 0), MEDIDA_GABINETE, 0.05), MEDIDA_GABINETE), GRIS)
    for z in (0.42, 0.0, -0.42):
        parte.solido(en_unidades(visera_arco(0.0, z, 0.19, 0.025, 0.2, 0.17), MEDIDA_GABINETE), GRIS)
    return (parte.a_objeto('entorno_semaforo_caja'),)


def semaforo_fondo():
    """Placa de contraste de 0.04 x 0.82 x 1.7 m con las esquinas biseladas y un reborde en la cara que mira al
    conductor (+X)."""
    parte = Parte()
    ancho, alto = MEDIDA_FONDO[1], MEDIDA_FONDO[2]
    parte.solido(en_unidades(caja_biselada((0, 0, 0), MEDIDA_FONDO, 0.012), MEDIDA_FONDO), GRIS)
    saliente, banda = 0.016, 0.035
    x = MEDIDA_FONDO[0] / 2 + saliente / 2
    for lado in (-1, 1):
        parte.solido(en_unidades(caja((x, 0, lado * (alto / 2 - banda / 2)), (saliente, ancho, banda)), MEDIDA_FONDO), GRIS)
        parte.solido(en_unidades(caja((x, lado * (ancho / 2 - banda / 2), 0), (saliente, banda, alto - 2 * banda)), MEDIDA_FONDO), GRIS)
    return (parte.a_objeto('entorno_semaforo_fondo'),)


def semaforo_poste():
    """Poste del semáforo: fuste de 12 lados que se afina hacia arriba, con placa de base con cuatro bulones, collar,
    tapa y una tapa de inspección. Unitario (radio 0.5 abajo, alto 1, centrado); la placa y el collar salen del
    cubo. En la escena va a la caja del poste estándar: 0.4 x 7.1 x 0.4 m el del brazo y 0.24 x 4.2 x 0.24 m el de la
    esquina; el espesor de las piezas finas escala con el alto, por eso son del orden de 0.01."""
    parte = Parte()
    parte.solido(cilindro((0, 0, 0.0025), 0.5, 0.975, 12, 0.40), GRIS)
    parte.solido(caja((0, 0, -0.494), (1.5, 1.5, 0.012)), GRIS)
    parte.solido(cilindro((0, 0, -0.470), 0.62, 0.030, 12, 0.5), GRIS)
    for sx in (-1, 1):
        for sy in (-1, 1):
            parte.solido(caja((sx * 0.62, sy * 0.62, -0.484), (0.08, 0.08, 0.016)), GRIS)
    parte.solido(cilindro((0, 0, 0.497), 0.42, 0.012, 12, 0.2), GRIS)
    parte.solido(caja((0.47, 0.0, -0.40), (0.08, 0.35, 0.07)), GRIS)
    return (parte.a_objeto('entorno_semaforo_poste'),)


def semaforo_brazo():
    """Brazo del semáforo: tubo de 8 lados a lo largo de Y de Blender, más grueso en el extremo del poste (-Y) y con
    una escuadra de refuerzo que baja desde ahí. Se modela para un brazo de 7 m; la escena lo escala a 0.14 de alto y
    ancho y a lo largo de cada brazo (unos 5 a 9 m). El extremo del poste es el de +Z de three.js en el lado norte;
    en el sur hay que darlo vuelta."""
    parte = Parte()
    tubo = bmesh.new()
    bmesh.ops.create_cone(tubo, cap_ends=True, segments=8, radius1=0.055, radius2=0.07, depth=LARGO_BRAZO)
    bmesh.ops.rotate(tubo, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'X'), verts=tubo.verts)
    parte.solido(en_unidades(tubo, MEDIDA_BRAZO), GRIS)
    y0 = -LARGO_BRAZO / 2 + 0.2
    escuadra = bmesh.new()
    puntos = [(0.0, y0, -0.06), (0.0, y0, -0.65), (0.0, y0 + 0.7, -0.06)]
    caras = [[escuadra.verts.new((x, y, z)) for y, z in ((p[1], p[2]) for p in puntos)] for x in (-0.012, 0.012)]
    escuadra.faces.new(caras[0])
    escuadra.faces.new(list(reversed(caras[1])))
    for i in range(3):
        j = (i + 1) % 3
        escuadra.faces.new([caras[0][i], caras[0][j], caras[1][j], caras[1][i]])
    parte.solido(en_unidades(escuadra, MEDIDA_BRAZO), GRIS)
    return (parte.a_objeto('entorno_semaforo_brazo'),)


PIEZAS = (edificio, marquesina, cartel_tablero, arbol_tronco, arbol_copa, columna_poste, columna_brazo, columna_luminaria,
          poste_hormigon, poste_cruceta, cartel_poste, semaforo_caja, semaforo_fondo, semaforo_poste, semaforo_brazo)


# ---------- Armado y exportación ----------

def exportar(constructores, salida):
    """Arma las piezas, las exporta a `salida` y deja sus objetos en la escena."""
    for objeto in list(bpy.data.objects):
        if objeto.name.startswith('entorno_'):
            bpy.data.objects.remove(objeto, do_unlink=True)
    # Las mallas que quedaron sin objeto harían que las nuevas se llamen `.001` dentro del archivo.
    for malla in [m for m in bpy.data.meshes if m.users == 0 and m.name.startswith('entorno_')]:
        bpy.data.meshes.remove(malla)

    creados = []
    for constructor in constructores:
        creados.extend(constructor())

    bpy.ops.object.select_all(action='DESELECT')
    for objeto in creados:
        objeto.select_set(True)
    bpy.context.view_layer.objects.active = creados[0]

    print('objetos:', [(o.name, len(o.data.polygons)) for o in creados])

    os.makedirs(os.path.dirname(salida), exist_ok=True)
    opciones = dict(filepath=salida, export_format='GLB', use_selection=True, export_apply=True, export_yup=True,
                    export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6)
    try:
        bpy.ops.export_scene.gltf(export_vertex_color='ACTIVE', **opciones)
    except TypeError:
        bpy.ops.export_scene.gltf(**opciones)
    print('exportado a', salida, os.path.getsize(salida), 'bytes')


def main():
    exportar(PIEZAS, SALIDA)


# Para probar una función suelta sin exportar: g = {'SOLO_DEFINIR': True}; exec(texto, g); g['edificio']()
if 'SOLO_DEFINIR' not in globals():
    main()
