#!/usr/bin/env python3
"""Celé partie originálu průchod po průchodu – reference pro `tools/matchrules.mjs`.

    ./tools/mksnapshot.sh && ./tools/tracerules.py [--scenario NAME] [--list] [--jobs N]

Na rozdíl od `tracephysics.py` tu originál **běží sám**: jeho hlavní smyčka
`$8902` se nevolá po rutinách, ale program běží od menu dál vlastním kódem –
se zvukem `$A499`, letem raket `$9497`, zdržením, obrazovkami `P L A Y E R  n`
a `BONUS POINTS`, ohňostrojem i melodiemi. **Kód se nezáplatuje.** Nástroj se
jen **dívá**: simulátor volá funkci před každou instrukcí a ta podle `PC`
zapisuje, co se v RAM `$4000`–`$FFFF` změnilo:

    $8902  začátek průchodu hlavní smyčky  → krok `pass` (první po startu
           lodi `start`)
    $8154  loď ztracena, hra opustila smyčku (`$9F46` → `RET`) → krok `pass`
           s výsledkem `lost` / `over`
    $A107  sklad zničen, body přičtené (`$A0F7`) → krok `pass` / `depot`
    $8A26  konec mise před melodií (`$8A07`) → krok `pass` / `mission`
    $8883  obrazovka `P L A Y E R  n` hotová → krok `player`
    $A22C  obrazovka `BONUS POINTS` hotová → krok `bonus`
    $83F3  `GAME  OVER` napsané → krok `over`, konec záznamu

    $895F  klávesy průchodu: bity 7–3 `($B7A3)` hned po `$8BB6`
    $96E4  generátor `$96AF`: co vylosoval (mez, výsledek) – převod generátor
           originálu nemá (čte celou paměť) a čísla dostane jako vstup

K tomu časy v T-stavech: jak dlouho stojí obrazovka `PLAYER n`, blikání,
ohňostroj, melodie, zdržení po startu lodi (`times` – podle nich čeká worker),
a u blikání po skladu barva rámečku každého kola a atributy, které po sobě
nechalo kolo před ním (`blinks`).

**Nahrávka RZX** (`rzx`): `sources/rzx/penetrator.rzx`, partie člověka
etapami 1–5 až po zničení skladu a `BONUS POINTS`. Přehrává ji SkoolKit
(`exec_frame`: každý snímek přesně tolik instrukcí, kolik zaznamenal
emulátor, čtení portů ze záznamu) a dívá se stejná funkce.

**Skripty** (klávesy dává pilot z `tracephysics.py` – čte krajinu z paměti
originálu; nastavuje se mu klávesnice na začátku průchodu):

    game1…3  hra jednoho hráče z menu (`1`) až po `GAME  OVER`
    train1…5 výcvik od etapy 1–5, 1 500 průchodů (lodě bez omezení)
    back     výcvik 5: sklad → `BONUS POINTS` → cesta zpět; start od dalších
             kontrolních bodů **záplatou dat** (ne kódu): zápis kontrolního
             bodu a etapy do záznamu hráče a `($B7A5)` = 1 – loď v příštím
             průchodu „dovybuchne“ a originál ji sám postaví na nové místo
             (krok `inject`: převod si stav vezme z paměti originálu)
             → konec mise → druhé kolo
    stages   hra z menu, která projde všech pět etap **záplatou dat**: skóre
             těsně pod 10 000 (loď navíc), pak po 350 průchodech kontrolní
             bod další etapy s nebezpečím 70 (` RED ALERT `) a čtyři lodě
             navíc; od 5. etapy bez záplat až po `GAME  OVER`
    bonus105, bonus120
             výcvik 5 s počítadlem skladů `($B779)` nastaveným do dat na 105
             a 120: číslo bonusu nad 99 (desítky nula se vynechají i za
             stovkami)
    rounds   konce misí za sebou (záplata dat: cesta zpět kousek před koncem
             krajiny): zdržení `$0400` → 0, potom přírůstek nebezpečí
             1 → `$20` a jeho strop

Výstup do `build/trace/rules-<scénář>/` (`init.bin`, `steps.json`,
`steps.bin.gz` jako `tracegame.py`) a `build/coverage/rules.map` –
provedené adresy; na konci výpis pokrytí kódu letu `$9497`–`$965D`.
"""
import argparse, gzip, json, multiprocessing, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import tracegame as G        # noqa: E402
import tracephysics as F     # noqa: E402
import penlib as L           # noqa: E402

