#!/usr/bin/env python3
"""Krajina originálu krok po kroku – reference pro `tools/matchlandscape.mjs`
a `tools/matchpanel.mjs`.

    ./tools/mksnapshot.sh && ./tools/tracegame.py [--scenario NAME] [--list]

Originál se v simulátoru dovede **svým kódem a svými klávesami** až na start
lodi `$8886`: titulka, menu, `1` (hra) nebo `T` + číslo etapy (výcvik). Odtud
se hlavní smyčka `$8902` hraje **po rutinách**: nástroj volá rutiny originálu
v jejich pořadí a vynechává ty, které M2 nepřevádí (loď, střely, bomby,
letící rakety, kolize, zvuk, zpoždění):

    play   běh `$8886` → `$8902` (start lodi: panel, barvy, první kresba, loď)
    pass   `CALL $965E` (řádek nebezpečí), `CALL $9854` (krok krajiny), pak
           běh `$89C2` → `$8902` (hranice etapy, konec mise, další kolo)
    turn   běh `$8A29` → `$8902` (obrat: konec mise po zničení skladu – M4;
           tady proto, aby se dala změřit cesta zpět)

    clearFlying  po průchodu, který něco odstartoval: seznam `$B8D4` se
           vyprázdní (bajty typu na nulu) – rutiny, které by rakety odnesly,
           jsou M5 a seznam by se jinak zaplnil

Kód se nezáplatuje. Po každém kroku se uloží, co se v RAM `$4000`–`$FFFF`
změnilo.

★ Generátor `$96AF` čte celou paměť (ROM, obraz, program, zásobník) a volný
přepis ho proto nemá. Krok krajiny se volá se zastávkou na `$96E4` a **co
generátor vylosoval** se zapíše do `steps.json` (`randoms`: krok → [[mez,
výsledek]]); nástroj `match*` ta čísla převodu dodá (`randomFeed`).

Scénáře:

    game     hra jednoho hráče: cesta tam všemi pěti etapami až na konec
             krajiny, obrat, cesta zpět až na konec mise (originál sám začne
             další kolo) a 300 průchodů druhého kola
    train1…5 výcvik od etapy 1–5, 200 průchodů

Výstup do `build/trace/<scénář>/`: `init.bin` (64 KB na `$8886`),
`steps.json` (kroky), `steps.bin.gz` (změny po krocích: počet u32 a trojice
adresa u16 + bajt).
"""
import argparse, contextlib, gzip, io, json, os, re, struct, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import playtrace as P   # noqa: E402
import penlib as L      # noqa: E402

MENU_LOOP, TRAINING_LOOP, PLAY, MAINLOOP = 0x806D, 0x80E6, 0x8886, 0x8902
DANGER, SCROLL, STAGE_END, TURN = 0x965E, 0x9854, 0x89C2, 0x8A29
# ★ `$96E4`: `XOR (IY+$01)` generátoru – druhý bajt, který čte; může ležet
# v zásobníku (`sources/docs/hw_notes.md`, Náhoda)
RANDOM_XOR, STACK, FLYING = 0x96E4, 0xFFC0, 0xB8D4
SP, PC = 12, 24
FRAME_LIMIT = 200000
NONZERO = re.compile(rb'[^\x00]')


