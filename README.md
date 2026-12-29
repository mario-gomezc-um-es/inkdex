# Inkdex

**Turn Supernote `.note` notebooks into PDFs with an index, right in your browser.**

Try it at https://mario-gomezc-um-es.github.io/inkdex/

Inkdex is a single web page that runs entirely on your device. Drop one or more `.note` files, pick an export style and download a PDF you can navigate like your Supernote. Nothing is uploaded: there is no server, no account and no analytics, and the page keeps working offline once it has loaded.

It has the same options as the Inkdex plugin for Supernote, laid out the same way, and it makes the same PDF. The calendar and the colour palettes are ports of the plugin's C core, and the test in `test/parity.mjs` checks that both engines draw identical pages.

## What you get

The PDF opens with an index of your handwritten headings, shown as you wrote them, indented by level and linked to their pages, with matching bookmarks in the sidebar. You decide which highlight style (stripes, gray with white text, gray with black text, black with white text) goes on each level, or leave a style out. Starred pages can go in the sidebar, in the sidebar and the index, or nowhere.

You can add a cover in one of three designs (Minimal, LaTeX with Computer Modern embedded, or Block), with today's date if you like. A calendar can go before or after the index, or right below it. It marks the days you wrote on, taken from the date each page was created and from the dates the Ink Date plugin leaves as keywords, and every day with notes links to its first page. It comes in three layouts (days, months, weeks), four looks (LaTeX, Methods, Dots, Blocks) and three sizes.

Every page can also carry its date. A `.note` file keeps the day each page was created, so Inkdex can write that date on every page, or only on the first page of each day, in the same fifteen designs as the Ink Date plugin, with the same choices of weekday, month as a word or a number, order, separators and size. You drag the date to where it should go. Pages you already dated with Ink Date are left as they are. Both the dates and the calendar take an optional range, typed like `15 12 2026` with spaces, dots, commas, dashes or slashes; anything that can't be read is simply ignored.

Colours work through a palette, so they cost no time and no size. Each Supernote gray (black, dark gray, light gray and white) can become one of 18 soft colours, and each heading style can have its own box and letter colours at three opacities. Whatever you leave alone stays exactly as it was.

Page numbers can sit at the bottom, in the corner or at the top, counted as in the notebook or from 1; the cover, calendar and index pages are not counted, and the index and sidebar use the same numbers. The background template can be kept, removed or replaced with your own PNG, JPG or PDF. Strokes can stay as images or become vector curves that are sharp at any zoom.

All of this is saved in four export styles. Pick one and every option loads; whatever you change is saved in that style, and Reset takes it back to the standard export.

On each file you can also set the title and subtitle, pick pages by tapping thumbnails or typing a range such as `1-10, 15, 30-`, and give the sidebar bookmarks your own names by typing them or importing a `.txt` or `.csv` with one name per line. Several files can be converted at once and downloaded together as a `.zip`.

## Speed

Page decoding is written in C and compiled to WebAssembly, pages are spread across several Web Workers, and images use the PDF's own `RunLengthDecode` + `FlateDecode` filter chain, which encodes about twice as fast as plain Flate and comes out around 20% smaller. The PDF writer is purpose-built and has no dependencies.

Measured with an 88-page Manta notebook (157 MB):

| | Time to the PDF | PDF size |
|---|---|---|
| Export on the tablet (measured by a user) | 45 s | 16.3 MB |
| supernote-tool, drawing the pages only | ≈27 s | — |
| Optimized Python script | 2.7 s | 11.3 MB |
| **Inkdex, 2-core machine** | **1.4 s** | **10.4 MB** |
| **Inkdex, MacBook Air M2 (measured by a user)** | **≤ 0.6 s** | **10.4 MB** |

Decoding one page takes 306 ms with supernote-tool, 36 ms with an optimized Python script, 2.4 ms in JavaScript and 1.5 ms in WebAssembly.

## Compatibility

It is tested with Manta notebooks on Chauvet 3.x firmware. The reader follows supernotelib, so A5X, A6X, Nomad and the original A5 should work too, but they have not been checked with real files yet. If one fails, please open an issue, ideally with a sample `.note`. It runs in recent Chrome, Edge, Firefox and Safari (16.4 or later).

## Development

`index.html` is prebuilt and self-contained, so GitHub Pages can serve it straight from the `main` branch. After changing anything in `src/`, rebuild it:

```
node build.mjs
```

`python3 tools/gen_fonts.py` regenerates `src/fontdata.js`, `./build_wasm.sh` rebuilds `src/rle.wasm` (it needs clang with the wasm32 target), and `node test/parity.mjs NOTE.note out.pdf "key=value\nkey=value"` builds a PDF from the same options the plugin sends to its C core, for comparing the two.

| File | What it does |
|---|---|
| `src/core.js` | Reads the `.note` format and decodes pages and headings |
| `src/rle.c` | Decoder and PackBits encoder in WebAssembly |
| `src/codec.js` | Wrapper for the WebAssembly module |
| `src/calendar.js` | Calendar pages, ported from the plugin |
| `src/datestamp.js` | The fifteen Ink Date designs, drawn in the browser |
| `src/pdf.js` | PDF writer: index, cover, calendar, colours, links and bookmarks |
| `src/worker.js` | What each worker thread does |
| `src/app.js`, `src/i18n.js` | Interface and texts (English and Spanish) |
| `src/index.template.html` | Structure and styles |

The GitHub and donation links are set at the top of `src/app.js`, in `CONFIG`.

## Support

Inkdex is free. If it saves you time, pull requests are welcome, and so is a coffee on [Ko-fi](https://ko-fi.com/mariogc).

## License and credits

Apache License 2.0 (see `LICENSE`). The `.note` reader is ported from **supernotelib** by jya (Apache 2.0); see `NOTICE`. The Computer Modern fonts (CMU Serif, Sans Serif and Typewriter) are under the SIL Open Font License (`src/fonts/CMU-OFL.txt`). The vectorizer is our own and does not use potrace.

Inkdex is not affiliated with Supernote or Ratta.
