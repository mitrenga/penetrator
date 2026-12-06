#!/bin/sh
# Z kazety udělá snapshot na vstupu do hry (tools/penlib.py,
# sources/docs/tape_layout.md):
#
#   build/penetrator.z80   PC $8000 — ROM nahrála BASIC, obrázek a program
#                          a `PRINT USR 32768` právě skáče do hry
#
# Potřebuje sources/tape/Penetrator.tzx (mimo git, sources/tape/README.md)
# a SkoolKit ve svision (R-008). tap2sna.py nahrává pulz po pulzu kódem ROM
# (`fast-load=0`: žádná zkratka přes LD-BYTES). Výsledek porovná s obrazem
# složeným bez pulzů tools/matchimage.py.
set -e
ROOT=$(cd "$(dirname "$0")/.." && pwd)
SK=$(cd "$ROOT/tools" && python3 -c 'import penlib; print(penlib.SKOOLKIT)')
TAPE=$(cd "$ROOT/tools" && python3 -c 'import penlib; print(penlib.TAPE)')
T2S="$SK/skoolkit-10.1.data/scripts/tap2sna.py"
mkdir -p "$ROOT/build"
[ -f "$TAPE" ] || { echo "chybi $TAPE - viz sources/tape/README.md"; exit 1; }
PYTHONPATH="$SK" python3 "$T2S" -c fast-load=0 --start 0x8000 "$TAPE" "$ROOT/build/penetrator.z80" | grep -v '^\[' || true