class Machine:
    """Originál v simulátoru: běh se skriptem kláves a volání rutin."""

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
        self.keys = {}

    def press(self, key, frames):
        self.keys = {key: self.frame + frames}

    def draw(self, scr, frame, border, keyboard):
        self.frame = frame
        for i in range(8):
            keyboard[i] = 0
        for key, until in self.keys.items():
            if frame <= until:
                row, bit = P.KEYS[key]
                keyboard[P.ROWS[row]] |= 1 << bit
        return frame < FRAME_LIMIT

    def run(self, stop, start=None):
        """Běží z `start` (nebo odkud minule skončil) do `stop`."""
        with contextlib.redirect_stdout(io.StringIO()):
            self.tracer.run(self.pc if start is None else start, stop, 0, 0, False, self.draw,
                            None, None, None, '$', '04X', '04X')
        self.pc = self.sim.registers[PC]
        if self.pc != stop:
            raise SystemExit('do $%04X se beh nedostal (snimek %d, PC $%04X)'
                             % (stop, self.frame, self.pc))

    def call(self, address, **registers):
        """`CALL address` z hlavní smyčky: návratová adresa `$8902` na zásobník."""
        r, mem = self.sim.registers, self.sim.memory
        for name, value in registers.items():
            r['abcdehl'.index(name) + (1 if name != 'a' else 0)] = value
        sp = (r[SP] - 2) & 0xFFFF
        mem[sp], mem[sp + 1] = MAINLOOP & 0xFF, MAINLOOP >> 8
        r[SP] = sp
        self.run(MAINLOOP, address)

    def call_watching(self, address):
        """`CALL address` se zastávkou na každém volání generátoru (`$96E4`,
        jeho druhé čtení): vrátí [[mez, výsledek]] – co generátor vylosoval.
        Volný přepis generátor originálu nemá (čte celou paměť), takže ta
        čísla dostane jako vstup. Simulátor má jen jednu zastávku, takže
        návratová adresa je `$96E4` sama: zastávka s `SP` zpátky nad
        návratovou adresou je návrat, každá jiná je volání generátoru."""
        r, mem = self.sim.registers, self.sim.memory
        top = r[SP]
        sp = (top - 2) & 0xFFFF
        mem[sp], mem[sp + 1] = RANDOM_XOR & 0xFF, RANDOM_XOR >> 8
        r[SP] = sp
        reads, pc = [], address
        while True:
            with contextlib.redirect_stdout(io.StringIO()):
                self.tracer.run(pc, RANDOM_XOR, 0, 0, False, self.draw,
                                None, None, None, '$', '04X', '04X')
            pc = r[PC]
            if pc != RANDOM_XOR:
                raise SystemExit('volani $%04X: PC $%04X' % (address, pc))
            if r[SP] == top:
                break
            # ★ `$96E4`–`$96F6`: A ^= (IY+1), pak se odčítá mez B, dokud A > B
            value = r[0] ^ mem[(((r[10] << 8) | r[11]) + 1) & 0xFFFF]
            limit = r[2]
            while value > limit and limit:
                value -= limit
            reads.append([limit, value])
        # zásobník pod SP jako po `CALL` z hlavní smyčky
        mem[sp], mem[sp + 1] = MAINLOOP & 0xFF, MAINLOOP >> 8
        self.pc = MAINLOOP
        return reads

    def ram(self):
        return bytes(self.sim.memory[0x4000:0x10000])

    def memory64(self):
        return bytes(self.sim.memory[0:0x10000])

    def byte(self, a):
        return self.sim.memory[a]

    def word(self, a):
        return self.sim.memory[a] | (self.sim.memory[a + 1] << 8)


def delta(before, after):
    """[(adresa, bajt)] změn RAM mezi dvěma obrazy `$4000`–`$FFFF`."""
    if before == after:
        return []
    n = len(before)
    x = (int.from_bytes(before, 'little') ^ int.from_bytes(after, 'little')).to_bytes(n, 'little')
    return [(0x4000 + m.start(), after[m.start()]) for m in NONZERO.finditer(x)]


def pack(changes):
    out = [struct.pack('<I', len(changes))]
    out.extend(struct.pack('<HB', a, v) for a, v in changes)
    return b''.join(out)


def to_menu(m):
    m.press('SPACE', 10)                 # ★ `$8005`: čeká na libovolnou klávesu
    m.run(MENU_LOOP)


def start_game(m):
    to_menu(m)
    m.press('1', 5)                      # ★ `$8089`: jeden hráč
    m.run(PLAY)


def start_training(stage):
    def start(m):
        to_menu(m)
        m.press('T', 5)                  # ★ `$809F`: výcvik
        m.run(TRAINING_LOOP)
        m.press(str(stage), 5)
        m.run(PLAY)
    return start


