#!/usr/bin/env python3
"""Kde originál drží stav: které bajty programu `$8000`–`$FFFF` se za běhu mění.

    ./tools/tracestate.py

Přehraje nahrávku RZX (`tools/playrzx.py`, celá cesta tam etapami 1–5) a po
každém snímku porovná program s obrazem z kazety. Změněné adresy roztřídí
podle mapy kódu (`sources/asm/code.map`): bajt **uvnitř instrukce** je
samomodifikující se kód (stav v operandu, nebo přepsaný operační kód),
ostatní jsou proměnné a tabulky. K tomu, jestli se mění **krajina**
(`$D000`–`$EBBF`). Podklad pro rozhodnutí o stylu převodu
(`sources/docs/disasm_notes.md` §8).
"""
import os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import penlib as L       # noqa: E402
import playrzx           # noqa: E402
import matchimage        # noqa: E402


def main():
    code = L.code_image()
    base = int.from_bytes(code, 'big')
    mask = [0]
    real_draw = playrzx.Recorder.draw

    def draw(self, scr, frame, border):
        ram = bytes(self.context_ref[0].simulator.memory[L.CODE:0x10000])
        mask[0] |= int.from_bytes(ram, 'big') ^ base
        return real_draw(self, scr, frame, border)

    playrzx.Recorder.draw = draw
    rec, ctx = playrzx.play(every=0)
    changed = mask[0].to_bytes(L.CODE_LEN, 'big')
    addrs = [L.CODE + i for i, b in enumerate(changed) if b]
    cb, m64 = matchimage.code_bytes()
    in_code = [a for a in addrs if a in cb]
    data = [a for a in addrs if a not in cb]
    print('nahravka RZX, %d snimku: v $8000-$FFFF se zmenilo %d B' % (ctx.frame_count, len(addrs)))
    print('  data (promenne, tabulky, seznamy objektu): %d B v %d usecich'
          % (len(data), len(matchimage.spans(data, 4))))
    land = [a for a in data if 0xD000 <= a < 0xEBC0]
    for s, e in matchimage.spans([a for a in data if a not in set(land)], 4):
        n = sum(1 for a in data if s <= a <= e)
        print('      $%04X-$%04X  %5d B' % (s, e, n))
    flags = sum(1 for a in land if (a - 0xD000) % 3 == 0)
    print('      krajina $D000-$EBBF: %d B, z toho %d v bajtu priznaku sloupce' % (len(land), flags))
    ins = sorted({cb[a] for a in in_code})
    ops = [a for a in in_code if cb[a] == a]
    print('  kod (bajt uvnitr instrukce): %d B v %d instrukcich, z toho operacni kod %d'
          % (len(in_code), len(ins), len(ops)))
    for a in ins:
        text = L.disassemble(m64, a, a + 1)[0]
        which = [b for b in in_code if cb[b] == a]
        print('      $%04X  %-22s meni se %s' % (a, text[19:], ' '.join('$%04X' % b for b in which)))


if __name__ == '__main__':
    main()
