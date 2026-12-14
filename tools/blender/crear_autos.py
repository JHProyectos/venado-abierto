"""
Genera los autos del tránsito en Blender y los exporta a public/models/autos.glb (estándar)
y public/models/autos-hd.glb (sedán HD y los otros tres tipos estándar).

Se corre desde Blender (Scripting > Run Script) o con el MCP de Blender:
    exec(open(r'<ruta>/tools/blender/crear_autos.py', encoding='utf-8').read())

Cada tipo de auto se exporta en dos mallas:
  - <tipo>_pintura: carrocería y techo, en blanco; en three.js se tiñen por instancia.
  - <tipo>_detalle: vidrios, paragolpes, ruedas y luces, con color de vértice; no se tiñe.

Ejes de Blender: +X adelante, Y a los costados, Z arriba (el exportador pasa a Y arriba).
Medidas en metros; el auto apoya en z = 0.
"""
import math

import bmesh
import bpy
from mathutils import Matrix, Vector

import os

# Raíz de este repo: sale de la ubicación del script; al correrlo con exec() (MCP de Blender)
# `__file__` no existe y se usa la variable de entorno VENADO_ABIERTO_RAIZ o la carpeta actual.
RAIZ_REPO = os.environ.get('VENADO_ABIERTO_RAIZ', os.getcwd())
if '__file__' in globals():
    RAIZ_REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SALIDA = os.path.join(RAIZ_REPO, 'public', 'models', 'autos.glb')
SALIDA_HD = os.path.join(RAIZ_REPO, 'public', 'models', 'autos-hd.glb')
SALIDA_CABINA = os.path.join(RAIZ_REPO, 'public', 'models', 'cabina-hd.glb')


def lineal(hex_srgb):
    """Color sRGB (0xRRGGBB) a lineal, que es lo que espera glTF en COLOR_0."""
    canales = [((hex_srgb >> s) & 255) / 255 for s in (16, 8, 0)]
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in canales) + (1.0,)


BLANCO = lineal(0xFFFFFF)
VIDRIO = lineal(0x1D2A36)
GOMA = lineal(0x151515)
LLANTA = lineal(0x9A9A9A)
PARAGOLPES = lineal(0x23262A)
FARO = lineal(0xFFF2C4)
STOP = lineal(0xD01818)
CAJA = lineal(0x2B2B2B)
REJILLA = lineal(0x090909)
CROMO = lineal(0xC8CCD0)
PLACA = lineal(0xF2F2F2)
STOP_OSCURO = lineal(0x8A1010)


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

    def a_objeto(self, nombre):
        bmesh.ops.remove_doubles(self.bm, verts=self.bm.verts, dist=1e-5)
        malla = bpy.data.meshes.new(nombre)
        self.bm.to_mesh(malla)
        self.bm.free()
        objeto = bpy.data.objects.new(nombre, malla)
        bpy.context.scene.collection.objects.link(objeto)
        return objeto


def solido_loft(perfil, semiancho):
    """Sólido cerrado: el perfil (x, z) extruido a lo ancho; semiancho(x, z) da el medio ancho en cada punto."""
    bm = bmesh.new()
    izq = [bm.verts.new((x, -semiancho(x, z), z)) for x, z in perfil]
    der = [bm.verts.new((x, semiancho(x, z), z)) for x, z in perfil]
    n = len(perfil)
    bm.faces.new(izq)
    bm.faces.new(list(reversed(der)))
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([izq[i], der[i], der[j], izq[j]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def caja(centro, tam):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(tam), verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector(centro), verts=bm.verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def rueda(x, y, radio, ancho, segmentos=10):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segmentos, radius1=radio, radius2=radio, depth=ancho)
    bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'X'), verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector((x, y, radio)), verts=bm.verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def volcar(origen, destino, elegir):
    """Copia las caras de un sólido a una Parte; elegir(cara) devuelve el color o None para descartarla."""
    for cara in origen.faces:
        color = elegir(cara)
        if color is not None:
            destino.cara([v.co.copy() for v in cara.verts], color)
    origen.free()


# ---------- Tipos de auto ----------