class Recorder:
    def __init__(self, m):
        self.m = m
        self.ops = []
        self.randoms = {}
        self.blob = []
        self.last = m.ram()

    def step(self, op):
        now = self.m.ram()
        self.ops.append(op)
        self.blob.append(pack(delta(self.last, now)))
        self.last = now

    def play(self):
        self.m.run(MAINLOOP, PLAY)
        self.step('play')

    def do_pass(self):
        m = self.m
        m.call(DANGER)
        if m.byte(0xB7A5) == 0:
            reads = m.call_watching(SCROLL)
            if reads:
                self.randoms[len(self.ops)] = reads
        if m.byte(0xB7A5) == 0:
            m.run(MAINLOOP, STAGE_END)
        self.step('pass')
        # ★ Odstartované rakety a výsadek jsou v seznamu `$B8D4` a hýbou jimi
        # rutiny M5, které se tu nevolají. Aby se seznam (10 záznamů) nezaplnil
        # – originál pak píše za něj –, po průchodu se vyprázdní: bajt typu
        # na nulu, jako když věc doletí. Je to zápis do stavu, ne do kódu,
        # a převod dělá totéž (`clearFlying`).
        mem = m.sim.memory
        taken = [FLYING + 1 + 8 * i for i in range(mem[FLYING]) if mem[FLYING + 1 + 8 * i]]
        if taken:
            for a in taken:
                mem[a] = 0
            self.step('clearFlying')

    def turn(self):
        self.m.run(MAINLOOP, TURN)
        self.step('turn')


def scenario_game(rec):
    m = rec.m
    rec.play()
    # cesta tam: dokud levý okraj nedojde na poslední sloupec s bitem 7
    # (konec krajiny; první takový je sloupec 64 – konec cesty zpět)
    end = max(a for a in range(0xD000, 0xEBC0, 3) if m.byte(a) & 0x80)
    while m.word(0xB76A) < end:
        rec.do_pass()
    forward = rec.ops.count('pass')
    rec.turn()
    # cesta zpět: konec mise přepne směr zpátky na 0 uvnitř průchodu
    while m.byte(0xB771) != 0:
        rec.do_pass()
    back = rec.ops.count('pass') - forward
    for _ in range(300):
        rec.do_pass()
    return 'cesta tam %d pruchodu, zpet %d, druhe kolo 300' % (forward, back)


def scenario_training(rec):
    rec.play()
    for _ in range(200):
        rec.do_pass()
    return '200 pruchodu'


SCENARIOS = {'game': (start_game, scenario_game)}
for _s in range(1, 6):
    SCENARIOS['train%d' % _s] = (start_training(_s), scenario_training)


def record(name, out_root):
    start, body = SCENARIOS[name]
    m = Machine()
    start(m)
    out = os.path.join(out_root, name)
    os.makedirs(out, exist_ok=True)
    open(os.path.join(out, 'init.bin'), 'wb').write(m.memory64())
    rec = Recorder(m)
    note = body(rec)
    with gzip.open(os.path.join(out, 'steps.bin.gz'), 'wb', compresslevel=6) as f:
        f.write(b''.join(rec.blob))
    with open(os.path.join(out, 'steps.json'), 'w') as f:
        json.dump({'scenario': name, 'entry': PLAY, 'ops': rec.ops,
                   'sp': m.sim.registers[SP], 'randoms': rec.randoms}, f)
        f.write('\n')
    print('%-7s %5d kroku (%s), generator %d× -> %s'
          % (name, len(rec.ops), note, sum(len(v) for v in rec.randoms.values()), out))


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--scenario')
    ap.add_argument('--list', action='store_true')
    ap.add_argument('--out', default=os.path.join(L.ROOT, 'build', 'trace'))
    args = ap.parse_args()
    if args.list:
        print('\n'.join(SCENARIOS))
        return
    os.makedirs(args.out, exist_ok=True)
    # obraz paměti z kazety (bez pulzů a bez CPU): proti němu se měří data
    open(os.path.join(args.out, 'tape.bin'), 'wb').write(L.memory_image())
    for name in ([args.scenario] if args.scenario else SCENARIOS):
        record(name, args.out)


if __name__ == '__main__':
    main()
