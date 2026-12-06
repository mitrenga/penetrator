#!/usr/bin/env python3
"""Hra originálu průchod po průchodu – reference pro `tools/matchphysics.mjs`.

    ./tools/mksnapshot.sh && ./tools/tracephysics.py [--scenario NAME] [--list]

Originál se v simulátoru dovede **svým kódem a svými klávesami** až na start
lodi `$8886` (`tools/tracegame.py`). Odtud se hlavní smyčka `$8902` hraje
**po rutinách**: nástroj volá rutiny originálu v pořadí, v jakém je volá
smyčka (`$8946`–`$89BF`), se stavem kláves pro ten průchod, a vynechává jen
to, co M3 nepřevádí:

    $A499  zvuk (M6)
    $9497  let odstartovaných raket a výsadku (M5)
    $8228  zdržení (tempo je věc workeru)
    pauza `6`–`9` a konec `ENTER`+`0` (remake má vlastní)

Průchod (`pass`):

    $965E            řádek nebezpečí
    $9EFE  ($8CF0)=0 loď, první půlkrok – nebo výbuch lodi; poslední snímek
                     výbuchu = ztráta lodi: originál smyčku opustí, vezme loď
                     a přes `$8844` (`PLAYER n`, melodie) nebo `$8889`
                     (výcvik) začne další – běh do `$8902` to celé odehraje
    $9452            stavba skladu v 5. etapě
    $8BB6            klávesy → `($B7A3)`
    $921F  $935C     střely a bomby, první krok
    $9EFE  ($8CF0)=1 loď, druhý půlkrok   } jen když loď nevybuchuje
    $9854            krok krajiny          }
    $92A5  $925F     výstřel, střely podruhé
    $92F1  $9418     shoz bomby, bomby podruhé
    $8CC5  $8C99     výbuchy: smazat, posunout
    $8E20            kolize lodi
    $8EFD  $8F45     kolize střel a bomb
    $91C8  $8F5D     zásahy letících a objektů na zemi (body, výbuchy;
                     zásah skladu = konec cesty tam `$A0F7` – běh do `$8902`
                     odehraje ohňostroj, `BONUS POINTS` i obrat)
    $8CC5            výbuchy: nakreslit
    $89C2            hranice etapy, konec mise – jen když loď nevybuchuje

    removeFlying     co krok krajiny odstartoval (seznam `$B8D4`), po průchodu
                     zmizí tak, jak to dělá originál, když raketa odletí
                     z obrazu (`$9533`): `CALL $A00C` s `E` = 0 a bajt typu
                     na nulu. Let je M5.

Kód se nezáplatuje; `($8CF0)` a klávesnice jsou vstupy smyčky. Po každém
kroku se uloží, co se v RAM `$4000`–`$FFFF` změnilo, k průchodu klávesy
(bity 7–3 `($B7A3)`: bomba, tah, brzda, dolů, nahoru) a čísla, která
vylosoval generátor `$96AF` (jen krok krajiny).

**Klávesy** dává pilot: drží loď mezi dnem a stropem podle krajiny před lodí
(čte ji z paměti originálu) a k tomu ze seedovaného generátoru střílí, hází
bomby, přidává tah a brzdu; `wild` = podíl průchodů, kdy letí naslepo.

Scénáře:

    fly1…5   výcvik od etapy 1–5, pilot se vším, 1500 průchodů
    wild1…5  výcvik od etapy 1–5, čtvrtinu času naslepo (nárazy), 600 průchodů
    calm     výcvik 1, jen pilot bez střelby – let přes hranice etap
    game     hra s 5 loděmi; co 150 průchodů pilot loď potopí → ztráta lodi,
             další loď, nakonec konec hry (stav na `$8154`)
    bonus    hra se skóre těsně pod 10 000 (zápis do stavu, krok `inject`)
             → loď navíc
    bonus0   výcvik přes 10 000 bodů: loď navíc se nepřičítá
    edge     náraz v průchodu, kterým levý okraj dojde na hranici etapy
             (zápis do záznamu lodi): vybuchující loď etapu nekončí
    slope    zásahy na cestě zpět `$905F` volané zvlášť z připravených
             stavů se dnem u objektu zapsaným jinak (kroky `inject`,
             `groundHits`) – ve hře stojí objekty cesty zpět na rovině
    depot    výcvik 5: bombardování skladu → konec cesty tam → cesta zpět
             (zásahy na cestě zpět `$905F`): 700 průchodů od obratu, pak po
             úsecích od kontrolních bodů etap 3, 2 a 1 (zápis `($B76E)`
             a etapy do stavu = krok `inject`, start lodi `$8889` = krok
             `shipStart`) → konec mise → kus druhého kola

Výstup do `build/trace/phys-<scénář>/` (`init.bin`, `steps.json`,
`steps.bin.gz` jako `tracegame.py`) a `build/coverage/physics.map` –
provedené adresy; na konci výpis instrukcí rutin M3, které žádný scénář
neprovedl.
"""
import argparse, contextlib, gzip, io, json, os, random, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import tracegame as G   # noqa: E402
import penlib as L      # noqa: E402