def construir(nombre, largo, ancho, perfil_casco, perfil_cabina, ruedas, radio_rueda, vidrio_si, techo_z,
              extras=None, cabina_techo_semiancho=0.64):
    pintura, detalle = Parte(), Parte()
    medio = ancho / 2

    # Casco: se angosta apenas hacia arriba para no ser una caja.
    casco = solido_loft(perfil_casco, lambda x, z: medio - max(0.0, z - 0.8) * 0.45)

    def color_casco(cara):
        # Frente y cola (paragolpes y parrilla) oscuros; el resto es pintura.
        if abs(cara.normal.x) > 0.9:
            return PARAGOLPES
        return BLANCO if cara.normal.z > -0.5 else None

    volcar(casco, pintura, lambda c: BLANCO if color_casco(c) == BLANCO else None)
    casco2 = solido_loft(perfil_casco, lambda x, z: medio - max(0.0, z - 0.8) * 0.45)
    volcar(casco2, detalle, lambda c: PARAGOLPES if color_casco(c) == PARAGOLPES else None)

    # Cabina: el techo es pintura; los demás lados, vidrio (o pintura, según el tipo).
    z0 = min(z for _, z in perfil_cabina)
    cabina = solido_loft(perfil_cabina, lambda x, z: (medio - 0.12) - (z - z0) / max(techo_z - z0, 0.01) * ((medio - 0.12) - cabina_techo_semiancho))
    cabina2 = solido_loft(perfil_cabina, lambda x, z: (medio - 0.12) - (z - z0) / max(techo_z - z0, 0.01) * ((medio - 0.12) - cabina_techo_semiancho))
    # Solo la tapa plana es techo: el parabrisas y la luneta, aunque inclinados, son vidrio.
    volcar(cabina, pintura, lambda c: BLANCO if (c.normal.z > 0.95 or (c.normal.z > -0.5 and not vidrio_si(c))) else None)
    volcar(cabina2, detalle, lambda c: VIDRIO if (c.normal.z <= 0.95 and c.normal.z > -0.5 and vidrio_si(c)) else None)

    # Ruedas.
    for x, y in ruedas:
        r = rueda(x, y, radio_rueda, 0.25)
        volcar(r, detalle, lambda c: LLANTA if abs(c.normal.y) > 0.8 else GOMA)

    # Luces.
    for lado in (-1, 1):
        volcar(caja((largo / 2 + 0.01, lado * (medio - 0.3), 0.6), (0.06, 0.34, 0.13)), detalle, lambda c: FARO)
        volcar(caja((-largo / 2 - 0.01, lado * (medio - 0.28), 0.68), (0.06, 0.4, 0.13)), detalle, lambda c: STOP)

    for forma in extras or []:
        centro, tam, tipo = forma
        solido = caja(centro, tam)
        if tipo == 'pintura':
            volcar(solido, pintura, lambda c: BLANCO)
        else:
            volcar(solido, detalle, lambda c, col={'caja': CAJA, 'vidrio': VIDRIO}[tipo]: col)

    return pintura.a_objeto(f'{nombre}_pintura'), detalle.a_objeto(f'{nombre}_detalle')


def sedan():
    L = 4.3
    casco = [(-L / 2, 0.30), (L / 2, 0.30), (L / 2, 0.68), (1.55, 0.92), (-1.65, 0.92), (-L / 2, 0.80)]
    cabina = [(-1.15, 0.92), (-0.62, 1.42), (0.55, 1.42), (1.15, 0.92)]
    ruedas = [(1.35, 0.85), (1.35, -0.85), (-1.35, 0.85), (-1.35, -0.85)]
    return construir('sedan', L, 1.8, casco, cabina, ruedas, 0.34, lambda c: True, 1.42)


def hatch():
    L = 3.9
    casco = [(-L / 2, 0.30), (L / 2, 0.30), (L / 2, 0.66), (1.35, 0.90), (-1.2, 0.92), (-L / 2, 0.82)]
    cabina = [(-1.55, 0.92), (-1.25, 1.45), (0.4, 1.45), (1.0, 0.92)]
    ruedas = [(1.2, 0.8), (1.2, -0.8), (-1.2, 0.8), (-1.2, -0.8)]
    return construir('hatch', L, 1.72, casco, cabina, ruedas, 0.32, lambda c: True, 1.45)


def pickup():
    L = 5.3
    casco = [(-L / 2, 0.34), (L / 2, 0.34), (L / 2, 0.80), (1.9, 1.02), (-L / 2, 1.0)]
    cabina = [(-0.35, 1.02), (0.0, 1.68), (0.85, 1.68), (1.35, 1.02)]
    ruedas = [(1.75, 0.9), (1.75, -0.9), (-1.65, 0.9), (-1.65, -0.9)]
    extras = [
        ((-1.6, 0.0, 1.03), (2.1, 1.5, 0.05), 'caja'),
        ((-1.6, 0.9, 1.2), (2.1, 0.1, 0.3), 'pintura'),
        ((-1.6, -0.9, 1.2), (2.1, 0.1, 0.3), 'pintura'),
        ((-2.62, 0.0, 1.2), (0.1, 1.9, 0.3), 'pintura'),
    ]
    return construir('pickup', L, 1.95, casco, cabina, ruedas, 0.38, lambda c: True, 1.68, extras)


def furgon():
    L = 4.9
    casco = [(-L / 2, 0.32), (L / 2, 0.32), (L / 2, 0.80), (1.75, 1.0), (-L / 2, 1.0)]
    cabina = [(-2.4, 1.0), (-2.4, 2.0), (0.75, 2.0), (1.7, 1.25), (1.7, 1.0)]
    ruedas = [(1.55, 0.85), (1.55, -0.85), (-1.45, 0.85), (-1.45, -0.85)]
    extras = [
        ((1.0, 0.0, 1.55), (1.3, 1.5, 0.02), 'vidrio'),
    ]
    # Solo el parabrisas (cara que mira hacia adelante) es vidrio; los costados son chapa.
    return construir('furgon', L, 1.9, casco, cabina, ruedas, 0.36, lambda c: c.normal.x > 0.2, 2.0, extras,
                     cabina_techo_semiancho=0.8)


# ---------- Sedán HD ----------

def cilindro_y(x, y, z, radio, ancho, segmentos):
    """Cilindro con el eje a lo ancho (Y), centrado en (x, y, z)."""
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segmentos, radius1=radio, radius2=radio, depth=ancho)
    bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'X'), verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector((x, y, z)), verts=bm.verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def cilindro_corte(x, y, radio, ancho):
    """Cilindro a lo ancho (eje Y) que se resta de la carrocería para abrir el hueco de una rueda."""
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=32, radius1=radio, radius2=radio, depth=ancho)
    bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'X'), verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector((x, y, 0.0)), verts=bm.verts)  # z lo pone el que llama
    return bm


