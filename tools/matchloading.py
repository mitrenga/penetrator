#!/usr/bin/env python3
"""Úvodní obrázek: kazeta × uložený soubor × videopaměť po nahrání.

    ./tools/matchloading.py [--write]

Obrázek je na kazetě v bloku `s` jako **holých 6912 B videopaměti**
(`LOAD "s"CODE 16384`), nahrává se rovnou na obrazovku
(`sources/docs/tape_layout.md`). `--write` ho uloží jako
`sources/media/screens/loading_screen.scr` + `.png`. Kontroly:

1. uložený `.scr` proti bloku `s` z kazety (6912 B),
2. blok `s` proti videopaměti **simulovaného nahrání** pulz po pulzu na
   vstupu `$8000` (`build/penetrator.z80`) mimo 17 buněk řádku 23, přes
   které ROM před blokem `p` tiskne hlášení `Bytes: p` (6759 B),
3. těch 17 buněk (136 B bitmapy + 17 atributů) proti hlášení složenému
   z fontu ROM s atributem `$09` (`penlib.loaded_screen()`),
4. blok `s` proti videopaměti **snapshotu nahrávky RZX** (jiný emulátor,
   čekání na klávesu nad obrázkem) mimo tytéž buňky, a ty buňky proti
   témuž hlášení.
"""
import argparse, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import penlib as L   # noqa: E402
sys.path.insert(0, L.RETRO)
from scr2png import scr_to_rgb, write_png   # noqa: E402

SCR = os.path.join(L.ROOT, 'sources', 'media', 'screens', 'loading_screen.scr')


def message_cells():
    out = set()
    for col in range(len(L.load_message())):
        out.update(L.screen_cells(L.LOAD_MESSAGE_ROW, col))
        out.add(6144 + L.LOAD_MESSAGE_ROW * 32 + col)
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--write', action='store_true')
    args = ap.parse_args()
    pic = L.loading_screen()
    if args.write:
        os.makedirs(os.path.dirname(SCR), exist_ok=True)
        open(SCR, 'wb').write(pic)
        write_png(SCR[:-4] + '.png', scr_to_rgb(pic), 256, 2)
        print('zapsano %s + .png' % SCR)
    checks = fails = 0

    def report(name, a, b, cells):
        nonlocal checks, fails
        d = [i for i in cells if a[i] != b[i]]
        checks += len(cells)
        fails += len(d)
        print('%-66s %5d kontrol, %d rozdilu' % (name, len(cells), len(d)))

    everything = range(L.SCREEN_LEN)
    msg = sorted(message_cells())
    rest = [i for i in everything if i not in set(msg)]
    loaded = L.loaded_screen()
    if os.path.exists(SCR):
        report('1. loading_screen.scr x blok s', open(SCR, 'rb').read(), pic, everything)
    else:
        print('1. chybi %s (--write)' % SCR)
    if not os.path.exists(L.SNAPSHOT):
        sys.exit('chybi %s - spust tools/mksnapshot.sh' % L.SNAPSHOT)
    video = L.ram()[:L.SCREEN_LEN]
    report('2. blok s x videopamet po nahrani mimo hlaseni ROM', pic, video, rest)
    report('3. hlaseni %r fontem ROM x videopamet po nahrani' % L.load_message(), loaded, video, msg)
    print('    v bunkach hlaseni se obrazek od videopameti lisi v %d z %d B'
          % (sum(1 for i in msg if pic[i] != video[i]), len(msg)))
    if os.path.exists(L.RZX):
        import matchimage
        ext, data = L.rzx_snapshot()
        ram, info = matchimage.snapshot_ram(data, ext)
        report('4. blok s x videopamet snapshotu RZX mimo hlaseni ROM', pic, ram, rest)
        report('4. hlaseni fontem ROM x videopamet snapshotu RZX', loaded, ram, msg)
    else:
        print('4. chybi %s' % L.RZX)
    print('\nmatchloading: %d kontrol, %d rozdilu' % (checks, fails))
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