P = G.P
MAINLOOP, PLAY, SP, PC = G.MAINLOOP, G.PLAY, G.SP, G.PC
SHIP, STORE, KEYS = 0x9EFE, 0x9452, 0x8BB6
SPRITE_CLIPPED, GROUND_HITS, BLASTS = 0xA00C, 0x8F5D, 0x8CC5
SHIP_START = 0x8889
AFTER_SHIP = 0x8154          # ★ kam se vrací `$8844`, když hráč přišel o loď
LANDSCAPE, FLYING = 0xD000, 0xB8D4
V_POSITION, V_LIVES, V_STAGE, V_BACK, V_DEPOTS = 0xB76A, 0xB76C, 0xB76D, 0xB771, 0xB779
V_EXPLOSION, V_HALF, V_SCORE = 0xB7A5, 0x8CF0, 0xB772
SHIP_RECORD, BOMBS = 0xBC4B, (0xB7C4, 0xB7CB)
BOMB, THRUST, BRAKE, DOWN, UP = 0x80, 0x40, 0x20, 0x10, 0x08
KEY_OF = ((BOMB, 'SPACE'), (THRUST, 'P'), (BRAKE, 'O'), (DOWN, 'A'), (UP, 'Q'))
# rutiny, jejichž pokrytí se vypisuje: [od, do) – kód M3
COVERED = ((0x8BDB, 0x8C95), (0x8C99, 0x8CE1), (0x8CF1, 0x8F5D), (0x8F5D, 0x9452),
           (0x9452, 0x9497), (0x9EFE, 0x9FA5), (0xA0DC, 0xA0F7))

G.FRAME_LIMIT = 50000000


def row_of(address):
    h = address >> 8
    return ((h & 0x18) << 3) | ((address & 0xE0) >> 2) | (h & 7)


class Machine(G.Machine):
    """Originál s mapou provedených adres a s klávesnicí pro jedno volání."""

    def __init__(self):
        super().__init__()
        self.executed = set()

    def run(self, stop, start=None):
        with contextlib.redirect_stdout(io.StringIO()):
            self.tracer.run(self.pc if start is None else start, stop, 0, 0, False, self.draw,
                            self.executed, None, None, '$', '04X', '04X')
        self.pc = self.sim.registers[PC]
        if self.pc != stop:
            raise SystemExit('do $%04X se beh nedostal (snimek %d, PC $%04X)'
                             % (stop, self.frame, self.pc))

    def push_return(self):
        r, mem = self.sim.registers, self.sim.memory
        sp = (r[SP] - 2) & 0xFFFF
        mem[sp], mem[sp + 1] = MAINLOOP & 0xFF, MAINLOOP >> 8
        r[SP] = sp

    def call_to(self, address, stop):
        """`CALL address` z hlavní smyčky, běh do `stop` (rutina smyčku opustí)."""
        self.push_return()
        self.run(stop, address)

    def call_keys(self, raw):
        """`CALL $8BB6` se stisknutými klávesami `raw`. Tracer klávesnici při
        každém běhu s `draw` nuluje a plní ji až na hranici snímku, takže
        tohle volání běží bez `draw` s klávesnicí nastavenou předem."""
        keyboard = [0] * 8
        for bit, key in KEY_OF:
            if raw & bit:
                row, b = P.KEYS[key]
                keyboard[P.ROWS[row]] |= 1 << b
        self.tracer.keyboard = keyboard
        self.push_return()
        with contextlib.redirect_stdout(io.StringIO()):
            self.tracer.run(KEYS, MAINLOOP, 0, 0, False, None, self.executed,
                            None, None, '$', '04X', '04X')
        self.tracer.keyboard = [0] * 8
        self.pc = self.sim.registers[PC]
        if self.pc != MAINLOOP:
            raise SystemExit('$8BB6: PC $%04X' % self.pc)

    def call_watching(self, address):
        reads = super().call_watching(address)
        return reads


