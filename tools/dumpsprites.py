#!/usr/bin/env python3
"""Z programu na kazetě vytáhne sprity → `data/sprites.json`.

    ./tools/dumpsprites.py [--dir data]

★ Formát (`$9FA8`, `sources/docs/disasm_notes.md` §4a):

- **záznam** objektu, 5 B: fáze (posun do tabulky, sudé 2–20), adresa ve
  videopaměti (levý **dolní** bajt spritu), ukazatel na tabulku. Kreslení
  záznamu přepíše ukazatel odkazem tabulky – tak se sprite animuje.
- **tabulka**, 23 B: atribut (inkoust; papír dodá `($B7A7)`), odkaz na další
  tabulku animace, 10 ukazatelů na fáze (0 = fáze není)
- **fáze**: šířka v bajtech, výška v řádcích, bitmapa **odspodu nahoru**,
  řádek po řádku. Fáze téhož spritu se liší posunem o 2 px a šířkou.

Hra čte sprity **na adresách originálu** (tabulky se odkazují navzájem,
záznamy leží mezi nimi a přepisují se), takže do dat jde celý úsek
`$BC4B`–`$CEFF` tak, jak leží v paměti (`segments`). Vedle něj `tables`:
všechny tabulky, které se dají najít – ukazatel kdekoli v kódu
`$8000`–`$BC4A` nebo v seznamu `$C77D`, který ukazuje na platnou tabulku,
a všechno, kam vedou odkazy. `other` je zbytek úseku: záznamy, seznamy,
pracovní kopie. Meze úseku: záznam lodi `$BC4B` (`$9FA5`: `LD HL,$BC4B`)
a začátek nul před krajinou `$CF00`.

Vstupem je blok `p` kazety (`penlib.code_image()`), bez simulace.
"""
import argparse, base64, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import penlib as L                                                # noqa: E402

CODE = L.code_image()
LO, HI = 0xBC4B, 0xCF00
TABLE_BYTES, PHASES = 23, 10

# ★ k čemu která tabulka je – jen to, co říká kód (operand, který na ni
# ukazuje); ostatní pojmenuje M3 / M5
NAMES = {
    0xBC50: 'ship ($8B91)',
    0xBE2F: 'ship explosion ($9F10)',
    0xC199: 'ink of byte 1 of the stage colours ($8A96)',
    0xC1B0: 'ink of byte 1 of the stage colours ($8A99)',
    0xC4D7: 'rocket on the ground, the left half of a cell ($995B)',
    0xC4EE: 'rocket on the ground, the right half of a cell ($98D7)',
    0xC793: 'radar ($C77D, the fourth column of four)',
    0xC808: 'radar ($C77D)',
    0xC8A5: 'radar ($C77D)',
    0xC91D: 'radar ($C77D)',
    0xC983: 'radar ($C77D)',
    0xC9F8: 'radar ($C77D)',
    0xCA63: 'radar ($C77D)',
    0xCADB: 'radar ($C77D, the first column of four)',
    0xCB41: 'released at the right edge in stage 4 instead of a rocket ($9AE1)',
    0xCE79: 'swapped in for the radar in stage 5 when ($B97C) is 1 ($9943)',
}


def byte(a):
    return CODE[a - L.CODE]


def word(a):
    return byte(a) | (byte(a + 1) << 8)


def expect(a, *opcodes):
    got = tuple(byte(a + i) for i in range(len(opcodes)))
    if got != opcodes:
        raise SystemExit('$%04X: cekam %s, je %s' % (a, opcodes, got))


def table(t):
    """Tabulka na adrese `t`, nebo None, když to tabulka být nemůže."""
    if not LO <= t <= HI - TABLE_BYTES:
        return None
    link = word(t + 1)
    if not LO <= link < HI:
        return None
    phases = []
    for i in range(PHASES):
        p = word(t + 3 + 2 * i)
        if p == 0:
            phases.append(None)
            continue
        if not LO <= p < HI - 2:
            return None
        width, height = byte(p), byte(p + 1)
        if not (1 <= width <= 8 and 1 <= height <= 64 and p + 2 + width * height <= HI):
            return None
        phases.append({'address': p, 'width': width, 'height': height})
    if all(p is None for p in phases):
        return None
    return {'address': t, 'attribute': byte(t), 'link': link, 'phases': phases}


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--dir', default=os.path.join(L.ROOT, 'data'))
    args = ap.parse_args()

    expect(0x9FA5, 0x21, LO & 0xFF, LO >> 8)       # LD HL,$BC4B
    expect(0x98CA, 0xDD, 0x21, 0x7D, 0xC7)         # LD IX,$C77D – tabulky radarů
    seeds = set()
    for a in range(L.CODE, LO - 1):
        if table(word(a)):
            seeds.add(word(a))
    radar_list = [word(a) for a in range(0xC77D, 0xC78D, 2)]
    seeds.update(t for t in radar_list if table(t))
    tables, todo = {}, sorted(seeds)
    while todo:
        t = todo.pop()
        if t in tables:
            continue
        tab = table(t)
        if tab is None:
            raise SystemExit('odkaz na $%04X neni tabulka' % t)
        tables[t] = tab
        todo.append(tab['link'])

    covered = bytearray(0x10000)
    for t, tab in tables.items():
        for i in range(TABLE_BYTES):
            covered[t + i] = 1
        for p in tab['phases']:
            if p:
                for i in range(2 + p['width'] * p['height']):
                    covered[p['address'] + i] = 1
        if t in NAMES:
            tab['name'] = NAMES[t]
    other, a = [], LO
    while a < HI:
        if covered[a]:
            a += 1
            continue
        b = a
        while b < HI and not covered[b]:
            b += 1
        other.append({'address': a, 'length': b - a})
        a = b

    result = {
        'note': 'sprity $BC4B-$CEFF: zaznamy, tabulky (atribut, odkaz, 10 fazi) a faze '
                '(sirka, vyska, bitmapa odspodu) (tools/dumpsprites.py)',
        'tableBytes': TABLE_BYTES,
        'ship': {'record': LO},
        'radarTables': radar_list,
        'tables': [tables[t] for t in sorted(tables)],
        'other': other,
        'segments': [{'address': LO,
                      'bytes': base64.b64encode(bytes(byte(a) for a in range(LO, HI))).decode('ascii')}],
    }
    os.makedirs(args.dir, exist_ok=True)
    dst = os.path.join(args.dir, 'sprites.json')
    with open(dst, 'w') as f:
        json.dump(result, f, indent=1)
        f.write('\n')
    phases = set()
    for tab in tables.values():
        phases.update(p['address'] for p in tab['phases'] if p)
    print('sprity $%04X-$%04X: %d tabulek, %d ruznych fazi' % (LO, HI - 1, len(tables), len(phases)))
    for t in sorted(tables):
        tab = tables[t]
        print('  $%04X atr %d odkaz $%04X  %s  %s' % (
            t, tab['attribute'], tab['link'],
            ' '.join('--' if p is None else '%dx%d' % (p['width'], p['height']) for p in tab['phases']),
            tab.get('name', '')))
    print('mimo tabulky a faze: ' + ', '.join('$%04X (%d B)' % (o['address'], o['length']) for o in other))
    print('-> %s' % dst)


if __name__ == '__main__':
    main()
