# La idea de Venado Abierto

[TOC]

## En una frase

Un juego de mundo abierto en Venado Tuerto, donde manejás (y más adelante caminás) por la ciudad, cumplís misiones y reconocés tus lugares, hecho por la gente que vive ahí.

## Por qué

- **Ver tu ciudad en un juego.** Pasar por la plaza, la Ruta 8, la estación o tu cuadra tiene algo que ningún juego grande te da.
- **Aprender haciendo.** Es un proyecto real para practicar programación, modelado 3D, diseño de juegos y, sobre todo, cómo trabajar en equipo con Git y pull requests.
- **Que sea de todos.** El código y los modelos son abiertos: cualquiera puede mirarlos, mejorarlos o usarlos para otra ciudad.

## Qué tipo de juego es

- **Mundo abierto:** la ciudad entera, recorrible sin pantallas de carga entre barrios.
- **Misiones cortas:** entregas, carreras, buscar algo, llevar a alguien, llegar a tiempo con onda verde. Se juegan en 2 a 10 minutos.
- **Tono:** humor de pueblo, situaciones cotidianas y lugares conocidos. Sin violencia gráfica: no se lastima a nadie ni hay armas. Es para todas las edades.
- **En el navegador:** anda en una compu común y en un celular de gama media. Si algo no anda en un celular, no está terminado.

## Principios

1. **Primero que se pueda jugar.** Un barrio chico que anda vale más que una ciudad entera a medio hacer.
2. **Contenido como datos.** Misiones, edificios, vehículos y diálogos van en archivos sueltos (JSON y `.glb`), no adentro del motor. Así alguien puede sumar una misión o un edificio sin tocar el código, y los PRs no se pisan.
3. **Liviano.** Cada modelo tiene un tope de triángulos y de peso; el juego carga por partes lo que va a mostrar.
4. **Real pero inventado.** Calles, plazas y edificios públicos se parecen a los reales; los comercios, las marcas y las personas son inventados.
5. **Original.** No copiamos nombres, personajes, mapas, música ni estética de otros juegos.

## Hoja de ruta

Es orientativa: se va ajustando con lo que la gente quiera hacer.

### Etapa 0: base (ahora)

- [x] Corredor de la Ruta 8 jugable, con semáforos y tránsito.
- [x] Reglas del repo, licencias y guía para contribuir.
- [ ] CI que compile y pruebe cada PR.
- [ ] Vista previa publicada de cada PR para probarlo sin instalar nada.
- [ ] Primeros 10 a 15 issues chicos, con la etiqueta `buena primera tarea`.

### Etapa 1: un barrio

- [ ] Mapa de calles de un sector del centro, generado a partir de OpenStreetMap.
- [ ] Manejo libre: doblar en las esquinas, no sólo seguir el corredor.
- [ ] Formato de misión en JSON y una primera misión de entrega.
- [ ] Edificios genéricos por manzana y 2 o 3 lugares conocidos modelados.

### Etapa 2: la ciudad

- [ ] Más barrios, cargados por partes.
- [ ] Peatones y semáforos en otras avenidas.
- [ ] Día y noche, lluvia.
- [ ] Editor simple de misiones en el navegador.

### Etapa 3: más allá

- [ ] Bajarse del auto y caminar.
- [ ] Radio con música libre y locutores grabados por la comunidad.
- [ ] Guardar el progreso.

## Cómo se puede aportar sin programar

- **Modelado 3D:** edificios, autos, carteles, árboles (Blender, exportado a `.glb`).
- **Fotos de referencia:** fachadas y esquinas, con permiso para publicarlas con licencia CC BY-SA.
- **Misiones:** escribir la idea, los diálogos y los pasos.
- **Pruebas:** jugar las vistas previas de los PRs en tu celular y contar qué falla.
- **Sonido:** motores, bocinas, ambiente de la ciudad.

## De dónde salen los datos del mapa

Las calles se van a sacar de [OpenStreetMap](https://www.openstreetmap.org). Sus datos tienen licencia ODbL: hay que reconocer a "© colaboradores de OpenStreetMap" y compartir los datos que se deriven con la misma licencia. Si encontrás un error en el mapa de Venado Tuerto, lo mejor es corregirlo directamente en OpenStreetMap: así mejora para todos.