class Pilot:
    """Klávesy pro průchod: let mezi dnem a stropem + střelba, bomby, tah."""

    def __init__(self, m, seed, wild=0.0, buttons=True, bombs=0.5, dive=0, shoot=True, careful=True):
        self.m, self.rng = m, random.Random(seed)
        self.wild, self.buttons, self.bombs, self.dive = wild, buttons, bombs, dive
        self.shoot, self.fire, self.careful = shoot, False, careful
        self.urgent, self.cell = False, 10
        self.blind, self.blind_keys = 0, 0
        self.plan = []            # klávesy tahu / brzdy na další průchody
        self.bomb_plan = []
        self.passes = 0

    def steer(self):
        """Nahoru / dolů podle krajiny před lodí a jestli je potřeba střílet.

        Loď je 3 buňky = 6 sloupců široká a 14 řádků vysoká (`y` je její
        spodní řádek) a za průchod udělá 4 řádky; sloupec, který je `d`
        průchodů před přídí, tedy dovoluje řádky o 4·d dál. Průnik přes
        sloupce pod lodí a před ní je pás, ve kterém loď musí být teď.
        Raketa nebo radar na zemi je překážka, kterou je potřeba sestřelit.
        """
        m = self.m
        position = (m.word(V_POSITION) - LANDSCAPE) // 3
        back = m.byte(V_BACK)
        address = m.word(SHIP_RECORD + 1)
        cell, y = address & 0x1F, row_of(address)
        first = 2 * cell + (1 if m.byte(SHIP_RECORD) == 0x0C else 0)
        nose = first + 7
        low, high, soft = 22, 255, 255
        fire = late = False
        for i in range(first - 1, first + 44):
            column = position - i if back else position + i
            if not 0 <= column < 2368:
                continue
            a = LANDSCAPE + 3 * column
            d = max(0, i - nose - 1)      # průchod rezervy
            floor, ceiling = m.byte(a + 1), m.byte(a + 2)
            new_high = min(high, floor - 3 + 4 * d)
            new_low = max(low, ceiling + 17 - 4 * d) if ceiling != 8 else low
            if d > 0 and new_high < new_low:
                # vzdálenější sloupec už se nedá stihnout: bližší mají přednost
                late = True
                break
            low, high = new_low, new_high
            thing = False
            for near in range(column - 4, column + 5):
                if 0 <= near < 2368:
                    flags = m.byte(LANDSCAPE + 3 * near)
                    if flags & 3 and not flags & 4:
                        thing = True
            if thing:
                soft = min(soft, floor - 22 + 4 * d)
                if i > nose and floor - 20 < y + 3:
                    fire = True
        if soft >= low + 4:
            high = min(high, soft)
        else:
            fire = True
        # mimo pás: brzda – loď couvá s krajinou a získá čas
        self.urgent = cell > 5 and (late or (high >= low and (y > high + 2 or y < low - 2)))
        self.cell = cell
        if high < low:
            middle = (low + high) // 2
            return (UP if y > middle + 1 else DOWN if y < middle - 1 else 0), fire
        if y > high:
            return UP, fire
        if y < low:
            return DOWN, fire
        middle = (min(high, low + 60) + low) // 2
        if y > middle + 6:
            return UP, fire
        if y < middle - 6:
            return DOWN, fire
        return 0, fire

    def keys(self):
        rng = self.rng
        self.passes += 1
        if self.dive and self.passes % self.dive == 0:
            self.blind, self.blind_keys = 60, DOWN
        if self.blind > 0:
            self.blind -= 1
            raw = self.blind_keys
        elif rng.random() < self.wild:
            self.blind = rng.randint(1, 9)
            self.blind_keys = rng.choice((UP, DOWN, DOWN, 0, UP | DOWN))
            raw = self.blind_keys
        else:
            raw, fire = self.steer()
            if self.urgent and self.careful:
                return raw | BRAKE
            if not self.buttons and self.cell < 10 and not fire:
                return raw | THRUST
            if fire and (self.buttons or self.shoot):
                # sestřelit, co stojí v cestě: krátké stisky tahu
                self.fire = not self.fire
                return raw | (THRUST if self.fire else 0) | (BOMB if self.buttons and rng.random() < 0.3 else 0)
        if not self.buttons:
            return raw
        if not self.plan:
            kind = rng.choice(('tap', 'tap', 'tap', 'thrust', 'brake', 'both', 'idle', 'burst'))
            if kind == 'tap':
                self.plan = [THRUST] + [0] * rng.randint(1, 3)
            elif kind == 'burst':
                self.plan = [THRUST, 0] * rng.randint(3, 8)
            elif kind == 'thrust':
                self.plan = [THRUST] * rng.randint(3, 22)
            elif kind == 'brake':
                self.plan = [BRAKE] * rng.randint(2, 22)
            elif kind == 'both':
                self.plan = [THRUST] * 4 + [THRUST | BRAKE] * rng.randint(1, 4)
            else:
                self.plan = [0] * rng.randint(1, 6)
        raw |= self.plan.pop(0)
        if not self.bomb_plan:
            if rng.random() < self.bombs:
                self.bomb_plan = [BOMB] * rng.randint(1, 3) + [0] * rng.randint(1, 4)
            else:
                self.bomb_plan = [0] * rng.randint(2, 12)
        return raw | self.bomb_plan.pop(0)