P = G.P
MAINLOOP, PLAY = G.MAINLOOP, G.PLAY
GAME_ONE, GAME_TWO, TRAINING_PLAY, TITLE = 0x8142, 0x813F, 0x8134, 0x800E
AFTER_KEYS, RANDOM_XOR = 0x895F, G.RANDOM_XOR
LOST, DEPOT, MISSION = 0x8154, 0xA107, 0x8A26
PLAYER, BONUS, OVER, AFTER_OVER = 0x8883, 0xA22C, 0x83F3, 0x83F6
# časy: (jméno, od, do)
SPANS = (('playerTune', 0x8883, 0x8886), ('firstDraw', 0x88E5, 0x88E8), ('shipDelay', 0x88FC, 0x8902),
         ('blink', 0xA107, 0xA12F), ('fireworks', 0xA135, 0xA138), ('bonusDraw', 0xA138, 0xA22C),
         ('bonusTune', 0xA22C, 0xA22F), ('missionTune', 0x8A26, 0x8A29), ('turnDelay', 0x8A29, 0x8A2F),
         ('overTune', 0x83F3, 0x83F6))
BLINK_TURN, BLINK_END = 0xA10C, 0xA12F
V_LIVES, V_STAGE, V_CHECKPOINT, V_DANGER0, V_BACK = 0xB76C, 0xB76D, 0xB76E, 0xB770, 0xB771
V_DELAY, V_STEP, V_DEMO, V_KEYS, V_EXPLOSION = 0xB77A, 0xB77C, 0xB77D, 0xB7A3, 0xB7A5
LANDSCAPE, FLYING = 0xD000, 0xB8D4
FRAME_T = 69888
# kód letu: [od, do)
COVERED = ((0x9497, 0x965E),)

WATCH = {MAINLOOP, AFTER_KEYS, RANDOM_XOR, LOST, DEPOT, MISSION, PLAYER, BONUS, OVER, AFTER_OVER,
         BLINK_TURN, TITLE, GAME_TWO}
for _n, _a, _b in SPANS:
    WATCH.add(_a)
    WATCH.add(_b)


