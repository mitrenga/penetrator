#!/usr/bin/env python3
"""Z programu na kazetě vytáhne obrazovky mimo hru → `data/screen.json`.

    ./tools/dumpscreen.py [--dir data]

Co v souboru je (`sources/docs/disasm_notes.md` §1, §2):

- `title`    – dva řádky textu pod kresleným nápisem (`$8042`–`$8057`)
               a atribut obrazovky (`$8038`)
- `logo`     – tahy kresleného nápisu `Penetrator`: úsek paměti od adresy
               z `LD IX,nn` na `$8251` po koncovou hlavičku tahu (base64)
               s adresou začátku – kreslí ho převod rutiny `$8251`
               (`app/screenComposer.js`)
- `menu`     – `INSTRUCTIONS` a sedm řádků menu originálu (`$81E8`)
- `training` – `TRAINING MODE` a výzva k volbě etapy (`$8203`)

Adresy textů, cílové adresy ve videopaměti a délky se **čtou z operandů
instrukcí** (`LD HL,nn` / `LD DE,nn` / `LD BC,nn` před `CALL $8375`), ne
z hlavy. Font v datech není: hra tiskne fontem ROM (`$837E`: `$3C00 + 8 ×
znak`) a ten má svision (`ZXFonts8x8`).

Vstupem je blok `p` kazety (`penlib.code_image()`), bez simulace.
"""
import argparse, base64, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import penlib as L                                                # noqa: E402

CODE = L.code_image()


def byte(a):
    return CODE[a - L.CODE]


def word(a):
    return byte(a) | (byte(a + 1) << 8)


def expect(a, *opcodes):
    got = tuple(byte(a + i) for i in range(len(opcodes)))
    if got != opcodes:
        raise SystemExit('$%04X: cekam %s, je %s' % (a, opcodes, got))


def printed(a):
    """`LD HL,text` / `LD DE,adresa` / `LD BC,délka` na adrese `a` → záznam."""
    expect(a, 0x21)
    expect(a + 3, 0x11)
    expect(a + 6, 0x01)
    src, dst, n = word(a + 1), word(a + 4), word(a + 7)
    raw = bytes(byte(src + i) for i in range(n))
    if any(c < 0x20 or c > 0x7F for c in raw):
        raise SystemExit('text $%04X: znak mimo font ROM' % src)
    return {'source': src, 'address': dst, 'text': raw.decode('ascii')}


def logo():
    """Tahy nápisu: od `IX + 1` (`$8251`: LD IX,$EBBF; `$8259`: INC IX) po
    hlavičku tahu s B = 0. Projde data stejně jako rutina, aby se konec
    nehádal."""
    expect(0x8251, 0xDD, 0x21)
    start = word(0x8253) + 1
    ix = start - 1
    while True:
        ix += 1                      # $8259
        b = byte(ix + 2)
        ix += 3
        if b == 0:                   # $826A: konec
            break
        while True:                  # $8272
            a = byte(ix)
            if a == 0:
                break
            count, group = 1, 1
            if a & 0x80:
                count = a & 0x1F
                group = ((a >> 5) & 3) + 1
                ix += 1
            ix += group
    return {'address': start,
            'bytes': base64.b64encode(bytes(byte(a) for a in range(start, ix))).decode('ascii')}


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--dir', default=os.path.join(L.ROOT, 'data'))
    args = ap.parse_args()
    os.makedirs(args.dir, exist_ok=True)

    expect(0x8038, 0x36)             # LD (HL),$07 – atributy před nápisem
    expect(0x801D, 0x3E)             # LD A,$07 → ($B7A8), inkoust menu
    expect(0x8203, 0x3E)             # LD A,$00 → ($B7A7), papír výcviku
    result = {
        'note': 'obrazovky originálu mimo hru (tools/dumpscreen.py); font je ROM',
        'title': {'attribute': byte(0x8039),
                  'lines': [printed(0x8042), printed(0x804E)]},
        'logo': logo(),
        'menu': {'attribute': byte(0x801E),
                 'lines': [printed(0x81EB), printed(0x81F7)]},
        'training': {'attribute': byte(0x801E) | byte(0x8204),
                     'lines': [printed(0x8210), printed(0x821C)]},
    }
    dst = os.path.join(args.dir, 'screen.json')
    with open(dst, 'w') as f:
        json.dump(result, f, indent=1)
        f.write('\n')
    for name in ('title', 'menu', 'training'):
        for line in result[name]['lines']:
            print('%-8s $%04X -> $%04X  %3d znaku  %r'
                  % (name, line['source'], line['address'], len(line['text']), line['text'][:40]))
    print('logo     $%04X  %d B' % (result['logo']['address'],
                                   len(base64.b64decode(result['logo']['bytes']))))
    print('-> %s' % dst)


if __name__ == '__main__':
    main()