class Recorder(G.Recorder):

    def __init__(self, m):
        super().__init__(m)
        self.keys = {}
        self.count = {'lost': 0, 'over': 0, 'depot': 0, 'stage': 0, 'mission': 0,
                      'shots': 0, 'bombs': 0, 'blasts': 0, 'below': 0}

    def inject(self):
        """Zápis do stavu mimo průchod: převod si stav vezme znovu z paměti."""
        self.step('inject')

    def restart(self, column, stage):
        """Loď od jiného kontrolního bodu: `($B76E)` a etapa zápisem do stavu
        (krok `inject`), pak start lodi originálu `$8889` (krok `shipStart`)."""
        mem = self.m.sim.memory
        address = LANDSCAPE + 3 * column
        mem[0xB76E], mem[0xB76F] = address & 0xFF, address >> 8
        mem[V_STAGE] = 0x30 + stage
        mem[0xB770] = 0
        self.inject()
        self.m.run(MAINLOOP, SHIP_START)
        self.step('shipStart')

    def do_pass(self, raw):
        m = self.m
        mem = m.sim.memory
        index = len(self.ops)
        self.keys[index] = raw
        count = self.count
        m.call(G.DANGER)
        mem[V_HALF] = 0
        if m.byte(V_EXPLOSION) == 1:
            # poslední snímek výbuchu: loď je pryč a originál opouští smyčku
            if m.byte(V_LIVES) == 1:
                m.call_to(SHIP, AFTER_SHIP)
                count['over'] += 1
                self.step('over')
                return 'over'
            m.call(SHIP)
            count['lost'] += 1
            self.step('pass')
            return 'lost'
        m.call(SHIP)
        m.call(STORE)
        m.call_keys(raw)
        shots = sum(1 for i in range(15) if mem[0xB85C + 8 * i])
        bombs = sum(1 for a in BOMBS if mem[a])
        blasts = sum(1 for i in range(10) if mem[0xB926 + 8 * i])
        m.call(0x921F)
        m.call(0x935C)
        mem[V_HALF] = 1
        if m.byte(V_EXPLOSION) == 0:
            m.call(SHIP)
        if m.byte(V_EXPLOSION) == 0:
            reads = m.call_watching(G.SCROLL)
            if reads:
                self.randoms[index] = reads
        for routine in (0x92A5, 0x925F, 0x92F1, 0x9418, BLASTS, 0x8C99, 0x8E20, 0x8EFD, 0x8F45, 0x91C8):
            m.call(routine)
        count['shots'] += max(0, sum(1 for i in range(15) if mem[0xB85C + 8 * i]) - shots)
        count['bombs'] += max(0, sum(1 for a in BOMBS if mem[a]) - bombs)
        for a in BOMBS:
            if mem[a] and (mem[a + 2] | (mem[a + 3] << 8)) >= 0x5800:
                count['below'] += 1
        depots, back, stage = m.byte(V_DEPOTS), m.byte(V_BACK), m.byte(V_STAGE)
        m.call(GROUND_HITS)
        outcome = 'pass'
        if m.byte(V_DEPOTS) != depots:
            # ★ `$A0F7`: sklad zničen – zbytek průchodu se nekoná, obrat `$8A29`
            count['depot'] += 1
            outcome = 'depot'
        else:
            m.call(BLASTS)
            count['blasts'] += max(0, sum(1 for i in range(10) if mem[0xB926 + 8 * i]) - blasts)
            if m.byte(V_EXPLOSION) == 0:
                m.run(MAINLOOP, G.STAGE_END)
                if m.byte(V_BACK) != back:
                    count['mission'] += 1
                    outcome = 'mission'
                elif m.byte(V_STAGE) != stage:
                    count['stage'] += 1
                    outcome = 'stage'
            # ★ jako `$9533`: věc ze seznamu letících zmizí z obrazu i ze seznamu
            for i in range(mem[FLYING]):
                a = FLYING + 1 + 8 * i
                if mem[a]:
                    m.call(SPRITE_CLIPPED, h=(a + 1) >> 8, l=(a + 1) & 0xFF, e=0)
                    mem[a] = 0
        self.step('pass')
        return outcome