def suavizar(bm, bisel, segmentos, cortes=()):
    """Biselado de las aristas y, si hay, huecos restados (modificadores de Blender). Devuelve un bmesh nuevo."""
    malla = bpy.data.meshes.new('tmp_suavizar')
    bm.to_mesh(malla)
    bm.free()
    objeto = bpy.data.objects.new('tmp_suavizar', malla)
    bpy.context.scene.collection.objects.link(objeto)
    bisel_mod = objeto.modifiers.new('bisel', 'BEVEL')
    bisel_mod.width = bisel
    bisel_mod.segments = segmentos
    bisel_mod.limit_method = 'ANGLE'
    bisel_mod.angle_limit = math.radians(25)

    cortadores = []
    for corte in cortes:
        malla_corte = bpy.data.meshes.new('tmp_corte')
        corte.to_mesh(malla_corte)
        corte.free()
        objeto_corte = bpy.data.objects.new('tmp_corte', malla_corte)
        bpy.context.scene.collection.objects.link(objeto_corte)
        cortadores.append(objeto_corte)
        resta = objeto.modifiers.new('hueco', 'BOOLEAN')
        resta.operation = 'DIFFERENCE'
        resta.object = objeto_corte
        try:
            resta.solver = 'EXACT'
        except TypeError:
            pass

    evaluado = objeto.evaluated_get(bpy.context.evaluated_depsgraph_get())
    malla_final = evaluado.to_mesh()
    resultado = bmesh.new()
    resultado.from_mesh(malla_final)
    evaluado.to_mesh_clear()
    resultado.normal_update()

    for temporal in [objeto] + cortadores:
        datos = temporal.data
        bpy.data.objects.remove(temporal, do_unlink=True)
        bpy.data.meshes.remove(datos)
    return resultado


