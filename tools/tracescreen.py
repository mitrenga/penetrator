#!/usr/bin/env python3
"""Obrazovky originálu mimo hru – reference pro `tools/matchscreen.mjs`.

    ./tools/mksnapshot.sh && ./tools/tracescreen.py [--out build/ref]

Pustí originál ze snapshotu po nahrání (`build/penetrator.z80`), klávesou
projde čekání nad úvodním obrázkem a zastaví se na místech programu:

- **kreslený nápis** `$8251`: při každém vstupu do kroku `$82A3` zapíše stav
  rutiny (`HL`, `B`, `IX`) a otisk bitmapy (CRC-32 6144 B) – nápis se tak
  měří **krok po kroku**, ne jen hotový
- `$805A` – titulka hotová (nápis + dva řádky textu) → `title.scr`
- `$806D` – menu `INSTRUCTIONS` nakreslené, první vstup do smyčky → `menu.scr`
- po stisku `T` `$80E6` – výcvik → `training.scr`

Výstup: `build/ref/screens.json` (kroky nápisu) a tři `.scr` (+ `.png`).
"""
import argparse, contextlib, io, json, os, sys, zlib

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import playtrace as P   # noqa: E402
import penlib as L      # noqa: E402

LOGO, LOGO_STEP, TITLE_DONE, MENU_LOOP, TRAINING_LOOP = 0x8251, 0x82A3, 0x805A, 0x806D, 0x80E6
LOGO_RETURN = 0x8042    # za `CALL $8251`
FRAME_LIMIT = 6000


class Machine:
    def __init__(self):
        snapshot = P.Snapshot.get(L.SNAPSHOT)
        if snapshot is None:
            raise SystemExit('chybi %s (tools/mksnapshot.sh)' % L.SNAPSHOT)
        cls = P.CSimulator or P.Simulator
        self.sim = P.from_snapshot(cls, snapshot, {}, {'ay': [None] * 16},
                                   {'fast_djnz': False, 'fast_ldir': False}, None)
        self.tracer = P.Tracer(self.sim, snapshot.border, snapshot.out7ffd, snapshot.outfffd,
                               list(snapshot.ay), snapshot.outfe, True)
        self.sim.set_tracer(self.tracer)
        self.pc = snapshot.pc
        self.frame = 0
        self.keys = {}          # klávesa → poslední snímek, do kterého je držená

    def press(self, key, frames):
        self.keys[key] = self.frame + frames

    def draw(self, scr, frame, border, keyboard):
        self.frame = frame
        for i in range(8):
            keyboard[i] = 0
        for key, until in self.keys.items():
            if frame <= until:
                row, bit = P.KEYS[key]
                keyboard[P.ROWS[row]] |= 1 << bit
        return frame < FRAME_LIMIT

    def run(self, stop):
        """Běží do `stop` (aspoň jednu instrukci)."""
        with contextlib.redirect_stdout(io.StringIO()):
            self.tracer.run(self.pc, stop, 0, 0, False, self.draw, None, None, None,
                            '$', '04X', '04X')
        self.pc = self.sim.registers[24]
        if self.pc != stop:
            raise SystemExit('do $%04X se beh nedostal (snimek %d, PC $%04X)'
                             % (stop, self.frame, self.pc))

    def screen(self):
        return bytes(self.sim.memory[0x4000:0x5B00])


def save(out, name, scr):
    path = os.path.join(out, name + '.scr')
    open(path, 'wb').write(scr)
    P.write_png(path[:-4] + '.png', P.scr_to_rgb(scr), 256, 2)
    print('ulozeno %s' % path)


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--out', default=os.path.join(L.ROOT, 'build', 'ref'))
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)

    m = Machine()
    r = m.sim.registers
    m.press('SPACE', 10)                 # ★ `$8005`: čeká na libovolnou klávesu
    m.run(LOGO)
    print('napis $8251 zacina ve snimku %d' % m.frame)
    blank = m.screen()

    # the logo, step by step: the steps are counted by the data, so the run
    # knows when the routine is over without a second breakpoint
    steps = []
    mem = m.sim.memory
    ix = (mem[0x8253] | (mem[0x8254] << 8))
    total = 0
    while True:
        ix += 1
        b = mem[ix + 2]
        ix += 3
        if b == 0:
            break
        while mem[ix] != 0:
            a = mem[ix]
            count, group = 1, 1
            if a & 0x80:
                count, group = a & 0x1F, ((a >> 5) & 3) + 1
                ix += 1
            total += count * group
            ix += group
    for _ in range(total):
        m.run(LOGO_STEP)
        steps.append([(r[6] << 8) | r[7], r[2], (r[8] << 8) | r[9],
                      zlib.crc32(bytes(m.sim.memory[0x4000:0x5800]))])
    m.run(LOGO_RETURN)
    print('napis: %d kroku, hotov ve snimku %d' % (len(steps), m.frame))
    m.run(TITLE_DONE)
    save(args.out, 'title', m.screen())
    m.run(MENU_LOOP)
    print('menu ve snimku %d' % m.frame)
    save(args.out, 'menu', m.screen())
    m.press('T', 5)                      # ★ `$809F`: výcvik
    m.run(TRAINING_LOOP)
    save(args.out, 'training', m.screen())

    dst = os.path.join(args.out, 'screens.json')
    with open(dst, 'w') as f:
        json.dump({'blank': zlib.crc32(blank[:0x1800]), 'logoSteps': steps,
                   'screens': ['title', 'menu', 'training']}, f)
        f.write('\n')
    print('-> %s' % dst)


if __name__ == '__main__':
    main()