def fly(passes, **pilot):
    def body(rec):
        rec.play()
        p = Pilot(rec.m, **pilot)
        for _ in range(passes):
            rec.do_pass(p.keys())
        return '%d pruchodu' % passes
    return body


def scenario_game(rec):
    rec.play()
    p = Pilot(rec.m, seed=77, wild=0.01, dive=150)
    passes = 0
    while rec.do_pass(p.keys()) != 'over':
        passes += 1
        if passes > 6000:
            raise SystemExit('game: hra neskoncila')
    return '%d pruchodu do konce hry' % passes


def scenario_bonus(rec):
    m = rec.m
    rec.play()
    # ★ skóre je šest znaků `$B772`; loď navíc při změně číslice desetitisíců
    for i, ch in enumerate('  9990'):
        m.sim.memory[V_SCORE + i] = ord(ch)
    rec.inject()
    p = Pilot(m, seed=5, wild=0.0, bombs=0.9)
    lives = m.byte(V_LIVES)
    passes = 0
    while m.byte(V_LIVES) <= lives and passes < 3000:
        if rec.do_pass(p.keys()) == 'over':
            raise SystemExit('bonus: konec hry driv nez lod navic')
        lives = min(lives, m.byte(V_LIVES))
        passes += 1
    if m.byte(V_LIVES) <= lives:
        raise SystemExit('bonus: lod navic neprisla')
    for _ in range(40):
        rec.do_pass(p.keys())
    return 'lod navic po %d pruchodech' % passes


def scenario_bonus_training(rec):
    """Výcvik přes 10 000 bodů: loď navíc se nepřičítá (`$8DB6`)."""
    m = rec.m
    rec.play()
    for i, ch in enumerate('  9990'):
        m.sim.memory[V_SCORE + i] = ord(ch)
    rec.inject()
    p = Pilot(m, seed=5, wild=0.0, bombs=0.9)
    passes = 0
    while m.byte(V_SCORE + 1) == 0x20:
        rec.do_pass(p.keys())
        passes += 1
        if passes > 3000:
            raise SystemExit('bonus0: 10 000 bodu neprislo')
    for _ in range(40):
        rec.do_pass(p.keys())
    return '10 000 bodu po %d pruchodech, lodi %d' % (passes, m.byte(V_LIVES))


