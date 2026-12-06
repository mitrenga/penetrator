#!/usr/bin/env python3
"""Výchozí stav hry z programu → `data/global.json`.

    ./tools/mkglobal.py [data/global.json]

Vstupem je blok `p` kazety (`penlib.code_image()`), bez simulace. Co se bere
ze startu hry `$818E` (`sources/docs/disasm_notes.md`):

- `lives` – **operand** `LD A,$05` na `$818E` → `($B780)`, počet lodí
- `stage` – operand `LD A,$31` na `$8193` → `($B781)`, etapa jako znak `'1'`
- `delay` – operand `LD HL,$0400` na `$81AD` → `($B78E)`, zdržení průchodu

Nic se neopisuje z popisů. Remake z toho bere životy a zdržení (worker,
`app/gameWorker.js`).
"""
import argparse, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import penlib as L                                                # noqa: E402

CODE = L.code_image()
LIVES, STAGE, DELAY = 0x818E, 0x8193, 0x81AD


def byte(a):
    return CODE[a - L.CODE]


def expect(a, *opcodes):
    got = tuple(byte(a + i) for i in range(len(opcodes)))
    if got != opcodes:
        raise SystemExit('$%04X: cekam %s, je %s' % (a, opcodes, got))


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('dst', nargs='?', default=os.path.join(L.ROOT, 'data', 'global.json'))
    args = ap.parse_args()
    expect(LIVES, 0x3E)              # LD A,n
    expect(LIVES + 2, 0x32, 0x80, 0xB7)
    expect(STAGE, 0x3E)
    expect(STAGE + 2, 0x32, 0x81, 0xB7)
    expect(DELAY, 0x21)              # LD HL,nn
    expect(DELAY + 3, 0x22, 0x8E, 0xB7)
    result = {
        'note': 'výchozí stav hry ze startu $818E (tools/mkglobal.py)',
        'lives': byte(LIVES + 1),
        'stage': byte(STAGE + 1) - 0x30,
        'delay': byte(DELAY + 1) | (byte(DELAY + 2) << 8),
    }
    with open(args.dst, 'w') as f:
        json.dump(result, f, indent=1, ensure_ascii=False)
        f.write('\n')
    print('lives %d, stage %d, delay $%04X -> %s'
          % (result['lives'], result['stage'], result['delay'], args.dst))


if __name__ == '__main__':
    main()
