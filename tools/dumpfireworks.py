#!/usr/bin/env python3
"""Z programu na kazetě vytáhne data ohňostroje `$A550` → `data/fireworks.json`.

    ./tools/dumpfireworks.py [--dir data]

Co v souboru je (`sources/docs/disasm_notes.md` §1):

- `paths`   – úsek paměti s drahami (base64) a adresa jeho začátku; dráha je
              řada dvojic bajtů *kroky*, *příznaky* (bity 0–2 směr, 3–5
              opakování − 1, 6–7 směr posledního kroku opakování), končí
              dvojicí s nulou kroků
- `rockets` – adresy drah raket z tabulky `$AAA6` (operand `LD HL,nn` na
              `$AA9D`; tolik, kolik jich generátor s mezí z `$AA96` vybere)
- `sparks`  – adresy drah jisker z tabulky `$AAC9` (operand `LD DE,nn` na
              `$A963`; tolik, kolik jisker jeden výbuch dělá – `$A96B`)
- `start`   – odkud rakety startují: adresa videopaměti a maska bitu
              (`$AA52`, `$AA55`)
- počty raket a jisker, meze generátoru, počet kol po startu programu
  (`$8029`) a po zničení skladu (`$A132`)

Všechno se **čte z operandů instrukcí**. Úsek drah je od nejnižší adresy
v tabulkách po konec poslední dráhy. Vstupem je blok `p` kazety, bez
simulace.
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


def path_end(a):
    """Adresa za koncovou dvojicí dráhy."""
    while byte(a) != 0:
        a += 2
    return a + 2


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--dir', default=os.path.join(L.ROOT, 'data'))
    args = ap.parse_args()

    expect(0xAA95, 0x3E)             # LD A,$0A – mez generátoru pro dráhu
    expect(0xAA9D, 0x21)             # LD HL,$AAA6
    expect(0xA963, 0x11)             # LD DE,$AAC9
    expect(0xA96A, 0x06)             # LD B,$08 – jisker na výbuch
    expect(0xA96C, 0x16)             # LD D,$32 – míst na jiskry
    expect(0xA57E, 0x06)             # LD B,$08 – raket
    expect(0xA59B, 0x06)             # LD B,$32 – jisker
    expect(0xAA52, 0x21)             # LD HL,$51CF
    expect(0xAA55, 0x0E)             # LD C,$01
    expect(0xAA8A, 0x3E)             # LD A,$05 – mez generátoru pro barvu
    expect(0xAA8F, 0xC6)             # ADD A,$02
    expect(0x8029, 0x21)             # LD HL,$0064
    expect(0xA132, 0x21)             # LD HL,$03E8
    limit = byte(0xAA96)
    rockets = [word(word(0xAA9E) + 2 * i) for i in range(limit + 1)]
    per_burst = byte(0xA96B)
    sparks = [word(word(0xA964) + 2 * i) for i in range(per_burst)]
    start = min(rockets + sparks)
    end = max(path_end(a) for a in rockets + sparks)
    result = {
        'note': 'ohňostroj $A550 (tools/dumpfireworks.py)',
        'paths': {'address': start,
                  'bytes': base64.b64encode(bytes(byte(a) for a in range(start, end))).decode('ascii')},
        'rockets': rockets,
        'sparks': sparks,
        'start': {'address': word(0xAA53), 'mask': byte(0xAA56)},
        'rocketCount': byte(0xA57F),
        'sparkCount': byte(0xA59C),
        'sparkSlots': byte(0xA96D),
        'pathLimit': limit,
        'colourLimit': byte(0xAA8B),
        'colourBase': byte(0xAA90),
        'rounds': {'title': word(0x802A), 'depot': word(0xA133)},
    }
    dst = os.path.join(args.dir, 'fireworks.json')
    with open(dst, 'w') as f:
        json.dump(result, f, indent=1)
        f.write('\n')
    print('drahy    $%04X-$%04X  %d B' % (start, end - 1, end - start))
    print('rakety   %d drah, jiskry %d drah' % (len(rockets), len(sparks)))
    print('start    $%04X maska $%02X' % (result['start']['address'], result['start']['mask']))
    print('kola     %d po startu, %d po skladu' % (result['rounds']['title'], result['rounds']['depot']))
    print('-> %s' % dst)


if __name__ == '__main__':
    main()
