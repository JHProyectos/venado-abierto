# Cómo contribuir

¡Gracias por sumarte! Esta guía explica cómo proponer un cambio y qué esperar de la revisión. Si algo no se entiende, preguntá en Discussions: que la guía no sea clara también es un error que hay que arreglar.

[TOC]

## Antes de empezar

- Leé [la idea del juego](docs/idea.md) y el [código de convivencia](CODE_OF_CONDUCT.md).
- Buscá si ya hay un issue sobre lo que querés hacer. Si no hay, abrí uno primero (salvo que sea un arreglo chico, como un error de tipeo).
- **Para cambios grandes** (un sistema nuevo, cambiar cómo funciona el motor, sumar una dependencia), charlalo en el issue antes de programar. Así no trabajás días en algo que después no entra.

## Tomar un issue

1. Comentá **"lo tomo"** en el issue. Un mantenedor te lo asigna.
2. Si en **2 semanas** no hay novedades (ni un comentario, ni un PR en borrador), el issue se libera para otra persona. No pasa nada: si retomás, avisá.
3. Si te trabás, preguntá en el mismo issue. Pedir ayuda está bien.

Las etiquetas te ayudan a elegir:

| Etiqueta | Qué significa |
|---|---|
| `buena primera tarea` | Chica y bien explicada, ideal para tu primer PR. |
| `se busca ayuda` | Nadie la está haciendo y nos vendría bien. |
| `misión`, `modelo 3d`, `mapa`, `motor`, `interfaz` | El área del juego. |
| `bug` | Algo que anda mal. |
| `a charlar` | Todavía no está decidido cómo hacerlo. |

## Preparar el entorno

```bash
# 1. Hacé un fork en GitHub y clonalo
git clone https://github.com/TU-USUARIO/venado-abierto.git
cd venado-abierto
git remote add upstream https://github.com/JHProyectos/venado-abierto.git

# 2. Instalá y corré
npm install
npm start
```

Abrí http://localhost:4200.

## Hacer el cambio

1. Traé lo último de `main` y creá una rama:

   ```bash
   git switch main
   git pull upstream main
   git switch -c mision/entrega-pizza
   ```

2. Nombre de la rama: `tipo/descripcion-corta`. Tipos: `mision`, `modelo`, `mapa`, `motor`, `interfaz`, `arreglo`, `docs`.
3. Commits chicos y con mensajes que digan qué cambia, en español: `Agrega la panadería de la esquina de Belgrano y Mitre`.
4. Antes de abrir el PR, comprobá que compila:

   ```bash
   npm run build
   ```

## Abrir el pull request

- **Un PR, un tema.** Si arreglaste dos cosas distintas, son dos PRs. Los PRs chicos se revisan rápido; los grandes se traban.
- Completá la plantilla: qué cambia, cómo probarlo y **una captura o un GIF** si se ve en pantalla.
- Enlazá el issue con `Cierra #numero`.
- Si todavía no está listo, abrilo como **borrador** (draft): sirve para pedir opinión temprano.
- Probalo en un celular si podés. El juego tiene que andar en uno de gama media.

## La revisión

- Todo PR necesita **1 aprobación** de alguien con permiso de revisión y el **CI en verde** para entrar.
- Vamos a intentar responder en menos de una semana. Si pasa más, mencioná a un mantenedor en el PR.
- Los comentarios son sobre el código, no sobre vos. "¿Y si probamos así?" es una sugerencia; si no estás de acuerdo, decilo y lo charlamos.
- Si te piden cambios, sumá commits nuevos a la misma rama (no hace falta abrir otro PR).
- Si `main` avanzó y hay conflictos, actualizá tu rama:

  ```bash
  git fetch upstream
  git rebase upstream/main
  git push --force-with-lease
  ```

- Los PRs se unen con **squash**: todos tus commits quedan como uno solo en `main`, con el título del PR. Por eso el título importa.

## Reglas del contenido

### Código

- TypeScript estricto, el formato de [Prettier](https://prettier.io) que ya está configurado y la configuración de `.editorconfig`.
- Nombres en inglés en el código (`trafficLight`, `missionStep`), comentarios y textos de pantalla en español.
- Lógica del juego (física, tránsito, misiones) separada de lo que dibuja la pantalla, y con pruebas cuando se pueda.
- Nada de dependencias nuevas sin charlarlo antes en el issue.

### Modelos 3D y otros assets

- Formato `.glb`. Si el modelo es pesado, con compresión Draco.
- Respetá los topes de triángulos y de peso de cada tipo (ver `tools/verificar-glb.mjs`) y corré `npm run verificar-modelos` si tocaste autos.
- Sólo assets **hechos por vos** o con licencia compatible: **CC0**, **CC BY** o **CC BY-SA**. Nada sacado de juegos, de Google Imágenes ni de sitios sin licencia clara.
- Sumá una línea a [CREDITS.md](CREDITS.md) con el autor, la licencia y la fuente.
- Si es una foto de un lugar, tiene que ser tuya o con permiso, y sin caras ni patentes reconocibles.

### Lugares y marcas

- Calles, plazas y edificios públicos: sí, parecidos a los reales.
- Comercios, marcas, logos y personas: **inventados**. Nada de nombres ni logos de negocios reales sin permiso escrito de sus dueños.

### Tono

- Sin violencia gráfica, armas, contenido sexual ni discriminación. El juego es para todas las edades.
- Humor sí, pero nunca a costa de una persona o un grupo real.

## Licencia de tus aportes

Al abrir un PR aceptás que tu aporte se publique con la licencia del proyecto: **MIT** para el código y **CC BY-SA 4.0** para los assets. Seguís siendo el autor y tu nombre queda en el historial y en los créditos.

## Para mantenedores

- Revisá primero los PRs de gente nueva: la primera experiencia decide si vuelven.
- Aunque no tengas tiempo de revisar, respondé con un "gracias, lo miro en estos días".
- Si un PR no entra, explicá por qué y qué haría falta. Cerrar sin decir nada no está bien.
- Etiquetá los issues nuevos y marcá con `buena primera tarea` los que sirvan para empezar.
