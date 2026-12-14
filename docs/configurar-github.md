# Configurar el repo en GitHub

Lo que no se puede dejar en archivos y hay que hacer a mano una vez, después de subir el repo. Es para los mantenedores.

[TOC]

## Crear el repo

1. En GitHub: **New repository**, dueño `JHProyectos`, nombre `venado-abierto`, **público**, sin README (ya lo tiene).
2. Subir este repo:

   ```bash
   git remote add origin https://github.com/JHProyectos/venado-abierto.git
   git push -u origin main
   ```

3. En **About** (la rueda al lado de la descripción): descripción, sitio de la vista previa y temas `game`, `threejs`, `angular`, `open-world`, `argentina`, `venado-tuerto`, `spanish`.

## Proteger main

**Settings → Rules → Rulesets → New branch ruleset**, sobre la rama por defecto:

- [ ] Restrict deletions.
- [ ] Block force pushes.
- [ ] Require a pull request before merging, con **1 aprobación**.
  - [ ] Dismiss stale approvals when new commits are pushed.
  - [ ] Require review from Code Owners.
  - [ ] Require conversation resolution before merging.
- [ ] Require status checks to pass: `compilar-y-probar` (aparece después del primer PR que corra el CI).

Al principio, como sos el único mantenedor, no vas a poder aprobar tus propios PRs. Opciones: agregarte como excepción (*Bypass list*) mientras no haya otro revisor, o que un colaborador de confianza tenga permiso de revisión.

## Cómo se unen los PRs

**Settings → General → Pull Requests:**

- [ ] Sólo **Allow squash merging** (destildar merge commits y rebase).
- [ ] Default commit message: *Pull request title*.
- [ ] Always suggest updating pull request branches.
- [ ] Automatically delete head branches.

## Funciones

**Settings → General → Features:**

- [ ] Issues: sí.
- [ ] Discussions: sí. Categorías: *Ideas*, *Preguntas*, *Mostrá lo que hiciste*.
- [ ] Projects: sí, un tablero "Hoja de ruta" con columnas *Para hacer*, *En curso*, *En revisión*, *Hecho*.
- [ ] Wiki: no (la documentación vive en `docs/`).

**Settings → Code security:** activar *Private vulnerability reporting* y *Dependabot alerts*.

## Etiquetas

**Issues → Labels.** Borrar las que vienen y crear:

| Etiqueta | Color | Para qué |
|---|---|---|
| `buena primera tarea` | `#7057ff` | Chica y bien explicada. Además sumá la etiqueta en inglés `good first issue`, que es la que leen los buscadores. |
| `se busca ayuda` | `#008672` | Nadie la está haciendo. Igual con `help wanted`. |
| `bug` | `#d73a4a` | Algo anda mal. |
| `misión` | `#fbca04` | Misiones. |
| `modelo 3d` | `#0e8a16` | Modelos y assets. |
| `mapa` | `#1d76db` | Calles, barrios, OpenStreetMap. |
| `motor` | `#5319e7` | Física, escena, rendimiento. |
| `interfaz` | `#c5def5` | Menús, HUD, controles. |
| `a charlar` | `#e4e669` | Falta decidir cómo hacerlo. |

## Vista previa de cada PR

Para probar un PR sin instalar nada, conectar el repo a **Cloudflare Pages** (o Netlify):

- Comando de compilación: `npm run build`
- Carpeta de salida: `dist/venado-abierto/browser`
- Variable `NODE_VERSION` = `22`

Con eso cada PR recibe un comentario con su link de vista previa, y `main` queda publicado como el sitio del juego.

## Antes de anunciarlo

- [ ] Completar el mail de contacto en `CODE_OF_CONDUCT.md`.
- [ ] Cargar entre 10 y 15 issues chicos con `buena primera tarea`.
- [ ] Captura o GIF del juego en el README.
- [ ] Imagen para redes en **Settings → General → Social preview**.
