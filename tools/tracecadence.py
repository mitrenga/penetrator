#!/usr/bin/env python3
"""Kadence hlavní smyčky: kolik T-stavů trvá jeden průchod.

    ./tools/tracecadence.py [--passes N] [--script "..."] [--cmio] [--list]

★ Penetrator běží **celou dobu se zakázaným přerušením** (`DI` na `$8000`,
žádné `EI` v programu; `sources/docs/hw_notes.md`) a hlavní smyčka `$8902`
na snímek nečeká: tempo dává jen délka kódu a zpožďovací smyčka `$8228`
s počtem z `($B77A)`. Tenhle nástroj dovede hru skriptem kláves (jako
`playtrace.py`) na první průchod `$8902` a změří N průchodů v T-stavech.

`--cmio` počítá se spornou pamětí a I/O (SkoolKit CCMIOSimulator) – program
leží nad `$8000`, ale kreslí do videopaměti a čte ji při kolizích, takže
skutečné tempo originálu je jen s `--cmio`. `--list` vypíše každý průchod.
Výchozí skript: klávesa na titulce, `1` v menu = jeden hráč, bez kláves ve
hře. `--demo` nechá menu vypršet do ukázkové hry (záznam kláves `$F000`).
"""
import argparse, collections, contextlib, io, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import playtrace as P   # noqa: E402
import penlib as L      # noqa: E402

MAINLOOP = 0x8902
GAME = '20:30:SPACE,1600:1610:1'
DEMO = '20:30:SPACE'


def measure(script, passes, cmio=False, loop=MAINLOOP, on_pass=None):
    """[(T-stav vstupu do průchodu, snímek)] pro `passes` + 1 vstupů."""
    snapshot = P.Snapshot.get(L.SNAPSHOT)
    if cmio:
        from skoolkit.ccmiosimulator import CCMIOSimulator
        cls = CCMIOSimulator
    else:
        cls = P.CSimulator or P.Simulator
    sim = P.from_snapshot(cls, snapshot, {}, {'ay': [None] * 16},
                          {'fast_djnz': False, 'fast_ldir': False}, None)
    tracer = P.Tracer(sim, snapshot.border, snapshot.out7ffd, snapshot.outfffd,
                      list(snapshot.ay), snapshot.outfe, True)
    sim.set_tracer(tracer)
    script = P.parse_script(script)
    now = [0]

    def draw(scr, frame, border, keyboard):
        now[0] = frame
        for i in range(8):
            keyboard[i] = 0
        for a, b, key in script:
            if a <= frame < b:
                row, bit = P.KEYS[key]
                keyboard[P.ROWS[row]] |= 1 << bit
        return True

    r = sim.registers
    times = []
    pc = snapshot.pc
    for _ in range(passes + 1):
        with contextlib.redirect_stdout(io.StringIO()):
            tracer.run(pc, loop, 0, 0, False, draw, None, None, None, '$', '04X', '04X')
        pc = r[24]
        times.append((r[25], now[0]))
        if on_pass:
            on_pass(sim, len(times) - 1)
    return times, sim


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--passes', type=int, default=1000)
    ap.add_argument('--script', default=None)
    ap.add_argument('--demo', action='store_true')
    ap.add_argument('--cmio', action='store_true')
    ap.add_argument('--loop', default='0x%04X' % MAINLOOP)
    ap.add_argument('--list', action='store_true')
    args = ap.parse_args()
    script = args.script if args.script is not None else (DEMO if args.demo else GAME)
    state = []

    def on_pass(sim, n):
        m = sim.memory
        state.append((m[0xB7A5], m[0xB77A] | (m[0xB77B] << 8), m[0xB7A3]))

    times, sim = measure(script, args.passes, args.cmio, int(args.loop, 0), on_pass)
    frame_t = L.FRAME_T
    d = [b[0] - a[0] for a, b in zip(times, times[1:])]
    print('prvni vstup do $%04X: T %d = snimek %d' % (int(args.loop, 0), times[0][0], times[0][1]))
    if args.list:
        for i, x in enumerate(d):
            print('%5d  snimek %5d  %7d T = %.3f snimku  ($B7A5) $%02X  ($B77A) $%04X  klavesy $%02X'
                  % (i, times[i][1], x, x / frame_t, *state[i]))
    print('%d pruchodu%s: min %d T, max %d T, prumer %.0f T = %.3f snimku = %.2f ms'
          % (len(d), ' (CMIO)' if args.cmio else '', min(d), max(d), sum(d) / len(d),
             sum(d) / len(d) / frame_t, sum(d) / len(d) / 3500))
    # zvlášť průchody, kdy loď letí (($B7A5) = 0), a kdy vybuchuje
    for name, sel in (('let', lambda s: s[0] == 0), ('vybuch lodi', lambda s: s[0] != 0)):
        x = [v for v, s in zip(d, state) if sel(s)]
        if x:
            print('  %-12s %5d pruchodu: min %d, max %d, prumer %.0f T = %.2f ms'
                  % (name, len(x), min(x), max(x), sum(x) / len(x), sum(x) / len(x) / 3500))
    c = collections.Counter(round(x / frame_t, 1) for x in d)
    print('  rozlozeni (snimky): ' + ', '.join('%.1f×%d' % kv for kv in sorted(c.items())))


if __name__ == '__main__':
    main()