class Observer:
    """Co se zapisuje, když originál projde sledovanou adresou."""

    def __init__(self, memory, registers, clock, pilot=None, keyboard=None, limit=0, script=None):
        self.mem, self.r, self.clock = memory, registers, clock
        self.pilot, self.keyboard = pilot, keyboard
        self.limit, self.script = limit, script
        self.ops, self.keys, self.randoms, self.outcomes, self.at = [], {}, {}, {}, []
        self.blob = []
        self.last = None
        self.fresh = True
        self.pending_keys, self.pending_randoms = 0, []
        self.before = None
        self.done = False
        self.passes = 0
        self.opened = {}
        self.times = {}
        self.blink = []
        self.blinks = []
        self.count = {'lost': 0, 'over': 0, 'depot': 0, 'mission': 0, 'stage': 0, 'launched': 0,
                      'released': 0, 'flying': 0, 'shotDown': 0}
        self.flying = [0] * 10

    def ram(self):
        return bytes(self.mem[0x4000:0x10000])

    def begin(self):
        self.last = self.ram()
        self.before = self.state()

    def state(self):
        m = self.mem
        return (m[V_LIVES], m[V_STAGE], m[V_BACK], m[V_EXPLOSION])

    def step(self, op, outcome=None):
        now = self.ram()
        index = len(self.ops)
        self.ops.append(op)
        self.at.append(self.clock())
        self.blob.append(G.pack(G.delta(self.last, now)))
        self.last = now
        if op == 'pass':
            self.keys[index] = self.pending_keys
            self.outcomes[index] = outcome
            self.passes += 1
            if outcome in self.count:
                self.count[outcome] += 1
        if self.pending_randoms:
            self.randoms[index] = self.pending_randoms
        self.pending_keys, self.pending_randoms = 0, []
        self.before = self.state()
        # co letí: starty raket (typ 1) a výsadku (typ 5), nejvíc naráz
        m = self.mem
        flying = [m[FLYING + 1 + 8 * i] for i in range(10)]
        for was, now_type in zip(self.flying, flying):
            if now_type and not was:
                self.count['released' if now_type == 5 else 'launched'] += 1
        self.flying = flying
        self.count['flying'] = max(self.count['flying'], sum(1 for t in flying if t))

    def inject(self):
        """Zápis do stavu originálu mimo průchod (záplata dat)."""
        self.step('inject')

    def __call__(self, pc):
        if pc not in WATCH:
            return
        m, r = self.mem, self.r
        if self.last is None or self.done:
            return
        if pc == RANDOM_XOR:
            if m[V_DEMO] == 0:
                # ★ `$96E4`–`$96F6`: A ^= (IY+1), pak se odčítá mez B, dokud A > B
                value = r[0] ^ m[(((r[10] << 8) | r[11]) + 1) & 0xFFFF]
                limit = r[2]
                while value > limit and limit:
                    value -= limit
                self.pending_randoms.append([limit, value])
            return
        if pc == AFTER_KEYS:
            self.pending_keys = m[V_KEYS] & 0xF8
            return
        now = self.clock()
        for name, start, stop in SPANS:
            if pc == stop and name in self.opened:
                self.times.setdefault(name, []).append(now - self.opened.pop(name))
            if pc == start:
                self.opened[name] = now
        if pc == BLINK_TURN:
            self.blink.append(now)
        if pc == BLINK_TURN or pc == BLINK_END:
            # ★ barva kola, které začíná (`B`; -1 = konec), a atributy, jak je
            # nechalo kolo před ním: první bajt a jestli jsou všechny stejné
            attributes = bytes(m[0x5800:0x5B00])
            self.blinks.append([r[2] if pc == BLINK_TURN else -1, attributes[0],
                                int(len(set(attributes)) == 1)])
        if pc == MAINLOOP:
            if self.fresh:
                self.fresh = False
                self.step('start')
            else:
                lives, stage, back, explosion = self.before
                outcome = 'pass'
                if explosion == 1:
                    outcome = 'lost'            # výcvik: etapa znovu
                elif m[V_STAGE] != stage:
                    outcome = 'stage'
                self.step('pass', outcome)
            if self.script:
                self.script(self)
            if self.limit and self.passes >= self.limit:
                self.done = True
            if self.pilot and not self.done:
                raw = self.pilot.keys()
                for i in range(8):
                    self.keyboard[i] = 0
                for bit, key in F.KEY_OF:
                    if raw & bit:
                        row, b = P.KEYS[key]
                        self.keyboard[P.ROWS[row]] |= 1 << b
        elif pc == LOST:
            self.step('pass', 'over' if m[V_LIVES] == 0 else 'lost')
            self.fresh = True
        elif pc == DEPOT:
            self.step('pass', 'depot')
            self.fresh = True
        elif pc == MISSION:
            self.step('pass', 'mission')
            self.fresh = True
        elif pc == PLAYER:
            self.step('player')
            self.fresh = True
        elif pc == BONUS:
            self.step('bonus')
            self.fresh = True
        elif pc == OVER:
            self.step('over')
        elif pc == AFTER_OVER or pc == TITLE:
            self.done = True
        elif pc == GAME_TWO:
            raise SystemExit('hra dvou hracu se nemeri')


def summary(name, obs):
    c = obs.count
    times = {k: v for k, v in obs.times.items()}
    turns = [b - a for a, b in zip(obs.blink, obs.blink[1:]) if b - a < 40000]
    if turns:
        times['blinkTurn'] = sorted(set(turns))
    return ('%-7s %5d kroku, %5d pruchodu; ztrat lodi %d, konec hry %d, etap %d, sklad %d, mise %d; '
            'rakety odstartovane %d, vysadek %d, nejvic naraz leti %d; generator %d×'
            % (name, len(obs.ops), obs.passes, c['lost'], c['over'], c['stage'], c['depot'], c['mission'],
               c['launched'], c['released'], c['flying'], sum(len(v) for v in obs.randoms.values()))), times


def save(name, out_root, init, obs, executed, extra=None, prefix='rules-'):
    out = os.path.join(out_root, prefix + name)
    os.makedirs(out, exist_ok=True)
    open(os.path.join(out, 'init.bin'), 'wb').write(init)
    with gzip.open(os.path.join(out, 'steps.bin.gz'), 'wb', compresslevel=6) as f:
        f.write(b''.join(obs.blob))
    line, times = summary(name, obs)
    info = {'scenario': name, 'ops': obs.ops, 'keys': obs.keys, 'randoms': obs.randoms,
            'outcomes': obs.outcomes, 'at': obs.at, 'times': times, 'count': obs.count,
            'blinks': obs.blinks}
    info.update(extra or {})
    with open(os.path.join(out, 'steps.json'), 'w') as f:
        json.dump(info, f)
        f.write('\n')
    return line, times, sorted(executed)


