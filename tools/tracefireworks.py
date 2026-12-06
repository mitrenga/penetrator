#!/usr/bin/env python3
"""Ohňostroj originálu `$A550` kolo po kole – reference pro `tools/matchfireworks.mjs`.

    ./tools/mksnapshot.sh && ./tools/tracefireworks.py [--scenario NAME] [--list]

Originál běží ze snapshotu po nahrání vlastním kódem až na vstup `$A550`
(první ohňostroj, před titulkou) a odtud **sám, bez záplat kódu**. Nástroj se
jen dívá (funkce volaná před každou instrukcí):

    $A57A  začátek kola → stav po kole před ním: videopaměť 6912 B a stav
           raket a jisker `$A5DF`–`$A806` (552 B), čas v T-stavech
    $A5CA  konec ohňostroje (`RET`) → stav po posledním kole
    $ABB5  generátor: mez (`A`); `$AA9A` / `$AA8F` (návraty): co vylosoval –
           převod generátor originálu nemá (čte ROM přes ukazatel a `DE`
           volajícího) a čísla dostane jako vstup

Scénáře – liší se jen **vstupem rutiny** (počet kol v `HL`) a **daty**
generátoru `$ABB2`–`$ABB4`:

    title    jak ho originál pouští před titulkou: 100 kol
    depot    1000 kol jako po zničení skladu (`$A132`)
    seed1…3  1000 kol s jiným stavem generátoru

Výstup do `build/trace/fw-<scénář>/`: `rounds.bin` (kolo = 6912 + 552 B)
a `info.json` (počet kol, čísla generátoru po kolech, T-stavy kol). Na konci
pokrytí kódu ohňostroje.
"""
import argparse, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import penlib as L      # noqa: E402
import tracegame as G   # noqa: E402

FIREWORKS, ROUND, DONE = 0xA550, 0xA57A, 0xA5CA
RANDOM, RANDOM_RETURNS = 0xABB5, (0xAA9A, 0xAA8F)
STATE, STATE_END = 0xA5DF, 0xA807
SEED = 0xABB2
CODE_END = 0xABE8
WATCH = {ROUND, DONE, RANDOM} | set(RANDOM_RETURNS)

SCENARIOS = {
    'title': (None, None),
    'depot': (1000, None),
    'seed1': (1000, (0x5A, 0x11, 0x07)),
    'seed2': (1000, (0xC3, 0xF0, 0x1E)),
    'seed3': (1000, (0x01, 0x80, 0x33)),
}


class Observer:
    def __init__(self, memory, registers):
        self.mem, self.r = memory, registers
        self.rounds = bytearray()
        self.count = 0
        self.randoms, self.pending, self.limit = [], [], None
        self.clocks = []
        self.started = False
        self.done = False

    def keep(self):
        self.rounds += bytes(self.mem[0x4000:0x5B00]) + bytes(self.mem[STATE:STATE_END])
        self.randoms.append(self.pending)
        self.pending = []
        self.clocks.append(self.r[25])
        self.count += 1

    def __call__(self, pc):
        if pc not in WATCH or self.done:
            return
        if pc == RANDOM:
            self.limit = self.r[0]
        elif pc in RANDOM_RETURNS:
            self.pending.append([self.limit, self.r[0]])
        elif pc == ROUND:
            if self.started:
                self.keep()
            else:
                self.started = True
                self.clocks.append(self.r[25])
        elif pc == DONE:
            self.keep()
            self.done = True


def code_addresses():
    """Adresy instrukcí ohňostroje z disassembly (bloky `c`)."""
    path = os.path.join(L.ROOT, 'sources', 'asm', 'penetrator.skool')
    result, kind = [], None
    for line in open(path):
        m = re.match(r'^([a-z* ])\$([0-9A-F]{4}) ', line)
        if not m:
            continue
        if m.group(1) not in ' *':
            kind = m.group(1)
        a = int(m.group(2), 16)
        if kind == 'c' and FIREWORKS <= a < CODE_END:
            result.append(a)
    return result


def record(name, out_root):
    rounds, seed = SCENARIOS[name]
    m = G.Machine()
    m.press('SPACE', 10)                 # ★ `$8005`: čeká na libovolnou klávesu
    m.run(FIREWORKS)
    sim, tracer = m.sim, m.tracer
    r, mem = sim.registers, sim.memory
    if rounds is not None:
        r[6], r[7] = rounds >> 8, rounds & 0xFF
    if seed is not None:
        for i, value in enumerate(seed):
            mem[SEED + i] = value
    entry = (r[6] << 8) | r[7]
    keyboard = [0] * 8
    tracer.keyboard = keyboard
    executed = set()
    obs = Observer(mem, r)
    first = [None]

    def draw(scr, frame, border, kb):
        if first[0] is None:
            first[0] = frame
        return not obs.done and frame - first[0] < 20000

    sim.trace(m.pc, 0x10000, 0, 0, False, draw, executed, keyboard, obs, lambda pc, i, t0: None)
    if not obs.done:
        raise SystemExit('%s: ohnostroj neskoncil (%d kol)' % (name, obs.count))
    out = os.path.join(out_root, 'fw-' + name)
    os.makedirs(out, exist_ok=True)
    open(os.path.join(out, 'rounds.bin'), 'wb').write(obs.rounds)
    lengths = [b - a for a, b in zip(obs.clocks, obs.clocks[1:])]
    with open(os.path.join(out, 'info.json'), 'w') as f:
        json.dump({'entry': entry, 'rounds': obs.count, 'randoms': obs.randoms,
                   'tstates': lengths}, f)
        f.write('\n')
    total = sum(lengths)
    print('%-6s HL %4d: %4d kol, %4d losu, %d T (%.1f s), kolo %d-%d T, prumer %d T = %.2f ms'
          % (name, entry, obs.count, sum(len(x) for x in obs.randoms), total, total / 3500000.0,
             min(lengths), max(lengths), total // len(lengths), total / len(lengths) / 3500.0))
    return executed


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--scenario', action='append')
    ap.add_argument('--list', action='store_true')
    ap.add_argument('--out', default=os.path.join(L.ROOT, 'build', 'trace'))
    args = ap.parse_args()
    if args.list:
        print('\n'.join(SCENARIOS))
        return
    executed = set()
    for name in args.scenario or SCENARIOS:
        executed |= record(name, args.out)
    code = code_addresses()
    missed = [a for a in code if a not in executed]
    print('pokryti kodu ohnostroje: %d z %d instrukci' % (len(code) - len(missed), len(code)))
    if missed:
        print('  neprobehlo: ' + ' '.join('$%04X' % a for a in missed))


if __name__ == '__main__':
    main()
