# Venado Abierto

Un juego de mundo abierto y misiones ambientado en **Venado Tuerto**, hecho entre todos y de código abierto.

Manejás por la ciudad, cumplís misiones y te encontrás con lugares que conocés. El juego corre en el navegador (también en el celular), sin instalar nada.

> **Estado:** recién empieza. Hoy hay un solo tramo jugable: el corredor de la **Ruta 8**, con sus semáforos, tránsito y cambio de carril. Lo demás (el mapa de la ciudad, las misiones, a pie) está por hacerse, y esa es la idea: que lo hagamos entre varios.

## Qué hay hoy

- El corredor de la Ruta 8 en 3D, con los semáforos de las transversales y su programación de tiempos.
- Tránsito simulado: autos que frenan, aceleran, cambian de carril y respetan los semáforos.
- Cámara de atrás, del conductor y aérea; piloto automático y crucero.
- Gráficos estándar y HD (modelos hechos en Blender, scripts en `tools/blender/`).
- Calidad que se adapta sola si el equipo va lento.

Sale del simulador de la campaña [Onda verde en la Ruta 8](https://semaforos.jhproyectos.com.ar). De ahí se trajo sólo la parte 3D.

## Cómo correrlo

Necesitás [Node.js](https://nodejs.org) 20 o más nuevo.

```bash
git clone https://github.com/JHProyectos/venado-abierto.git
cd venado-abierto
npm install
npm start
```

Abrí http://localhost:4200.

Controles: `↑`/`W` acelera, `↓`/`S` frena, `←`/`→` cambia de carril, `V` cambia la cámara, `P` piloto automático, `Esc` pausa. En el celular hay botones en pantalla.

## Cómo está armado

| Carpeta | Qué tiene |
|---|---|
| `src/app/drive-3d/` | La escena 3D (three.js), el auto que manejás, el tránsito y la pantalla. |
| `src/app/traffic-model/` | El corredor (calles y distancias) y la programación de los semáforos. |
| `public/models/` | Modelos `.glb`: autos, cabina y piezas del entorno. |
| `tools/blender/` | Scripts que generan esos modelos en Blender. |
| `tools/verificar-glb.mjs` | Revisa que un `.glb` tenga las mallas esperadas y no se pase de triángulos. |
| `docs/` | La idea del juego y la hoja de ruta. |

Está hecho con [Angular](https://angular.dev) y [three.js](https://threejs.org).

## Querés sumarte

¡Sí! No hace falta saber programar: también sirven modelos 3D, fotos de fachadas, ideas de misiones, textos y pruebas en tu celular.

1. Leé [la idea del juego](docs/idea.md) para ver hacia dónde vamos.
2. Leé [cómo contribuir](CONTRIBUTING.md).
3. Buscá un issue con la etiqueta `buena primera tarea`, comentá "lo tomo" y arrancá.

Al participar aceptás el [código de convivencia](CODE_OF_CONDUCT.md).

## Licencia

- El **código** es [MIT](LICENSE).
- Los **modelos, texturas, sonidos e imágenes** son [CC BY-SA 4.0](LICENSE-ASSETS.md).
- Quién hizo cada cosa está en [CREDITS.md](CREDITS.md).

Venado Abierto es un proyecto de la comunidad, sin relación con ningún otro juego ni empresa. Los comercios y marcas que aparecen son inventados.
