#!/usr/bin/env python3
"""Co je na kazetě Penetrator.

    ./tools/tapinfo.py [--basic]

Vypíše bloky TZX s časováním a kontrolním součtem; s `--basic` i řádky
BASICu zavaděče. Rozbor je v `sources/docs/tape_layout.md`.
"""
import argparse, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import penlib as L          # noqa: E402

TOKENS = {0xEA: 'REM', 0xF9: 'RANDOMIZE', 0xC0: 'USR', 0xFD: 'CLEAR', 0xEF: 'LOAD',
          0xAF: 'CODE', 0xF2: 'PAUSE', 0xF4: 'POKE', 0xDA: 'PAPER', 0xD9: 'INK',
          0xE7: 'BORDER', 0xFB: 'CLS', 0xF5: 'PRINT', 0xB0: 'VAL', 0xAA: 'SCREEN$', 0xEB: 'FOR', 0xCC: 'TO', 0xF3: 'NEXT', 0xAC: 'AT'}


def printable(data, minlen=8):
    """Úseky tisknutelného ASCII aspoň `minlen` znaků: (offset, text)."""
    out, s = [], None
    for i, c in enumerate(data + b'\0'):
        if 32 <= c < 127:
            if s is None:
                s = i
        else:
            if s is not None and i - s >= minlen:
                out.append((s, data[s:i].decode('ascii')))
            s = None
    return out


def listing(body):
    """Řádek BASICu čitelně: tokeny slovem, za číslem jeho skutečná hodnota
    z pěti bajtů za `$0E` jako `{=n}` (★ v řádku 2 se liší od vypsané),
    řídicí kódy barev jako `{..}`."""
    out, i = '', 0
    while i < len(body):
        c = body[i]
        if c == 0x0E:
            n = body[i + 1:i + 6]
            if n[0] == 0 and n[4] == 0:           # celé číslo: skutečná hodnota
                out += '{=%d}' % (n[2] | (n[3] << 8))
            i += 6
            continue
        if c in TOKENS:
            out += ' %s ' % TOKENS[c]
        elif 16 <= c <= 21:
            out += '{%02X %02X}' % (c, body[i + 1])
            i += 1
        elif c in (22, 23):
            out += '{%02X %02X %02X}' % (c, body[i + 1], body[i + 2])
            i += 2
        elif 32 <= c < 127:
            out += chr(c)
        elif c == 13:
            pass
        else:
            out += '{%02X}' % c
        i += 1
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--basic', action='store_true')
    args = ap.parse_args()
    tape = L.TAPE
    raw = open(tape, 'rb').read(10)
    print('%s: TZX %d.%02d, %d B' % (os.path.basename(tape), raw[8], raw[9],
                                     os.path.getsize(tape)))
    for n, b in enumerate(L.tzx_all_blocks(tape), 1):
        if b['id'] == 0x32:
            print('%d: $32 archivni info %s' % (n, b['info']))
            continue
        if b['id'] == 0x30:
            print('%d: $30 popis %r' % (n, b['text']))
            continue
        line = '%d: $%02X  flag $%02X  %6d B  soucet %s  pauza %d ms' % (
            n, b['id'], b['flag'], len(b['raw']), 'OK' if b['ok'] else 'nesedi', b['pause'])
        if b['timing']:
            t = b['timing']
            line += '  pilot %d T x %d, sync %d/%d, bity %d/%d T' % (
                t['pilot'], t['pilotPulses'], t['sync1'], t['sync2'], t['zero'], t['one'])
        print(line)
        if b['header']:
            h = b['header']
            print('     %s: %r  delka %d  param1 %d ($%04X)  param2 %d' % (
                h['typeName'], h['name'], h['length'], h['param1'], h['param1'], h['param2']))
    if args.basic:
        prog = L.basic_block(tape)
        print('\nBASIC na PROG $%04X, %d B:' % (L.PROG, len(prog)))
        for num, addr, body in L.basic_lines(prog):
            text = listing(body)
            if len(text) > 400:
                text = text[:120] + ' … (%d B strojoveho kodu)' % len(body)
            print('  $%04X  %4d (%d B)  %s' % (addr, num, len(body), text))
        print('\ncitelne texty:')
        for off, text in printable(prog):
            print('  $%04X  %s' % (L.PROG + off, text))
    print('\nobrazek: blok %d na $%04X (%d B); program: blok %d na $%04X-$FFFF, vstup $%04X'
          % (L.BLOCK_SCREEN, L.SCREEN, L.SCREEN_LEN, L.BLOCK_CODE, L.CODE, L.ENTRY))


if __name__ == '__main__':
    main()
