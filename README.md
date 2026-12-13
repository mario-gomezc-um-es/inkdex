# Inkdex

**Convierte cuadernos `.note` de Supernote en PDF con índice, sin subir tus archivos.**
*English below.*

Inkdex es una página web que funciona entera en tu navegador. Sueltas tus `.note`, eliges los ajustes y descargas un PDF que se navega como en el Supernote:

- **Plantilla:** quítala o mantenla.
- **Índice al principio** con tus títulos manuscritos como imagen, sangrados según su estilo y enlazados a su página.
- **Jerarquía de los subrayados:** decide qué estilo (rayas, gris con letra blanca, gris con letra negra, negro con letra blanca) va en cada nivel, o deja alguno fuera.
- **Estrellas:** en el panel lateral, en el panel y en el índice, o fuera.
- **Nombres propios para los marcadores:** escríbelos o importa un `.txt`/`.csv` con un título por línea.
- **Título de la primera página** editable (por defecto, el nombre del archivo).
- Varios archivos a la vez y descarga conjunta en `.zip`.

**Modo avanzado** (interruptor junto a «Ajustes»):

- **Vista previa y selección de páginas:** miniaturas de todo el cuaderno (toca para incluir o quitar, Mayúsculas para un tramo, lupa para verla en grande) o un intervalo como `1-10, 15, 20-`.
- **Números de página** abajo en el centro, abajo en la esquina o arriba en la esquina. No cuentan la portada ni el índice; se puede numerar como en el cuaderno o desde 1, y el índice, el panel lateral y el lector usan la misma numeración (etiquetas de página del PDF).
- **Portada** Minimal, LaTeX (tipografía Computer Modern, la de LaTeX, incrustada en el PDF) o Bloque, con el título, el subtítulo y la fecha. Con portada, el índice se titula «Índice».
- **Trazo vectorial** (experimental): convierte la escritura en curvas con un vectorizador propio en WebAssembly.
- **Colores**: colorea los recuadros grises de los títulos (Océano, Bosque, Coral, Violeta) y las tintas gris oscura y gris clara. Usa una paleta indexada, así que no cuesta tiempo ni tamaño.

- **Plantilla propia** en PNG, JPG o PDF (primera página). Se estira al tamaño de la página, va detrás de la escritura y se guarda una sola vez dentro del PDF. Las plantillas PDF se leen con pdf.js, que se descarga de jsDelivr solo cuando se usa.
- **Cabecera del índice:** subtítulo por archivo, fuente (Sans, Serif o Mono), tamaño del título y del subtítulo y alineación, con vista previa.
- **Nombres del panel lateral desde un .txt o .csv**, con reparto voraz: la línea 1 va al primer título del índice, la 2 al segundo… hasta que se acabe la lista o los títulos, sin errores. Una línea vacía salta un título. «Descargar lista para editar» genera el archivo con los nombres actuales para modificarlo y volver a subirlo.

Ejemplo de lista:

```
Tema 1: Teorema de la función inversa
1.1 Introducción
Teorema 1
Teorema 2

1.2 El teorema en Rⁿ
```

### Privacidad

Los archivos no salen de tu dispositivo: la lectura del `.note` y la creación del PDF ocurren en tu navegador. La página no usa analítica ni carga nada de terceros (la tipografía va incluida).

### Velocidad

- Descompresión de páginas en **WebAssembly** (`src/rle.c`), escrita directamente sobre el búfer final.
- Las páginas se reparten entre **varios hilos** (Web Workers).
- Las imágenes se guardan en el PDF con la cadena de filtros `RunLengthDecode` + `FlateDecode`: comprimir así es casi el doble de rápido que comprimir la imagen en bruto y el PDF ocupa un ~20 % menos.
- El generador de PDF es propio y no tiene dependencias.

Medido con un cuaderno de 88 páginas del Manta (157 MB) en un equipo modesto de 2 núcleos:

| | Tiempo hasta el PDF | Tamaño del PDF |
|---|---|---|
| Exportar en la tablet (medido por un usuario) | 45 s | 16,3 MB |
| supernote-tool, solo dibujar páginas | ≈27 s | — |
| Script de Python optimizado | 2,7 s | 11,3 MB |
| **Inkdex, equipo de 2 núcleos** | **1,4 s** | **10,4 MB** |
| **Inkdex, MacBook Air M2 (medido por un usuario)** | **≤ 0,6 s** | **10,4 MB** |
| Inkdex con trazo vectorial, 2 núcleos | 9,4 s | 14,8 MB |

