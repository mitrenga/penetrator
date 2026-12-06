#!/usr/bin/env python3
"""Snímky obrazovky **během** nahrávání kazety – co ROM opravdu ukáže.

    ./tools/traceloading.py [--out build/loading] [--fast] [--analyze]

Pustí totéž simulované nahrání jako `tools/mksnapshot.sh` (SkoolKit
`tap2sna.py`, ROM 48K, pulz po pulzu) a v každém snímku ULA se podívá na
videopaměť. Kdykoli se obraz změní, uloží ho (`.scr`, každý 25. i `.png`)
a nakonec vypíše **události**: změny borderu, textů (font ROM, obě polarity)
a kolik bajtů obrázku už ve videopaměti je.

Na tohle se ptá `MILNIKY.md` M1: co LOAD TAPE v remaku ukazuje, se neopisuje
od sourozenců, ale **ověří se snímky z nahrávání**. `--analyze` jen znovu
vyhodnotí snímky uložené minulým během.

Bez `--fast` se nahrává rychlostí pásky (fast-load=0), aby se obraz
zachytil i uprostřed bloků.
"""
import argparse, hashlib, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import penlib as B                                                # noqa: E402
RETRO = B.RETRO
sys.path.insert(0, B.SKOOLKIT)
sys.path.insert(0, RETRO)

from scr2png import scr_to_rgb, write_png                        # noqa: E402
from skoolkit import tap2sna, ROM48, read_bin_file               # noqa: E402

ROM = read_bin_file(ROM48, 16384)
FONT = {bytes(ROM[0x3D00 + 8 * i:0x3D08 + 8 * i]): chr(32 + i) for i in range(96)}
FONT[bytes(ROM[0x3D60:0x3D68])] = '©'                       # $7F = ©
BOLD = {}


def offset(row, line, col):
    return ((row >> 3) << 11) | (line << 8) | ((row & 7) << 5) | col


def cell(scr, row, col):
    return bytes(scr[offset(row, line, col)] for line in range(8))


def read_text(scr):
    """[(řádek, sloupec, text, atribut)] – souvislé úseky znaků ROM fontu."""
    out = []
    for row in range(24):
        line, start, attrs = '', None, set()
        for col in range(33):
            ch = None
            if col < 32:
                c = cell(scr, row, col)
                ch = FONT.get(c) or FONT.get(bytes(255 - b for b in c)) or BOLD.get(c)
                if ch == ' ' and not line:
                    ch = None
            if ch is not None:
                if start is None:
                    start = col
                line += ch
                attrs.add(scr[6144 + row * 32 + col])
            elif line:
                text = line.rstrip()
                if len(text) >= 3:      # kratší shody jsou kousky obrázku
                    out.append((row, start, text, sorted(attrs)))
                line, start, attrs = '', None, set()
    return out


class Recorder:
    def __init__(self, out_dir):
        self.out_dir = out_dir
        self.last = None
        self.shots = []

    @staticmethod
    def colour(border):
        """Barva borderu na konci snímku. SkoolKit předává buď číslo, nebo
        seznam změn `(T-stav, hodnota portu $FE)` během snímku."""
        if isinstance(border, list):
            return border[-1][1] & 7 if border else None
        return border

    def draw(self, scr, frame, border=None, *rest):
        digest = hashlib.sha1(bytes(scr)).digest()
        if digest != self.last:
            self.last = digest
            scr = bytes(scr)
            path = os.path.join(self.out_dir, 'load%05d' % frame)
            open(path + '.scr', 'wb').write(scr)
            if len(self.shots) % 25 == 0:
                write_png(path + '.png', scr_to_rgb(scr), 256, 2)
            self.shots.append((frame, self.colour(border), scr))
        return True


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--out', default=os.path.join(B.ROOT, 'build', 'loading'))
    ap.add_argument('--fast', action='store_true',
                    help='fast-load=1: bloky se nahrají naráz, snímky jen mezi nimi')
    ap.add_argument('--analyze', action='store_true',
                    help='nenahrávat, jen vyhodnotit uložené snímky')
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)

    if args.analyze:
        shots = []
        borders = {}
        bpath = os.path.join(args.out, 'borders.txt')
        if os.path.exists(bpath):
            borders = dict((int(a), int(b)) for a, b in
                           (line.split() for line in open(bpath)))
        for name in sorted(os.listdir(args.out)):
            if name.startswith('load') and name.endswith('.scr'):
                frame = int(name[4:9])
                shots.append((frame, borders.get(frame),
                              open(os.path.join(args.out, name), 'rb').read()))
    else:
        for name in os.listdir(args.out):
            if name.startswith('load'):
                os.remove(os.path.join(args.out, name))
        recorder = Recorder(args.out)

        class Screen:
            def draw(self, scr, frame, border=None, *rest):
                return recorder.draw(scr, frame, border)

        tap2sna.get_screen = lambda *a, **k: Screen()
        snap = os.path.join(args.out, 'penetrator_loaded.z80')
        argv = ['--screen', '--start', '0x%04X' % B.ENTRY, '-c', 'fast-load=%d' % (1 if args.fast else 0), B.TAPE, snap]
        tap2sna.main(argv)
        shots = recorder.shots
        with open(os.path.join(args.out, 'borders.txt'), 'w') as f:
            for frame, border, scr in shots:
                f.write('%d %s\n' % (frame, -1 if border is None else border))

    # události: změna textu; border (na konci snímku – při nahrávání pruhy)
    # a počet bajtů obrázku, které od začátku videopaměti už sedí, se k nim
    # jen připisují
    picture = B.loading_screen()
    last_border, previous = None, None
    run = None          # [první snímek, poslední snímek, bordery, sedí od, sedí do, text]

    def flush():
        if not run:
            return
        print('snímky %5d–%5d  (%.2f–%.2f s)  border %s  obrázku sedí %d → %d B'
              % (run[0], run[1], run[0] / 50.08, run[1] / 50.08,
                 ','.join(str(b) for b in sorted(run[2])), run[3], run[4]))
        for row, col, t, attrs in run[5]:
            visible = all((a & 7) != ((a >> 3) & 7) for a in attrs)
            print('    řádek %2d sloupec %2d  %-32s atribut %s%s'
                  % (row, col, repr(t), ' '.join('$%02X' % a for a in attrs),
                     '' if visible else '  ← inkoust = papír, NEVIDITELNÉ'))

    for frame, border, scr in shots:
        if border is None or border < 0:
            border = last_border
        last_border = border
        text = tuple((r, c, t, tuple(a)) for r, c, t, a in read_text(scr))
        done = 0
        while done < 6912 and scr[done] == picture[done]:
            done += 1
        if text != previous:
            flush()
            run = [frame, frame, {border}, done, done, text]
            previous = text
        else:
            run[1], run[4] = frame, done
            run[2].add(border)
    flush()
    print('%d snímků s jiným obrazem v %s' % (len(shots), args.out))


if __name__ == '__main__':
    main()
