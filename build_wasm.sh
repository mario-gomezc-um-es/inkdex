#!/bin/sh
# Compila src/rle.c → src/rle.wasm (requiere clang con destino wasm32)
clang --target=wasm32 -O3 -mbulk-memory -nostdlib \
  -Wl,--no-entry -Wl,--export=decode -Wl,--export=packbits -Wl,--export=classify -Wl,--export=trace -Wl,--export=mask_level -Wl,--import-memory -Wl,--strip-all \
  -o src/rle.wasm src/rle.c