Descomprimir una página: 306 ms (supernote-tool) → 36 ms (Python optimizado) → 2,4 ms (JavaScript) → **1,5 ms (WebAssembly)**.

### Compatibilidad

Probado con cuadernos del Manta (firmware Chauvet 3.x). El lector del formato sigue a [supernotelib](https://github.com/jya-dev/supernote-tool), así que debería funcionar con A5X, A6X, Nomad y A5 original, pero aún no se ha comprobado con archivos reales de esos modelos. Si alguno falla, abre una *issue* y, si puedes, adjunta un `.note` de ejemplo.

Navegadores: Chrome, Edge, Firefox y Safari recientes (Safari 16.4 o posterior).

### Publicarlo en GitHub Pages

1. Sube este repositorio a GitHub.
2. *Settings → Pages → Deploy from a branch*, rama `main`, carpeta `/ (root)`.
3. La web queda en `https://mario-gomezc-um-es.github.io/inkdex/`.

`index.html` ya está compilado y es autocontenido: no necesita servidor ni dependencias.

### Desarrollo

```
node build.mjs          # genera index.html a partir de src/
python3 tools/gen_fonts.py   # regenera src/fontdata.js (anchos y fuentes CMU)
./build_wasm.sh         # recompila src/rle.c → src/rle.wasm (requiere clang con wasm32)
node test/e2e.mjs MI.note salida.pdf    # conversión completa desde Node
```

| Archivo | Qué hace |
|---|---|
| `src/core.js` | Lee el formato `.note` y descomprime páginas y títulos |
| `src/rle.c` | Descompresor y compresor PackBits en WebAssembly |
| `src/codec.js` | Envoltorio del módulo WebAssembly |
| `src/pdf.js` | Generador de PDF (índice, enlaces, marcadores) |
| `src/worker.js` | Trabajo de cada hilo |
| `src/app.js` | Interfaz y textos (español e inglés) |
| `src/index.template.html` | Estructura y estilos |

Los enlaces de apoyo (GitHub y donativos) se configuran al principio de `src/app.js`, en `CONFIG`.

### Apoyar el proyecto

Inkdex es gratuito. Si te ahorra tiempo, puedes contribuir con código (las *pull requests* son bienvenidas) o con un donativo en [Ko-fi](https://ko-fi.com/mariogc).

Web: https://mario-gomezc-um-es.github.io/inkdex/

### Licencia y créditos

Apache License 2.0 (ver `LICENSE`). La lectura del formato `.note` está portada de **supernotelib** de jya (Apache 2.0); ver `NOTICE`. Tipografías Schibsted Grotesk y CMU Serif, SIL Open Font License (`src/fonts/OFL.txt`, `src/fonts/CMU-OFL.txt`). El vectorizador es propio (no usa potrace).

Inkdex no está afiliado a Supernote ni a Ratta.

---

## English

**Turn Supernote `.note` notebooks into PDFs with an index, without uploading your files.**

Inkdex runs entirely in your browser. Drop your `.note` files, pick your settings and download a PDF you can navigate like your Supernote:

- Remove or keep the background template.
- An index up front with your handwritten headings as images, indented by style and linked to their pages.
- Choose which highlight style (stripes, gray/white text, gray/black text, black/white text) goes on each level, or leave one out.
- Starred pages in the sidebar, in the sidebar and the index, or left out.
- Your own bookmark names: type them or import a `.txt`/`.csv` with one heading per line.
- Editable title on the first page, several files at once, `.zip` download.
- Advanced mode: page thumbnails and selection (click or ranges), page numbers that skip the index, Minimal/LaTeX/Block covers (Computer Modern embedded), experimental vector strokes, your own template (PNG/JPG/PDF), index header styling and sidebar names from a .txt/.csv.
- Colors: recolor the gray heading boxes with a preset and turn the dark and light gray inks into colors (indexed palette, no extra time or size).

Files never leave your device. Page decoding runs in WebAssembly across several Web Workers, and pages are stored with a `RunLengthDecode` + `FlateDecode` filter chain, which is about twice as fast to encode and ~20% smaller than plain Flate.

Tested with Manta notebooks (Chauvet 3.x firmware). Other models should work (the parser follows supernotelib) but have not been verified with real files yet: please open an issue, ideally with a sample `.note`.

To host it, enable GitHub Pages on the `main` branch (root). `index.html` is prebuilt and self-contained. Build with `node build.mjs`.

Try it: https://mario-gomezc-um-es.github.io/inkdex/ · Support the project: https://ko-fi.com/mariogc

License: Apache 2.0. The `.note` parsing is ported from **supernotelib** by jya (Apache 2.0). Not affiliated with Supernote or Ratta.