def row_address(y):
    return ((0x40 | ((y & 0xC0) >> 3) | (y & 7)) << 8) | ((y & 0x38) << 2)


def scenario_edge(rec):
    """Loď zasažená v průchodu, kterým levý okraj dojde na hranici etapy:
    vybuchující loď etapu nekončí (`$89BB`). Náraz je zápis do stavu – záznam
    lodi o 40 řádků níž, než je nakreslená."""
    m = rec.m
    mem = m.sim.memory
    rec.play()
    p = Pilot(m, seed=3, buttons=False)
    boundary = min(c for c in range(2368) if mem[LANDSCAPE + 3 * c] & 0x40)
    passes = 0
    while (m.word(V_POSITION) - LANDSCAPE) // 3 != boundary - 1 or m.byte(V_EXPLOSION):
        rec.do_pass(p.keys())
        passes += 1
        if passes > 3000:
            raise SystemExit('edge: hranice etapy neprisla')
    address = m.word(SHIP_RECORD + 1)
    address = row_address(row_of(address) + 40) | (address & 0x1F)
    mem[SHIP_RECORD + 1], mem[SHIP_RECORD + 2] = address & 0xFF, address >> 8
    rec.inject()
    rec.do_pass(0)
    if m.byte(V_EXPLOSION) != 0x1F or m.byte(V_STAGE) != 0x31:
        raise SystemExit('edge: lod na hranici nevybuchla')
    for _ in range(60):
        rec.do_pass(p.keys())
    return 'naraz na hranici po %d pruchodech' % passes


def scenario_slope(rec):
    """Zásahy na cestě zpět `$905F` z připravených stavů: v krajině hry stojí
    každá raketa i radar cesty zpět na rovině, takže ze hry není poznat,
    z kterého sloupce rutina bere řádek. Tady se dno u viditelného objektu
    zapíše jinak (krok `inject`) a rutina se zavolá sama (krok `groundHits`)."""
    m = rec.m
    mem = m.sim.memory
    rec.play()
    rec.turn()
    p = Pilot(m, seed=8, buttons=False)
    cases = 0
    for n in range(1500):
        rec.do_pass(p.keys())
        if n % 12 or m.byte(V_EXPLOSION):
            continue
        position = (m.word(V_POSITION) - LANDSCAPE) // 3
        for column in range(position - 60, position - 6):
            flags = mem[LANDSCAPE + 3 * column]
            if flags & 3 and not flags & 4:
                # raketa bere řádek ze sloupce + 2, radar ze sloupce + 3
                for near, change in ((2, -6), (3, -6), (1, 5), (4, 5)):
                    a = LANDSCAPE + 3 * (column + near) + 1
                    saved = mem[a]
                    mem[a] = (saved + change) & 0xFF
                    rec.inject()
                    m.call(GROUND_HITS)
                    rec.step('groundHits')
                    mem[a] = saved
                    mem[LANDSCAPE + 3 * column] = flags
                    rec.inject()
                    cases += 1
                break
    return '%d pripadu' % cases


def flat_column(m, start, stop):
    """Sloupec cesty zpět, od kterého loď může startovat: 34 sloupců před ním
    rovné dno bez stropu (loď stojí 20 sloupců od levého okraje)."""
    for column in range(start, stop, -1):
        floors = [m.byte(LANDSCAPE + 3 * c + 1) for c in range(column - 34, column + 1)]
        ceilings = [m.byte(LANDSCAPE + 3 * c + 2) for c in range(column - 34, column + 1)]
        if max(floors) - min(floors) <= 16 and max(ceilings) <= 60:
            return column
    raise SystemExit('rovny usek nenalezen')