# ---------------------------------------------------------------------------
# Skripty: originál běží sám, klávesy dává pilot
# ---------------------------------------------------------------------------

def run_free(name, out_root, start, training, pilot, limit=0, script=None, frames=400000,
             observer=None, pilot_class=None, prefix='rules-', extra=None):
    """`start(m)` dovede originál menu na start hry; odtud běží sám.
    `observer`, `pilot_class`, `prefix`, `extra`: pro `tools/traceentities.py`."""
    m = F.Machine()
    start(m)
    sim, tracer = m.sim, m.tracer
    registers, memory = sim.registers, sim.memory
    keyboard = [0] * 8
    tracer.keyboard = keyboard
    executed = set()
    obs = (observer or Observer)(memory, registers, lambda: registers[25],
                                 (pilot_class or Pilot)(m, **pilot), keyboard, limit, script)
    obs.begin()
    init = m.memory64()
    first = [None]

    def draw(scr, frame, border, kb):
        if first[0] is None:
            first[0] = frame
        return not obs.done and frame - first[0] < frames

    sim.trace(m.pc, 0x10000, 0, 0, False, draw, executed, keyboard, obs, lambda pc, i, t0: None)
    if not obs.done:
        raise SystemExit('%s: beh neskoncil (%d pruchodu)' % (name, obs.passes))
    info = {'training': training, 'entry': m.pc}
    info.update(extra(obs) if extra else {})
    return save(name, out_root, init, obs, executed, info, prefix)


class Pilot(F.Pilot):
    pass


def to_game(m):
    G.to_menu(m)
    m.press('1', 5)                      # ★ `$8089`: jeden hráč
    m.run(GAME_ONE)


def to_training(stage):
    def start(m):
        G.to_menu(m)
        m.press('T', 5)                  # ★ `$809F`: výcvik
        m.run(G.TRAINING_LOOP)
        m.press(str(stage), 5)
        m.run(TRAINING_PLAY)
    return start


def poke_restart(obs, column, stage, back, delay=None, step=None, danger=0, lives=0):
    """Záplata dat: kontrolní bod, etapa a směr do záznamu hráče a poslední
    snímek výbuchu lodi – originál loď v příštím průchodu sám postaví tam."""
    m = obs.mem
    address = LANDSCAPE + 3 * column
    m[V_CHECKPOINT], m[V_CHECKPOINT + 1] = address & 0xFF, address >> 8
    m[V_STAGE] = 0x30 + stage
    m[V_BACK] = back
    m[V_DANGER0] = danger
    m[V_EXPLOSION] = 1
    m[V_LIVES] += lives
    if delay is not None:
        m[V_DELAY], m[V_DELAY + 1] = delay & 0xFF, delay >> 8
    if step is not None:
        m[V_STEP] = step
    obs.inject()


def script_back():
    """Sklad → cesta zpět po úsecích od kontrolních bodů → konec mise → druhé kolo."""
    # (sloupec, etapa, průchodů): kousek před hranicí etapy (bit 6 ve sloupcích
    # 1551, 1039, 527) – přechod hranice cestou zpět – a od kontrolního bodu
    # za ní, jak ho tam originál sám nastaví
    plan = [(1551 + 45, 4, 300), (1550, 3, 500), (1039 + 45, 3, 300), (1038, 2, 500),
            (527 + 45, 2, 300), (526, 1, 400), (None, 1, 6000)]
    state = {'phase': 'there', 'left': 0}

    def script(obs):
        if state['phase'] == 'there':
            if obs.count['depot']:
                state['phase'], state['left'] = 'back', 700
            elif obs.passes > 9000:
                raise SystemExit('back: sklad nezasazen')
        elif state['phase'] == 'back':
            if obs.count['mission']:
                state['phase'], state['left'] = 'round', 150
                return
            state['left'] -= 1
            if state['left'] == 0 and plan:
                column, stage, state['left'] = plan.pop(0)
                if column is None:
                    column = F.flat_column(F_MACHINE[0], 500, 110)
                poke_restart(obs, column, stage, 1)
            elif state['left'] == 0:
                raise SystemExit('back: cesta zpet neskoncila')
        else:
            state['left'] -= 1
            if state['left'] == 0:
                obs.done = True
    return script


