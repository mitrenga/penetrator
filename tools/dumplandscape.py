#!/usr/bin/env python3
"""Z programu na kazetě vytáhne krajinu → `data/landscape.json`.

    ./tools/dumplandscape.py [--dir data]

★ Krajina je úsek paměti `$D000`–`$EBBF` (`sources/docs/disasm_notes.md` §4):
**3 bajty na sloupec** široký 4 px – příznaky, výška dna, výška stropu. Hra ji
čte **na adresách originálu** (ukazatel `($B76A)` je adresa sloupce na levém
okraji obrazu) a za hry do ní zapisuje (bit 2 příznaků), takže do dat jde
celý úsek tak, jak leží v paměti (`segments`), a vedle něj to, co z něj a
z operandů kódu jde přečíst:

- `stages`     – kde která etapa začíná: operandy startu hry (`$8198`), výcviku
                 (`$80FE`–`$8122`) a obratu (`$8A3A`, `$8A41`)
- `boundaries` – sloupce s bitem 6 (hranice etapy) a s bitem 7 (konec)
- `objects`    – počty radarů (bity 0–1 = 1) a raket (= 2) v úsecích mezi
                 hranicemi

Meze úseku: začátek je operand ukládání krajiny na kazetu (`$B608`:
`LD IX,$D000`), konec je začátek tahů kresleného nápisu (`$8251`:
`LD IX,$EBBF` + 1) – krajina končí tam, kde začíná nápis.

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


def ld_hl(a):
    expect(a, 0x21)
    return word(a + 1)


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--dir', default=os.path.join(L.ROOT, 'data'))
    args = ap.parse_args()

    expect(0xB608, 0xDD, 0x21)           # LD IX,$D000 – ukládání krajiny
    start = word(0xB60A)
    expect(0x8251, 0xDD, 0x21)           # LD IX,$EBBF – tahy nápisu od +1
    end = word(0x8253) + 1
    if (end - start) % 3:
        raise SystemExit('krajina $%04X-$%04X neni po trech bajtech' % (start, end))
    columns = (end - start) // 3
    flags = [byte(start + 3 * i) for i in range(columns)]

    # ★ starty etap z operandů: hra, výcvik 1–5, obrat tam / zpět
    for a, ch in ((0x8101, 0x31), (0x810A, 0x32), (0x8113, 0x33), (0x811C, 0x34), (0x8125, 0x35)):
        expect(a, 0x06, ch)              # LD B,'1'…'5'
    stages = {
        'game': ld_hl(0x8198),
        'training': [ld_hl(0x80FE), ld_hl(0x8107), ld_hl(0x8110), ld_hl(0x8119), ld_hl(0x8122)],
        'roundStart': ld_hl(0x8A3A),
        'wayBackStart': ld_hl(0x8A41),
    }
    bounds = [i for i, f in enumerate(flags) if f & 0x40]
    ends = [i for i, f in enumerate(flags) if f & 0x80]
    edges = [0] + bounds + [columns]
    objects = []
    for lo, hi in zip(edges, edges[1:]):
        objects.append({'from': lo, 'to': hi - 1,
                        'radars': sum(1 for f in flags[lo:hi] if f & 3 == 1),
                        'rockets': sum(1 for f in flags[lo:hi] if f & 3 == 2),
                        'other': sum(1 for f in flags[lo:hi] if f & 3 == 3)})
    result = {
        'note': 'krajina $D000-$EBBF: 3 B na sloupec 4 px - priznaky, dno, strop '
                '(tools/dumplandscape.py)',
        'columns': columns,
        'columnBytes': 3,
        'stages': stages,
        'boundaries': {'stage': bounds, 'end': ends},
        'objects': objects,
        'segments': [{'address': start,
                      'bytes': base64.b64encode(bytes(byte(a) for a in range(start, end))).decode('ascii')}],
    }
    os.makedirs(args.dir, exist_ok=True)
    dst = os.path.join(args.dir, 'landscape.json')
    with open(dst, 'w') as f:
        json.dump(result, f, indent=1)
        f.write('\n')
    print('krajina $%04X-$%04X: %d sloupcu' % (start, end - 1, columns))
    print('hranice etap (bit 6): %s, konec (bit 7): %s' % (bounds, ends))
    for o in objects:
        print('  sloupce %4d-%4d: %2d radaru, %3d raket, %d jinych'
              % (o['from'], o['to'], o['radars'], o['rockets'], o['other']))
    print('starty: hra $%04X, vycvik %s, zpet $%04X' % (
        stages['game'], ' '.join('$%04X' % a for a in stages['training']), stages['wayBackStart']))
    print('-> %s' % dst)


if __name__ == '__main__':
    main()