def neumatico(x, y, radio, ancho, segmentos=20):
    """Cubierta con perfil: cara plana, hombro redondeado y banda de rodamiento. Eje a lo largo de y; centro en (x, y, radio)."""
    perfil = [(0.64, -1.0), (0.90, -1.0), (0.975, -0.80), (1.0, -0.40), (1.0, 0.40), (0.975, 0.80), (0.90, 1.0), (0.64, 1.0)]
    bm = bmesh.new()
    anillos = []
    for k, (factor_radio, factor_ancho) in enumerate(perfil):
        anillo = []
        for i in range(segmentos):
            u = 2 * math.pi * i / segmentos
            anillo.append(bm.verts.new((x + radio * factor_radio * math.cos(u), y + ancho / 2 * factor_ancho, radio + radio * factor_radio * math.sin(u))))
        anillos.append(anillo)
    for k in range(len(perfil) - 1):
        for i in range(segmentos):
            j = (i + 1) % segmentos
            bm.faces.new([anillos[k][i], anillos[k][j], anillos[k + 1][j], anillos[k + 1][i]])
    bm.faces.new(anillos[0])
    bm.faces.new(list(reversed(anillos[-1])))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def arco_guardabarros(x, y_costado, radio_interno, centro_z, lado, ancho_arco=0.05, saliente=0.03, segmentos=10):
    """Reborde que sobresale de la chapa alrededor del hueco de la rueda (de 10 a 190 grados: la mitad de arriba)."""
    bm = bmesh.new()
    secciones = []
    for i in range(segmentos + 1):
        a = math.radians(-10 + 200 * i / segmentos)
        c, s = math.cos(a), math.sin(a)
        seccion = []
        for radio, y in ((radio_interno, y_costado - lado * 0.01), (radio_interno + ancho_arco, y_costado - lado * 0.01),
                         (radio_interno + ancho_arco, y_costado + lado * saliente), (radio_interno, y_costado + lado * saliente)):
            seccion.append(bm.verts.new((x + radio * c, y, centro_z + radio * s)))
        secciones.append(seccion)
    for i in range(segmentos):
        for k in range(4):
            bm.faces.new([secciones[i][k], secciones[i][(k + 1) % 4], secciones[i + 1][(k + 1) % 4], secciones[i + 1][k]])
    bm.faces.new(secciones[0])
    bm.faces.new(list(reversed(secciones[-1])))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def prisma_yz(y_centro, lado, puntos_uz, x_base, grosor, sentido, z_base):
    """Polígono en el plano y-z (u hacia afuera del auto) extruido a lo largo de x desde x_base, `grosor` hacia `sentido` (+1 o -1)."""
    bm = bmesh.new()
    atras = [bm.verts.new((x_base, y_centro + lado * u, z_base + z)) for u, z in puntos_uz]
    adelante = [bm.verts.new((x_base + sentido * grosor, y_centro + lado * u, z_base + z)) for u, z in puntos_uz]
    n = len(puntos_uz)
    bm.faces.new(atras)
    bm.faces.new(list(reversed(adelante)))
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([atras[i], atras[j], adelante[j], adelante[i]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def construir_hd(nombre, largo, ancho, perfil_casco, perfil_cabina, ruedas, radio_rueda, techo_z,
                 frente_z, cola_z, bajo_z, espejo, manijas, vidrio_si=lambda c: True,
                 cabina_techo_semiancho=0.64, parante_x=None, moldura=True, extras=None,
                 escala_espejo=1.0, parrilla_ancho=0.62):
    """Auto HD: carrocería curva, huecos de rueda, ruedas con llanta y detalles. Mismo reparto de mallas que `construir()`.

    frente_z / cola_z: altura del tope del panel de adelante y de atrás; bajo_z: altura del borde de abajo.
    espejo: (x, z) del espejo; manijas: lista de (x, z); parante_x: x del parante central (None = sin parante).
    extras: cajas sueltas (centro, tamaño, tipo) con tipo 'pintura', 'caja', 'vidrio' o 'negro'.
    """
    medio = ancho / 2
    radio_hueco = radio_rueda + 0.08

    def semiancho_casco(x, z):
        return medio - max(0.0, z - 0.8) * 0.45

    z0 = min(z for _, z in perfil_cabina)

    def semiancho_cabina(x, z):
        arriba = (z - z0) / max(techo_z - z0, 0.01)
        return (medio - 0.12) - arriba * ((medio - 0.12) - cabina_techo_semiancho)

    def cortes_ruedas():
        lista = []
        for x, y in ruedas:
            corte = cilindro_corte(x, y, radio_hueco, 0.7)
            bmesh.ops.translate(corte, vec=Vector((0, 0, radio_rueda)), verts=corte.verts)
            lista.append(corte)
        return lista

    def en_hueco(cara):
        centro = cara.calc_center_median()
        return any(
            abs(centro.y) > 0.45 and abs(centro.y - y) < 0.4
            and (centro.x - x) ** 2 + (centro.z - radio_rueda) ** 2 < (radio_hueco + 0.03) ** 2
            for x, y in ruedas
        )

    pintura, detalle = Parte(), Parte()

    casco = suavizar(solido_loft(perfil_casco, semiancho_casco), 0.16, 6, cortes_ruedas())
    casco_detalle = casco.copy()
    # Pintura: todo menos frente y cola (paragolpes), el piso y el interior de los huecos.
    volcar(casco, pintura, lambda c: BLANCO if (not en_hueco(c) and abs(c.normal.x) <= 0.9 and c.normal.z > -0.5) else None)
    volcar(casco_detalle, detalle, lambda c: GOMA if en_hueco(c) else (PARAGOLPES if abs(c.normal.x) > 0.9 else None))

    cabina = suavizar(solido_loft(perfil_cabina, semiancho_cabina), 0.10, 4)
    cabina_detalle = cabina.copy()
    # El techo y su borde curvo son pintura; el parabrisas, la luneta y los costados, vidrio (o pintura, según el tipo).
    volcar(cabina, pintura, lambda c: BLANCO if (c.normal.z > 0.88 or (c.normal.z > -0.5 and not vidrio_si(c))) else None)
    volcar(cabina_detalle, detalle, lambda c: VIDRIO if (c.normal.z <= 0.88 and c.normal.z > -0.5 and vidrio_si(c)) else None)

    def pieza(solido, parte, color):
        volcar(solido, parte, lambda c: color)

    def cilindro(x, y, z, radio, ancho_cil, segmentos):
        return cilindro_y(x, y, z, radio, ancho_cil, segmentos)

    # Ruedas: neumático oscuro y, sobre la cara de afuera, aro, fondo oscuro, 5 rayos y tapa central.
    for x, y in ruedas:
        lado = 1 if y > 0 else -1
        cara = y + lado * 0.125
        pieza(neumatico(x, y, radio_rueda, 0.25), detalle, GOMA)
        pieza(arco_guardabarros(x, lado * medio, radio_hueco, radio_rueda, lado), pintura, BLANCO)
        pieza(cilindro(x, cara + lado * 0.006, radio_rueda, 0.25, 0.012, 32), detalle, LLANTA)
        pieza(cilindro(x, cara + lado * 0.012, radio_rueda, 0.21, 0.012, 32), detalle, PARAGOLPES)
        for i in range(5):
            rayo = caja((0.11, 0.0, 0.0), (0.21, 0.012, 0.05))
            bmesh.ops.rotate(rayo, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(72 * i + 18), 3, 'Y'), verts=rayo.verts)
            bmesh.ops.translate(rayo, vec=Vector((x, cara + lado * 0.018, radio_rueda)), verts=rayo.verts)
            pieza(rayo, detalle, LLANTA)
        pieza(cilindro(x, cara + lado * 0.022, radio_rueda, 0.06, 0.012, 16), detalle, LLANTA)
        pieza(cilindro(x, cara + lado * 0.030, radio_rueda, 0.025, 0.010, 6), detalle, PARAGOLPES)

    # Frente: parrilla con moldura cromada, faros con marco y lente, patente.
    pieza(caja((largo / 2 + 0.01, 0.0, frente_z - 0.18), (0.04, parrilla_ancho, 0.10)), detalle, REJILLA)
    pieza(caja((largo / 2 + 0.012, 0.0, frente_z - 0.105), (0.04, parrilla_ancho + 0.04, 0.018)), detalle, CROMO)
    # Faros: marco, lente con la esquina de arriba en pendiente (sigue al capó), reflector redondo y luz de día.
    faro_z = frente_z - 0.08
    forma_faro = [(-0.20, -0.07), (0.21, -0.07), (0.21, 0.03), (0.08, 0.075), (-0.20, 0.05)]
    forma_marco = [(u * 1.10, z * 1.18) for u, z in forma_faro]
    for lado in (-1, 1):
        y_faro = lado * (medio - 0.30)
        pieza(prisma_yz(y_faro, lado, forma_marco, largo / 2 - 0.03, 0.045, 1, faro_z), detalle, PARAGOLPES)
        pieza(prisma_yz(y_faro, lado, forma_faro, largo / 2 - 0.03, 0.058, 1, faro_z), detalle, FARO)
        pieza(disco_x((largo / 2 + 0.035, y_faro - lado * 0.06, faro_z - 0.005), 0.045, 0.014), detalle, CROMO)
        pieza(caja((largo / 2 + 0.030, y_faro + lado * 0.07, faro_z - 0.045), (0.012, 0.22, 0.012)), detalle, PLACA)
    # Parrilla: rejilla con tres listones cromados y un divisor central.
    for dz in (-0.205, -0.18, -0.155):
        pieza(caja((largo / 2 + 0.032, 0.0, frente_z + dz), (0.012, parrilla_ancho - 0.04, 0.010)), detalle, CROMO)
    pieza(caja((largo / 2 + 0.032, 0.0, frente_z - 0.18), (0.012, 0.012, 0.10)), detalle, CROMO)
    pieza(caja((largo / 2 + 0.006, 0.0, bajo_z + 0.04), (0.012, 0.32, 0.17)), detalle, PARAGOLPES)
    pieza(caja((largo / 2 + 0.012, 0.0, bajo_z + 0.04), (0.012, 0.30, 0.15)), detalle, PLACA)

    # Cola: luces en dos piezas por lado (la de afuera más grande) y patente.
    forma_stop = [(-0.23, -0.065), (0.23, -0.065), (0.23, 0.07), (0.06, 0.085), (-0.23, 0.05)]
    for lado in (-1, 1):
        y_stop = lado * (medio - 0.30)
        pieza(prisma_yz(y_stop, lado, forma_stop, -largo / 2 + 0.03, 0.05, -1, cola_z - 0.115), detalle, STOP)
        for du in (-0.12, 0.0, 0.12):
            pieza(caja((-largo / 2 - 0.022, y_stop + lado * du, cola_z - 0.115), (0.012, 0.025, 0.11)), detalle, STOP_OSCURO)
    pieza(caja((-largo / 2 - 0.006, 0.0, cola_z - 0.25), (0.012, 0.32, 0.17)), detalle, PARAGOLPES)
    pieza(caja((-largo / 2 - 0.012, 0.0, cola_z - 0.25), (0.012, 0.30, 0.15)), detalle, PLACA)

    # Costados: espejos (la carcasa en color de carrocería), manijas, marco de los vidrios y parante central.
    inclinacion = math.atan2(semiancho_cabina(0, z0) - semiancho_cabina(0, techo_z), techo_z - z0)
    esp_x, esp_z = espejo
    base_x = [x for x, z in perfil_cabina if z == z0]
    for lado in (-1, 1):
        pieza(caja((esp_x, lado * (medio - 0.04), esp_z), (0.04 * escala_espejo, 0.22, 0.03 * escala_espejo)), detalle, PARAGOLPES)
        pieza(caja((esp_x, lado * (medio + 0.07), esp_z + 0.02),
                   (0.12 * escala_espejo, 0.06, 0.09 * escala_espejo)), pintura, BLANCO)
        for x_manija, z_manija in manijas:
            semi = semiancho_cabina(0, z_manija) if z_manija >= z0 else semiancho_casco(0, z_manija)
            pieza(caja((x_manija, lado * (semi - 0.006), z_manija), (0.14, 0.03, 0.025)), detalle, PARAGOLPES)
        if moldura:
            # Moldura negra bajo los vidrios.
            largo_moldura = max(base_x) - min(base_x) - 0.3
            pieza(caja(((max(base_x) + min(base_x)) / 2, lado * (semiancho_cabina(0, z0) + 0.005), z0 + 0.025),
                       (largo_moldura, 0.016, 0.03)), detalle, PARAGOLPES)
        if parante_x is not None:
            # Parante central, inclinado como el costado de la cabina.
            alto = techo_z - z0
            z_centro = z0 + alto / 2
            parante = caja((0.0, 0.0, 0.0), (0.09, 0.016, alto))
            bmesh.ops.rotate(parante, cent=(0, 0, 0), matrix=Matrix.Rotation(lado * inclinacion, 3, 'X'), verts=parante.verts)
            bmesh.ops.translate(parante, vec=Vector((parante_x, lado * (semiancho_cabina(0, z_centro) + 0.004), z_centro)), verts=parante.verts)
            pieza(parante, detalle, PARAGOLPES)

    # Marco de las ventanillas: parantes y borde del techo, sobre el costado inclinado de la cabina.
    for lado in (-1, 1):
        for (xa, za), (xb, zb) in zip(perfil_cabina, perfil_cabina[1:]):
            pa = Vector((xa, lado * (semiancho_cabina(0, za) + 0.004), za))
            pb = Vector((xb, lado * (semiancho_cabina(0, zb) + 0.004), zb))
            pieza(caja_orientada((pa + pb) / 2, ((pb - pa).length, 0.03, 0.035), pb - pa, arriba=(0, -lado, 0)), detalle, PARAGOLPES)
    # Limpiaparabrisas: dos plumillas sobre la base del parabrisas.
    (base_x_pb, base_z_pb), (tope_x_pb, tope_z_pb) = perfil_cabina[-1], perfil_cabina[-2]
    for y_pl, largo_pl in ((0.30, 0.50), (-0.28, 0.46)):
        px = base_x_pb + (tope_x_pb - base_x_pb) * 0.07
        pz = base_z_pb + (tope_z_pb - base_z_pb) * 0.07
        pieza(caja((px + 0.012, y_pl, pz + 0.012), (0.012, largo_pl, 0.014)), detalle, PARAGOLPES)

    for centro, tam, tipo in extras or []:
        color = {'caja': CAJA, 'vidrio': VIDRIO, 'negro': PARAGOLPES}.get(tipo)
        pieza(caja(centro, tam), pintura if tipo == 'pintura' else detalle, BLANCO if tipo == 'pintura' else color)

    return pintura.a_objeto(f'{nombre}_pintura'), detalle.a_objeto(f'{nombre}_detalle')


def sedan_hd(nombre='sedan'):
    """Sedán HD. Mismas medidas y mismo reparto de mallas que `sedan()`."""
    L = 4.3
    perfil_casco = [(-L / 2, 0.30), (L / 2, 0.30), (L / 2, 0.68), (1.55, 0.92), (-1.65, 0.92), (-L / 2, 0.80)]
    perfil_cabina = [(-1.15, 0.92), (-0.62, 1.42), (0.55, 1.42), (1.15, 0.92)]
    ruedas = [(1.35, 0.85), (1.35, -0.85), (-1.35, 0.85), (-1.35, -0.85)]
    return construir_hd(nombre, L, 1.8, perfil_casco, perfil_cabina, ruedas, 0.34, 1.42,
                        frente_z=0.68, cola_z=0.80, bajo_z=0.30, espejo=(0.75, 1.00),
                        manijas=[(0.15, 0.82), (-0.65, 0.82)], parante_x=-0.05)


def hatch_hd(nombre='hatch'):
    """Hatch HD. Mismas medidas y mismo reparto de mallas que `hatch()`."""
    L = 3.9
    perfil_casco = [(-L / 2, 0.30), (L / 2, 0.30), (L / 2, 0.66), (1.35, 0.90), (-1.2, 0.92), (-L / 2, 0.82)]
    perfil_cabina = [(-1.55, 0.92), (-1.25, 1.45), (0.4, 1.45), (1.0, 0.92)]
    ruedas = [(1.2, 0.8), (1.2, -0.8), (-1.2, 0.8), (-1.2, -0.8)]
    return construir_hd(nombre, L, 1.72, perfil_casco, perfil_cabina, ruedas, 0.32, 1.45,
                        frente_z=0.66, cola_z=0.82, bajo_z=0.30, espejo=(0.60, 1.00),
                        manijas=[(0.10, 0.82), (-0.60, 0.82)], parante_x=-0.30)


def pickup_hd(nombre='pickup'):
    """Pick-up HD. Mismas medidas y mismo reparto de mallas que `pickup()`; sin parante central."""
    L = 5.3
    perfil_casco = [(-L / 2, 0.34), (L / 2, 0.34), (L / 2, 0.80), (1.9, 1.02), (-L / 2, 1.0)]
    perfil_cabina = [(-0.35, 1.02), (0.0, 1.68), (0.85, 1.68), (1.35, 1.02)]
    ruedas = [(1.75, 0.9), (1.75, -0.9), (-1.65, 0.9), (-1.65, -0.9)]
    extras = [
        ((-1.6, 0.0, 1.03), (2.1, 1.5, 0.05), 'caja'),
        ((-1.6, 0.9, 1.2), (2.1, 0.1, 0.3), 'pintura'),
        ((-1.6, -0.9, 1.2), (2.1, 0.1, 0.3), 'pintura'),
        ((-2.62, 0.0, 1.2), (0.1, 1.9, 0.3), 'pintura'),
    ]
    return construir_hd(nombre, L, 1.95, perfil_casco, perfil_cabina, ruedas, 0.38, 1.68,
                        frente_z=0.80, cola_z=1.0, bajo_z=0.34, espejo=(1.0, 1.12),
                        manijas=[(0.60, 0.90)], extras=extras, escala_espejo=1.3, parrilla_ancho=0.80)


def furgon_hd(nombre='furgon'):
    """Furgón HD. Mismas medidas y mismo reparto de mallas que `furgon()`: solo el parabrisas es vidrio."""
    L = 4.9
    perfil_casco = [(-L / 2, 0.32), (L / 2, 0.32), (L / 2, 0.80), (1.75, 1.0), (-L / 2, 1.0)]
    perfil_cabina = [(-2.4, 1.0), (-2.4, 2.0), (0.75, 2.0), (1.7, 1.25), (1.7, 1.0)]
    ruedas = [(1.55, 0.85), (1.55, -0.85), (-1.45, 0.85), (-1.45, -0.85)]
    # Ranuras de las puertas (la de adelante y la corrediza) sobre la chapa del costado.
    ranuras = [((x, lado * 0.815, 1.5), (0.012, 0.03, 0.8), 'negro') for x in (0.9, -0.6) for lado in (-1, 1)]
    return construir_hd(nombre, L, 1.9, perfil_casco, perfil_cabina, ruedas, 0.36, 2.0,
                        frente_z=0.80, cola_z=1.0, bajo_z=0.32, espejo=(1.25, 1.40),
                        manijas=[(1.1, 1.15), (-0.45, 1.15)], vidrio_si=lambda c: c.normal.x > 0.2,
                        cabina_techo_semiancho=0.8, moldura=False, extras=ranuras,
                        escala_espejo=1.5, parrilla_ancho=0.80)


# ---------- Cabina HD (cámara de conductor) ----------
# Mismos ejes que el sedán HD: +x adelante, +y a la izquierda, +z arriba. El ojo del conductor está en
# (-0.15, 0.38, 1.2) (`CAR_COCKPIT.eye` en corridor-scene.ts, que usa -z a la izquierda).

TABLERO = lineal(0x1C1F24)
TABLERO_CLARO = lineal(0x2E3238)
PLASTICO = lineal(0x3A3F46)
VOLANTE = lineal(0x121417)
TECHO_INT = lineal(0x7E8186)
REJA_AIRE = lineal(0x0B0C0E)
ESFERA = lineal(0x4C7390)
ESPEJO_INT = lineal(0xA7BCCB)
PISO = lineal(0x16181B)


def base_orientada(eje_x, arriba=(0, 0, 1)):
    """Matriz 3x3 con el eje x local hacia `eje_x` y el z local lo más cerca posible de `arriba`."""
    ex = Vector(eje_x).normalized()
    ey = Vector(arriba).cross(ex)
    if ey.length < 1e-6:
        ey = Vector((0, 1, 0))
    ey.normalize()
    ez = ex.cross(ey)
    return Matrix(((ex.x, ey.x, ez.x), (ex.y, ey.y, ez.y), (ex.z, ey.z, ez.z)))


def caja_orientada(centro, tam, eje_x, arriba=(0, 0, 1)):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(tam), verts=bm.verts)
    bmesh.ops.transform(bm, matrix=base_orientada(eje_x, arriba).to_4x4(), verts=bm.verts, space=Matrix.Identity(4))
    bmesh.ops.translate(bm, vec=Vector(centro), verts=bm.verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def disco_x(centro, radio, espesor, segmentos=14):
    """Disco con el eje a lo largo de x (esferas del cuadro de instrumentos)."""
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segmentos, radius1=radio, radius2=radio, depth=espesor)
    bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'Y'), verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector(centro), verts=bm.verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def toro(centro, eje, radio, radio_tubo, segmentos=24, lados=6):
    """Aro de volante: `eje` es la normal del plano del aro."""
    n = Vector(eje).normalized()
    e1 = Vector((0, 1, 0))
    e2 = n.cross(e1).normalized()
    bm = bmesh.new()
    anillos = []
    for i in range(segmentos):
        u = 2 * math.pi * i / segmentos
        radial = e1 * math.cos(u) + e2 * math.sin(u)
        anillo = []
        for j in range(lados):
            v = 2 * math.pi * j / lados
            punto = Vector(centro) + radial * (radio + radio_tubo * math.cos(v)) + n * (radio_tubo * math.sin(v))
            anillo.append(bm.verts.new(punto))
        anillos.append(anillo)
    for i in range(segmentos):
        for j in range(lados):
            a, b = anillos[i], anillos[(i + 1) % segmentos]
            bm.faces.new([a[j], a[(j + 1) % lados], b[(j + 1) % lados], b[j]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def construir_cabina_hd():
    """Capó visto desde adentro (pintura) e interior (tablero, volante, parantes, techo, puertas y espejos)."""
    capo, interior = Parte(), Parte()

    # Capó: del pie del parabrisas al frente del sedán HD (perfil_casco: tope z 0.92 hasta x 1.55, luego baja a 0.68).
    perfil_capo = [(1.06, 0.88), (1.14, 0.98), (1.60, 0.98), (2.15, 0.78), (2.15, 0.58), (1.06, 0.58)]
    volcar(solido_loft(perfil_capo, lambda x, z: 0.82 - max(0.0, x - 1.55) * 0.10), capo, lambda c: BLANCO)

    def poner(bm, color):
        volcar(bm, interior, lambda c: color)

    # Tablero: cuerpo con la parte de arriba levemente inclinada y un frente que baja hasta el piso.
    perfil_tablero = [(0.28, 0.62), (0.28, 0.99), (0.62, 1.03), (1.08, 0.97), (1.14, 0.92), (1.14, 0.70), (0.80, 0.55)]
    poner(solido_loft(perfil_tablero, lambda x, z: 0.77), TABLERO)
    poner(caja((0.45, 0.0, 0.72), (0.34, 1.50, 0.22)), TABLERO_CLARO)
    # Visera del cuadro de instrumentos y las dos esferas.
    poner(caja((0.50, 0.38, 1.04), (0.24, 0.46, 0.06)), TABLERO_CLARO)
    poner(caja((0.37, 0.38, 1.0), (0.04, 0.50, 0.08)), VOLANTE)
    for dy in (0.10, -0.10):
        poner(disco_x((0.355, 0.38 + dy, 1.0), 0.055, 0.02), ESFERA)
    # Pantalla en el centro y salidas de aire.
    poner(caja((0.45, 0.0, 1.06), (0.10, 0.22, 0.10)), VOLANTE)
    for y in (-0.62, -0.20, 0.20, 0.64):
        poner(caja((0.62, y, 1.005), (0.09, 0.15, 0.03)), REJA_AIRE)
    # Consola central y túnel.
    poner(caja((0.10, 0.0, 0.70), (1.30, 0.26, 0.34)), TABLERO_CLARO)
    poner(caja((0.40, 0.0, 0.89), (0.30, 0.20, 0.10)), PLASTICO)
    poner(caja((-0.25, 0.0, 0.88), (0.28, 0.16, 0.08)), TABLERO)
    # Piso.
    poner(caja((-0.05, 0.0, 0.32), (2.20, 1.40, 0.04)), PISO)

    # Volante: aro, tres rayos, centro y columna. Normal hacia el conductor, inclinada hacia arriba.
    centro = Vector((0.30, 0.38, 0.88))
    theta = math.radians(22)
    eje = Vector((-math.cos(theta), 0, math.sin(theta)))
    e1 = Vector((0, 1, 0))
    e2 = eje.cross(e1).normalized()
    radio = 0.19
    poner(toro(centro, eje, radio, 0.022), VOLANTE)
    for angulo in (180, 0, -90):
        a = math.radians(angulo)
        direccion = e1 * math.cos(a) + e2 * math.sin(a)
        poner(caja_orientada(centro + direccion * (radio / 2), (radio, 0.04, 0.022), direccion, arriba=eje), VOLANTE)
    poner(caja_orientada(centro - eje * 0.01, (0.11, 0.11, 0.05), e1, arriba=eje), VOLANTE)
    poner(caja_orientada(centro - eje * 0.20, (0.34, 0.07, 0.07), -eje), TABLERO_CLARO)

    # Parantes A (parabrisas), B (central) y C (luneta), inclinados hacia adentro.
    for lado in (1, -1):
        for x0, x1, grosor, color in ((1.12, 0.56, 0.10, TABLERO), (-0.05, -0.05, 0.10, PLASTICO), (-1.12, -0.62, 0.12, TABLERO)):
            base = Vector((x0, lado * 0.77, 0.93))
            tope = Vector((x1, lado * 0.66, 1.40))
            poner(caja_orientada((base + tope) / 2, ((tope - base).length, 0.075, grosor), tope - base, arriba=(0, -lado, 0)), color)
    # Marco de arriba del parabrisas y techo (revestimiento claro).
    poner(caja((0.56, 0.0, 1.395), (0.10, 1.34, 0.07)), TABLERO)
    poner(caja((-0.03, 0.0, 1.385), (1.20, 1.28, 0.02)), TECHO_INT)

    # Puertas: panel del costado, borde de arriba (donde empieza la ventanilla), apoyabrazos y manija.
    for lado in (1, -1):
        poner(caja((0.0, lado * 0.79, 0.72), (2.30, 0.05, 0.38)), PLASTICO)
        poner(caja((0.0, lado * 0.77, 0.945), (2.30, 0.08, 0.05)), TABLERO_CLARO)
        poner(caja((0.05, lado * 0.70, 0.88), (0.80, 0.10, 0.05)), TABLERO_CLARO)
        poner(caja((0.28, lado * 0.745, 0.80), (0.16, 0.03, 0.04)), TABLERO)
    # Espejos laterales vistos desde adentro: carcasa, soporte y vidrio hacia atrás.
    for lado in (1, -1):
        poner(caja((0.76, lado * 1.00, 1.00), (0.14, 0.22, 0.14)), TABLERO)
        poner(caja((0.68, lado * 1.00, 1.00), (0.01, 0.19, 0.11)), ESPEJO_INT)
        poner(caja((0.80, lado * 0.88, 0.98), (0.05, 0.22, 0.03)), TABLERO)
    # Espejo retrovisor con su soporte.
    poner(caja((0.60, 0.0, 1.32), (0.05, 0.26, 0.08)), TABLERO)
    poner(caja((0.59, 0.0, 1.32), (0.01, 0.23, 0.06)), ESPEJO_INT)
    poner(caja((0.60, 0.0, 1.37), (0.03, 0.03, 0.06)), TABLERO)
    # Limpiaparabrisas apoyados en la base del parabrisas.
    for y in (0.15, 0.55):
        poner(caja((1.20, y, 0.945), (0.03, 0.45, 0.012)), VOLANTE)

    return capo.a_objeto('cabina_capo'), interior.a_objeto('cabina_interior')


# ---------- Armado y exportación ----------

def exportar(constructores, salida, draco=False):
    """Arma los autos, los exporta a `salida` y deja sus objetos en la escena."""
    for objeto in list(bpy.data.objects):
        if objeto.name.split('_')[0] in ('sedan', 'hatch', 'pickup', 'furgon', 'cabina'):
            bpy.data.objects.remove(objeto, do_unlink=True)
    # Las mallas que quedaron sin objeto harían que las nuevas se llamen `.001` dentro del archivo.
    for malla in [m for m in bpy.data.meshes if m.users == 0 and m.name.split('_')[0] in ('sedan', 'hatch', 'pickup', 'furgon')]:
        bpy.data.meshes.remove(malla)

    creados = []
    for constructor in constructores:
        creados.extend(constructor())

    bpy.ops.object.select_all(action='DESELECT')
    for objeto in creados:
        objeto.select_set(True)
    bpy.context.view_layer.objects.active = creados[0]

    triangulos = sum(len(o.data.polygons) for o in creados)
    print('objetos:', [o.name for o in creados], 'caras (aprox.):', triangulos)

    os.makedirs(os.path.dirname(salida), exist_ok=True)
    opciones = dict(filepath=salida, export_format='GLB', use_selection=True, export_apply=True, export_yup=True)
    if draco:
        # Solo los archivos HD: el estándar no baja el decodificador (ver DECISIONS.md, parte 6).
        opciones.update(export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6)
    try:
        bpy.ops.export_scene.gltf(export_vertex_color='ACTIVE', **opciones)
    except TypeError:
        bpy.ops.export_scene.gltf(**opciones)
    print('exportado a', salida, os.path.getsize(salida), 'bytes')


def main():
    # HD primero: la escena queda con los autos estándar, como antes. En los dos archivos las mallas
    # se llaman igual (<tipo>_pintura y <tipo>_detalle), así car-models.ts lee cualquiera de los dos.
    exportar((construir_cabina_hd,), SALIDA_CABINA, draco=True)
    exportar((sedan_hd, hatch_hd, pickup_hd, furgon_hd), SALIDA_HD, draco=True)
    exportar((sedan, hatch, pickup, furgon), SALIDA)


# Para probar una función suelta sin exportar: g = {'SOLO_DEFINIR': True}; exec(texto, g); g['sedan_hd']('prueba')
if 'SOLO_DEFINIR' not in globals():
    main()