def script_bonus(depots):
    """Sklad s počítadlem skladů `($B779)` nastaveným do dat: číslo bonusu
    nad 99 (★ desítky se vynechají, když jsou nula, i za stovkami)."""
    state = {'left': 0}

    def script(obs):
        if obs.passes == 5:
            obs.mem[0xB779] = depots
            obs.inject()
        if obs.count['depot']:
            state['left'] += 1
            if state['left'] == 20:
                obs.done = True
        elif obs.passes > 9000:
            raise SystemExit('bonus: sklad nezasazen')
    return script


F_MACHINE = [None]


def script_stages():
    """Hra přes všech pět etap: kontrolní body záplatou dat."""
    plan = [(528, 2), (1040, 3), (1552, 4), (2064, 5)]
    state = {'left': 30, 'score': False}

    def script(obs):
        m = obs.mem
        state['left'] -= 1
        if state['left'] != 0:
            if obs.passes > 12000 and m[V_EXPLOSION] == 0:
                m[V_LIVES] = 1                  # konec hry, kdyby nepřišel sám
                m[V_EXPLOSION] = 1
                obs.inject()
            return
        if not state['score']:
            # ★ skóre je šest znaků `$B772`; loď navíc při změně desetitisíců
            for i, ch in enumerate('  9990'):
                m[0xB772 + i] = ord(ch)
            obs.inject()
            state['score'], state['left'] = True, 320
        elif plan:
            column, stage = plan.pop(0)
            poke_restart(obs, column, stage, 0, danger=70, lives=4)
            state['left'] = 350
    return script


def script_rounds():
    """Sedm konců mise za sebou: zdržení na nulu, pak přírůstek nebezpečí."""
    state = {'missions': 0, 'left': 30, 'waiting': False}

    def script(obs):
        m = obs.mem
        if state['waiting']:
            if obs.count['mission'] > state['missions']:
                state['missions'] = obs.count['mission']
                state['waiting'] = False
                state['left'] = 30
                if state['missions'] == 9:
                    obs.done = True
            elif obs.passes > 40000:
                raise SystemExit('rounds: mise neskoncila')
            return
        state['left'] -= 1
        if state['left'] == 0:
            # první dvě mise se zdržením `$0200` a `$0100`, další už s nulou
            delay = (0x0200, 0x0100)[state['missions']] if state['missions'] < 2 else None
            poke_restart(obs, F.flat_column(F_MACHINE[0], 500, 110), 1, 1, delay)
            state['waiting'] = True
    return script


def free(start, training, pilot, limit=0, script=None):
    def record(name, out_root):
        made = script() if script else None

        def start_and_keep(m):
            F_MACHINE[0] = m
            start(m)
        return run_free(name, out_root, start_and_keep, training, pilot, limit, made)
    return record


# ---------------------------------------------------------------------------
# Nahrávka RZX
# ---------------------------------------------------------------------------

def run_rzx(name, out_root):
    L.skoolkit_path()
    from skoolkit import CSimulator
    from skoolkit.rzxplay import parse_rzx, RZXTracer, RZXContext
    from skoolkit.simulator import Simulator
    from skoolkit.simutils import from_snapshot

    rzx = os.path.join(L.ROOT, 'sources', 'rzx', 'penetrator.rzx')
    blocks = [b.obj for b in parse_rzx(rzx)]
    snapshot, recordings = blocks[0], blocks[1:]
    context = RZXContext(None)
    context.snapshot = snapshot
    # 'int_active': 0 jako rzxplay.py – přerušení jen na hranici snímku
    sim = from_snapshot(CSimulator or Simulator, snapshot, config={'int_active': 0})
    context.simulator = sim
    memory, registers = sim.memory, sim.registers
    state = {'frame': 0, 'init': None}
    executed = set()
    obs = Observer(memory, registers, lambda: state['frame'] * FRAME_T + registers[25])

    def look(fetch_counter, pc):
        if state['init'] is None:
            if pc == GAME_TWO:
                raise SystemExit('rzx: hra dvou hracu')
            if pc != GAME_ONE:
                return
            state['init'] = bytes(memory[0:0x10000])
            obs.begin()
        obs(pc)

    for recording in recordings:
        tracer = RZXTracer(context, recording)
        sim.set_tracer(tracer)
        fetch_counter = tracer.next_frame()
        while fetch_counter >= 0:
            pc = sim.exec_frame(fetch_counter, executed, look)
            registers[25] = 0
            fetch_counter = tracer.next_frame()
            if registers[26]:
                if memory[pc] == 0x76:
                    registers[24] = (registers[24] + 1) % 65536
                sim.accept_interrupt(registers, memory, 0)
            state['frame'] += 1
            context.frame_count = state['frame']
    if state['init'] is None:
        raise SystemExit('rzx: hra nezacala')
    return save(name, out_root, state['init'], obs, executed,
                {'training': 0, 'rzx': os.path.basename(rzx), 'frames': state['frame']})