def scenario_depot(rec):
    m = rec.m
    rec.play()
    p = Pilot(m, seed=31, wild=0.0, bombs=0.95)
    there = 0
    while rec.do_pass(p.keys()) != 'depot':
        there += 1
        if there > 6000:
            raise SystemExit('depot: sklad nezasazen')
    # cesta zpět: od obratu, pak od kontrolních bodů dalších etap (hranice − 1)
    # a nakonec kus před koncem krajiny – konec mise a druhé kolo
    back = 0
    p = Pilot(m, seed=32, wild=0.004, bombs=0.6)
    for column, stage, passes in ((None, 4, 700), (1550, 3, 700), (1038, 2, 700), (526, 1, 500)):
        if column is not None:
            rec.restart(column, stage)
        for _ in range(passes):
            rec.do_pass(p.keys())
            back += 1
    rec.restart(flat_column(m, 500, 110), 1)
    p = Pilot(m, seed=33, bombs=0.3)
    last = 0
    while rec.do_pass(p.keys()) != 'mission':
        last += 1
        if last > 3000:
            raise SystemExit('depot: cesta zpet neskoncila')
    for _ in range(150):
        rec.do_pass(p.keys())
    return 'sklad po %d pruchodech, cesta zpet %d + %d do konce mise, druhe kolo 150' % (there, back, last)


SCENARIOS = {}
for _s in range(1, 6):
    SCENARIOS['fly%d' % _s] = (G.start_training(_s), fly(1500, seed=_s, wild=0.01))
for _s in range(1, 6):
    SCENARIOS['wild%d' % _s] = (G.start_training(_s), fly(600, seed=20 + _s, wild=0.25))
SCENARIOS['calm'] = (G.start_training(1), fly(1200, seed=3, buttons=False))
SCENARIOS['game'] = (G.start_game, scenario_game)
SCENARIOS['bonus'] = (G.start_game, scenario_bonus)
SCENARIOS['depot'] = (G.start_training(5), scenario_depot)
SCENARIOS['bonus0'] = (G.start_training(1), scenario_bonus_training)
SCENARIOS['edge'] = (G.start_training(1), scenario_edge)
SCENARIOS['slope'] = (G.start_training(5), scenario_slope)


def record(name, out_root, executed):
    start, body = SCENARIOS[name]
    m = Machine()
    start(m)
    m.executed = executed
    out = os.path.join(out_root, 'phys-' + name)
    os.makedirs(out, exist_ok=True)
    open(os.path.join(out, 'init.bin'), 'wb').write(m.memory64())
    rec = Recorder(m)
    note = body(rec)
    with gzip.open(os.path.join(out, 'steps.bin.gz'), 'wb', compresslevel=6) as f:
        f.write(b''.join(rec.blob))
    with open(os.path.join(out, 'steps.json'), 'w') as f:
        json.dump({'scenario': name, 'entry': PLAY, 'ops': rec.ops, 'keys': rec.keys,
                   'randoms': rec.randoms, 'count': rec.count}, f)
        f.write('\n')
    c = rec.count
    print('%-6s %5d kroku (%s); strel %d, bomb %d (pod obrazem %d), vybuchu %d, lod ztracena %d, '
          'konec hry %d, etapa %d, sklad %d, mise %d, generator %d×'
          % (name, len(rec.ops), note, c['shots'], c['bombs'], c['below'], c['blasts'], c['lost'],
             c['over'], c['stage'], c['depot'], c['mission'],
             sum(len(v) for v in rec.randoms.values())))


def coverage(executed):
    """Instrukce rutin M3, které žádný scénář neprovedl."""
    code = [int(line.strip().lstrip('$'), 16)
            for line in open(os.path.join(L.ROOT, 'sources', 'asm', 'code.map')) if line.strip()]
    mine = [a for a in code if any(lo <= a < hi for lo, hi in COVERED)]
    missing = [a for a in mine if a not in executed]
    print('pokryti kodu M3: %d z %d instrukci' % (len(mine) - len(missing), len(mine)))
    if missing:
        print('  neprovedene: ' + ' '.join('$%04X' % a for a in missing))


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
    executed = set()
    map_path = os.path.join(L.ROOT, 'build', 'coverage', 'physics.map')
    if args.scenario and os.path.exists(map_path):
        executed = set(int(line.strip().lstrip('$'), 16) for line in open(map_path) if line.strip())
    for name in ([args.scenario] if args.scenario else SCENARIOS):
        record(name, args.out, executed)
    os.makedirs(os.path.dirname(map_path), exist_ok=True)
    with open(map_path, 'w') as f:
        f.write(''.join('$%04X\n' % a for a in sorted(executed)))
    coverage(executed)


if __name__ == '__main__':
    main()
