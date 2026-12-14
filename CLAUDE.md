# Venado Abierto

Juego de mundo abierto y misiones en Venado Tuerto, open source. Angular 20 + three.js, en el navegador.

- La idea y la hoja de ruta: `docs/idea.md`. Reglas para contribuir: `CONTRIBUTING.md`.
- Lo que hay que configurar a mano en GitHub: `docs/configurar-github.md`.
- La escena 3D (`src/app/drive-3d/`) y el modelo de semáforos (`src/app/traffic-model/`) vienen del simulador de la campaña de semáforos (repo `JHProyectos/Semaforos-ruta-8`). Acá ya son independientes: no hace falta mantener los números en sincronía con ese repo.
- Los modelos `.glb` de `public/models/` se generan con `tools/blender/*.py`; `tools/verificar-glb.mjs` controla mallas, triángulos y peso.
- Este repo es para aprender a manejar PRs de colaboradores: todo cambio entra por PR a `main`, con squash. No pushear directo a `main`.
- Contenido como datos: misiones, edificios y vehículos en archivos sueltos, no adentro del motor.
- Comercios, marcas y personas son inventados. Assets sólo propios o CC0 / CC BY / CC BY-SA, anotados en `CREDITS.md`.
- Código en inglés, comentarios y textos de pantalla en español.