SCENARIOS = {'rzx': run_rzx}
SCENARIOS['game1'] = free(to_game, 0, dict(seed=77, wild=0.01))
SCENARIOS['game2'] = free(to_game, 0, dict(seed=78, wild=0.05, bombs=0.8))
SCENARIOS['game3'] = free(to_game, 0, dict(seed=79, wild=0.0, careful=False))
for _s in range(1, 6):
    SCENARIOS['train%d' % _s] = free(to_training(_s), _s, dict(seed=40 + _s, wild=0.01), limit=1500)
SCENARIOS['stages'] = free(to_game, 0, dict(seed=81, wild=0.01, bombs=0.7), script=script_stages)
SCENARIOS['back'] = free(to_training(5), 5, dict(seed=31, wild=0.0, bombs=0.95), script=script_back)
SCENARIOS['bonus105'] = free(to_training(5), 5, dict(seed=31, wild=0.0, bombs=0.95), script=lambda: script_bonus(105))
SCENARIOS['bonus120'] = free(to_training(5), 5, dict(seed=31, wild=0.0, bombs=0.95), script=lambda: script_bonus(120))
SCENARIOS['rounds'] = free(to_training(1), 1, dict(seed=33, bombs=0.3), script=script_rounds)


def record(job):
    name, out_root = job
    return (name,) + SCENARIOS[name](name, out_root)


def coverage(executed):
    code = [int(line.strip().lstrip('$'), 16)
            for line in open(os.path.join(L.ROOT, 'sources', 'asm', 'code.map')) if line.strip()]
    mine = [a for a in code if any(lo <= a < hi for lo, hi in COVERED)]
    missing = [a for a in mine if a not in executed]
    print('pokryti kodu letu $9497-$965D: %d z %d instrukci' % (len(mine) - len(missing), len(mine)))
    if missing:
        print('  neprovedene: ' + ' '.join('$%04X' % a for a in missing))


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--scenario')
    ap.add_argument('--list', action='store_true')
    ap.add_argument('--jobs', type=int, default=6)
    ap.add_argument('--out', default=os.path.join(L.ROOT, 'build', 'trace'))
    args = ap.parse_args()
    if args.list:
        print('\n'.join(SCENARIOS))
        return
    os.makedirs(args.out, exist_ok=True)
    names = [args.scenario] if args.scenario else list(SCENARIOS)
    map_path = os.path.join(L.ROOT, 'build', 'coverage', 'rules.map')
    executed = set()
    if args.scenario and os.path.exists(map_path):
        executed = set(int(line.strip().lstrip('$'), 16) for line in open(map_path) if line.strip())
    jobs = [(name, args.out) for name in names]
    if len(jobs) > 1 and args.jobs > 1:
        with multiprocessing.Pool(min(args.jobs, len(jobs))) as pool:
            results = pool.map(record, jobs, 1)
    else:
        results = [record(job) for job in jobs]
    for name, line, times, done in results:
        print(line)
        for key in sorted(times):
            values = times[key]
            print('          %-11s %s T' % (key, ', '.join(str(v) for v in sorted(set(values))[:6])
                                            + (' …' if len(set(values)) > 6 else '')))
        executed.update(done)
    os.makedirs(os.path.dirname(map_path), exist_ok=True)
    with open(map_path, 'w') as f:
        f.write(''.join('$%04X\n' % a for a in sorted(executed)))
    coverage(executed)


if __name__ == '__main__':
    main()
