#!/usr/bin/env python3
"""Z programu na kazetě vytáhne data zvuku → `data/sound.json`.

    ./tools/dumpsound.py [--dir data]

★ Zvuk originálu je beeper v blokujících smyčkách (`sources/docs/
disasm_notes.md` §6); data k němu jsou jen dvoje:

- `tunes`  – tři melodie přehrávače `$A385`: adresy z operandů vstupů
             `$A378` (`GAME  OVER`), `$A37D` (`P L A Y E R  n`) a `$A382`
             (konec mise a `BONUS POINTS`); čtveřice bajtů (šířka pulzu,
             mezera, posun střídy, počet opakování), končí nulou. Do dat jde
             úsek paměti od první po poslední s adresou začátku (`segments`)
- `noise`  – ★ šum výbuchu lodi `$A41F` **čte ROM**: 28 dvojic bajtů na
             volání (bit 3 prvního = úroveň, druhý = délka), ukazatel
             `($B97A)` začíná na `$0400` (operand `$88D3`) a za výbuch (31
             průchodů po nejvýš 4 voláních) dojde nejdál na `$1F20`. Do dat
             jde ten úsek ROM 48K (`rom.segments`) – bez něj by šum nebyl
             šum originálu

Vstupem je blok `p` kazety (`penlib.code_image()`) a ROM 48K ze SkoolKitu.
"""
import argparse, base64, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import penlib as L                                                # noqa: E402

CODE = L.code_image()
ENTRIES = (('over', 0xA378), ('player', 0xA37D), ('mission', 0xA382))
# ★ výbuch lodi: `($B7A5)` jde od `$1F` k nule, průchod volá zvuk nejvýš 4×
# a volání čte 2 × `$1C` bajtů
EXPLOSION_PASSES, CALLS, PAIRS = 0x1F, 4, 0x1C


def byte(a):
    return CODE[a - L.CODE]


def word(a):
    return byte(a) | (byte(a + 1) << 8)


def expect(a, *opcodes):
    got = tuple(byte(a + i) for i in range(len(opcodes)))
    if got != opcodes:
        raise SystemExit('$%04X: cekam %s, je %s' % (a, opcodes, got))


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--dir', default=os.path.join(L.ROOT, 'data'))
    args = ap.parse_args()

    tunes = {}
    for name, entry in ENTRIES:
        expect(entry, 0x21)                      # LD HL,melodie
        address = word(entry + 1)
        notes = 0
        while byte(address + 4 * notes):
            notes += 1
        tunes[name] = {'entry': entry, 'address': address, 'notes': notes}
    first = min(t['address'] for t in tunes.values())
    last = max(t['address'] + 4 * t['notes'] + 1 for t in tunes.values())

    expect(0x88D3, 0x21)                         # LD HL,$0400
    expect(0x88D6, 0x22, 0x7A, 0xB9)             # LD ($B97A),HL
    start = word(0x88D4)
    expect(0xA422, 0x0E, PAIRS)                  # LD C,$1C
    expect(0x8E2C, 0x3E, EXPLOSION_PASSES)       # LD A,$1F; LD ($B7A5),A
    expect(0x8E2E, 0x32, 0xA5, 0xB7)
    rom = L.rom48()
    lo, hi = start + 1, start + 2 * PAIRS * CALLS * EXPLOSION_PASSES + 1

    result = {
        'note': 'data zvuku: melodie prehravace $A385 a usek ROM 48K, ktery cte sum vybuchu lodi $A41F '
                '(tools/dumpsound.py)',
        'clock': 3500000,
        'tunes': tunes,
        'noise': {'start': start, 'pairs': PAIRS},
        'segments': [{'address': first,
                      'bytes': base64.b64encode(bytes(byte(a) for a in range(first, last))).decode('ascii')}],
        'rom': {'note': 'usek ROM 48K, ktery sum vybuchu lodi cte jako dvojice uroven / delka',
                'segments': [{'address': lo, 'bytes': base64.b64encode(rom[lo:hi]).decode('ascii')}]},
    }
    path = os.path.join(args.dir, 'sound.json')
    with open(path, 'w') as f:
        json.dump(result, f, indent=1)
        f.write('\n')
    print('%s: %d B' % (path, os.path.getsize(path)))
    for name, _ in ENTRIES:
        t = tunes[name]
        print('melodie %-8s $%04X, %3d not' % (name, t['address'], t['notes']))
    print('usek melodii $%04X-$%04X (%d B); ROM pro sum $%04X-$%04X (%d B)'
          % (first, last - 1, last - first, lo, hi - 1, hi - lo))


if __name__ == '__main__':
    main()
