#!/usr/bin/env python3
"""Nepřátelé originálu, každý druh zvlášť – reference pro `tools/matchentities.mjs`.

    ./tools/mksnapshot.sh && ./tools/traceentities.py [--scenario NAME] [--list] [--jobs N]

Originál **běží sám** jako v `tracerules.py` (kód se nezáplatuje, nástroj se
jen dívá na `PC`; kroky, klávesy, čísla generátoru a formát záznamu jsou
tytéž). Navíc:

**Záplaty dat** před prvním průchodem (krok `inject` – převod si stav vezme
z paměti originálu): krajina **jen s jedním druhem** objektů (`only`),
nebezpečí `Danger` a jeho přírůstek, start na cestě zpět, krajina s raketou
v každém sloupci (plný seznam letících). Kód zůstává, jak je.

**Počítadla** (`entities` v `steps.json`) – co nepřátelé v záznamu opravdu
udělali, čtené z registrů na místech rozhodnutí:

    $94BE  raketa losovala proti `Danger`: naslepo × po lodi
    $9512  krok rakety: vzhůru / vlevo / šikmo (i při výbuchu lodi)
    $9533  konec letu: levý okraj × horní řádek
    $959B  výsadek: kde je proti lodi (nad / pod / v řádku; o kolik buněk)
    $962B  výsadek: krok dolů / vzhůru / jen vlevo; $95E8, $9612 mez kroků
    $9A2B, $9A57, $9A68 (zpět $9CC9, $9CF5, $9D06)
           start rakety odmítnut: loď vpravo / pod raketou / mimo úhlopříčku
    $9A69, $9A6F (zpět $9D07, $9D0D)   losování startu, start
    $9A9E, $9AAC, $9AAD (zpět $9D3C, $9D4A, $9D4B)
           losování výsadku, jeskyně nízká, výsadek
    $9928, $9933 (zpět $9BF3, $9BFE)   radar odešel: nebezpečí, strop 100
    $91DC  zásah letícího: čím – střelou, bombou, lodí (obdélník spritu
           proti střele označené zásahem, bombě ve stavu `$FF`, lodi, která
           v tom průchodu začala vybuchovat), jinak „jiné“ (krajina, výbuch,
           jiný letící)

**Plný seznam letících** (`full1`, `full4`, `full5`): krajina s raketou
v každém druhém až třetím sloupci. Když originál startuje jedenáctou věc, `$8CE1` vrátí adresu za
seznamem a 8 bajtů záznamu přepíše **počet a první záznam seznamu výbuchů**
(`$B925`–`$B92C`). Záznam končí průchodem před tím; co originál udělal potom
(přepsané bajty, kolik průchodů ještě přežil, kolik bajtů kódu si přepsal),
je v `overflow`.

Scénáře (výcvik = lodě bez omezení; piloti: `all` střílí i bombarduje,
`shots` jen střílí, `bombs` jen bombarduje, `none` ani jedno):

    rockets1…5   jen rakety, etapy 1–5, `Danger` 0 – rakety letí naslepo
    follow2, follow3, follow1n
                 jen rakety, `Danger` 100 – rakety jdou po lodi
    half3        jen rakety, `Danger` 50
    radars1, radars2, radarsCap
                 jen radary: odcházejí z obrazu (přírůstek 1, 7 a `$20` se
                 stropem 100), sestřelené střelou a bombou
    radars5      jen radary v 5. etapě: sklad, obrat, cesta zpět
    paras4, paras4f, paras4n, paras4w
                 4. etapa jen s raketami: výsadek a rakety (`Danger` 0,
                 100; bez střelby; pilot naslepo)
    narrow4      4. etapa s úsekem jeskyně vysokým 20 řádků (záplata dat):
                 výsadek se nekoná – v krajině originálu takové místo není
    backRockets, backRadars, backParas
                 cesta zpět se startem záplatou dat
    backRows     cesta zpět s dnem pod objekty na hranici řádku znaků
                 (záplata dat – v krajině originálu takové místo není);
                 objekty na takovém schodu se přitom „zasáhnou“ samy
                 (zásah cestou zpět se testuje o sloupec vedle)
    shoot2, shoot4, bomb2, bomb4, ram2, ram4
                 celá krajina: zásahy letících jen střelou / jen bombou /
                 jen lodí
    dive1        jen rakety; loď se spouští na raketu ve své buňce (start
                 rakety přímo pod lodí)
    low1, low2   jen rakety; loď před raketou letí těsně nad dnem (loď pod
                 raketou na schodu: rozdíl řádků je bajt, raketa nestartuje)
    store5       5. etapa s raketami navíc kolem skladu (záplata dat):
                 rakety v letu přes stavbu skladu
    full1, full4, full5
                 plný seznam letících startem rakety / výsadkem / startem
                 rakety v 5. etapě

Výstup do `build/trace/ent-<scénář>/` a `build/coverage/entities.map`; na
konci **pokrytí instrukcí kódu nepřátel** a souhrn počítadel.
"""
import argparse, collections, json, multiprocessing, os, random, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import tracegame as G        # noqa: E402
import tracephysics as F     # noqa: E402
import tracerules as R       # noqa: E402
import penlib as L           # noqa: E402

MAINLOOP = G.MAINLOOP
LANDSCAPE, FLYING, BLASTS, SHOTS = 0xD000, 0xB8D4, 0xB925, 0xB85B
V_STAGE, V_DANGER0, V_STEP, V_EXPLOSION, V_DANGER = 0xB76D, 0xB770, 0xB77C, 0xB7A5, 0xB7D2
SHIP_RECORD, BOMB_RECORDS = 0xBC4B, (0xB7C4, 0xB7CB)
CODE = (0x8000, 0xB76A)
# kód nepřátel: [od, do) – volné místo seznamu, body a zásahy letících, let,
# radar, který odešel, krok objektu na zemi se startem rakety a výsadkem
# (cesta tam, cesta zpět)
COVERED = ((0x8CE1, 0x8CF0), (0x91B5, 0x921F), (0x9497, 0x965E), (0x9928, 0x9949),
           (0x99B5, 0x9B09), (0x9BF3, 0x9C0F), (0x9C70, 0x9DE0))
A, FLAGS, B, C, D, E, H, HL_L = 0, 1, 2, 3, 4, 5, 6, 7
CARRY, ZERO = 0x01, 0x40

LOOK = {0x94BE, 0x9512, 0x9533, 0x959B, 0x962B, 0x95E8, 0x9612,
        0x9A2B, 0x9A57, 0x9A68, 0x9CC9, 0x9CF5, 0x9D06,
        0x9A69, 0x9A6F, 0x9D07, 0x9D0D,
        0x9A9E, 0x9AAC, 0x9AAD, 0x9D3C, 0x9D4A, 0x9D4B,
        0x9928, 0x9933, 0x9BF3, 0x9BFE, 0x91DC}
ENDS = {MAINLOOP, R.LOST, R.DEPOT, R.MISSION}
AFTER_PASSES, AFTER_INSTRUCTIONS = 300, 40000000


def overlap(a, b):
    return a and b and a[0] <= b[1] and b[0] <= a[1] and a[2] <= b[3] and b[2] <= a[3]


class Watcher(R.Observer):
    """Pozorovatel `tracerules.py` + počítadla nepřátel a plný seznam."""

    def __init__(self, *args):
        super().__init__(*args)
        self.stats = collections.Counter()
        self.blind = 0
        self.para = ''
        self.overflow = None
        self.after = None

    # -- sprity ------------------------------------------------------------

    def box(self, record):
        """Obdélník spritu záznamu (fáze, adresa, tabulka): buňky od–do, řádky od–do."""
        m = self.mem
        phase, address = m[record], m[record + 1] | (m[record + 2] << 8)
        table = m[record + 3] | (m[record + 4] << 8)
        if not 0xBC50 <= table < 0xCF00 or phase > 0x14:
            return None
        pointer = m[table + 1 + phase] | (m[table + 2 + phase] << 8)
        if not 0xBC50 <= pointer < 0xCF00:
            return None
        cell, y = address & 0x1F, F.row_of(address)
        return (cell, cell + m[pointer] - 1, y - m[pointer + 1] + 1, y)

    def hit_by(self, thing):
        """Čím byl letící objekt zasažen (`$91DC`)."""
        m = self.mem
        mine = self.box(thing + 1)
        for i in range(15):
            a = SHOTS + 1 + 8 * i
            if m[a] & 0x80:
                address = m[a + 1] | (m[a + 2] << 8)
                cell, y = address & 0x1F, F.row_of(address)
                if overlap(mine, (cell, cell + 1, y - 1, y + 1)):
                    return 'shot'
        for a in BOMB_RECORDS:
            if m[a] == 0xFF and overlap(mine, self.box(a + 1)):
                return 'bomb'
        if m[V_EXPLOSION] == 0x1F and overlap(mine, self.box(SHIP_RECORD)):
            return 'ship'
        return 'other'

    # -- místa rozhodnutí --------------------------------------------------

    def look(self, pc):
        m, r, s = self.mem, self.r, self.stats
        f = r[FLAGS]
        blowing = ' (ship blows up)' if m[V_EXPLOSION] else ''
        if pc == 0x94BE:
            self.blind = f & CARRY
            s['rocket: drew blind' if self.blind else 'rocket: drew to follow the ship'] += 1
        elif pc == 0x9512:
            how = {2: 'up', 4: 'left', 6: 'up and left'}[r[B]]
            s['rocket %s: %s%s' % ('blind' if self.blind else 'follows', how, blowing)] += 1
        elif pc == 0x9533:
            hl = (r[H] << 8) | r[HL_L]
            kind = 'para' if m[hl - 3] == 5 else 'rocket'
            s['%s gone: %s' % (kind, 'left edge' if r[E] & 0x1F == 0x1F else 'top row')] += 1
        elif pc == 0x959B:
            address = (r[D] << 8) | r[E]
            ship = m[SHIP_RECORD + 1] | (m[SHIP_RECORD + 2] << 8)
            dx = ((address & 0x1F) - (ship & 0x1F)) & 0xFF
            dy = F.row_of(address) - F.row_of(ship)
            where = 'above' if dy < 0 else 'below' if dy > 0 else 'level'
            cells = ('<8 cells' if dx < 8 else '8-15 cells' if dx < 16 else '16-21 cells' if dx < 22
                     else '>=22 cells' if dx < 128 else 'behind it')
            self.para = 'para %s the ship, %s' % (where, cells)
        elif pc == 0x962B:
            b = r[B]
            how = 'down' if b & 2 else 'up' if b & 4 else 'stays'
            s['%s: %s%s' % (self.para, how, '' if b & 1 else blowing)] += 1
        elif pc == 0x95E8:
            if f & ZERO:
                s['para: no step down left'] += 1
        elif pc == 0x9612:
            if f & ZERO:
                s['para: no step up left'] += 1
        elif pc in (0x9A2B, 0x9CC9):
            if not f & ZERO:
                s['launch refused: the ship is right of the rocket'] += 1
        elif pc in (0x9A57, 0x9CF5):
            if not f & ZERO:
                s['launch refused: the ship is below or over 127 rows above'] += 1
                # ★ rozdíl řádků je bajt: loď pod raketou na zrcadlové úhlopříčce
                if abs(((256 - r[A]) >> 2) - r[B]) < 4:
                    s['launch refused: the ship is below the rocket where the diagonal would be'] += 1
        elif pc in (0x9A68, 0x9D06):
            if not f & ZERO:
                s['launch refused: off the diagonal'] += 1
        elif pc in (0x9A69, 0x9D07):
            s['launch: drawn' + (' (way back)' if pc == 0x9D07 else '')] += 1
            if r[B] == 0:
                s['launch: drawn with the rocket in the cell of the ship'] += 1
        elif pc in (0x9A6F, 0x9D0D):
            s['launch' + (' (way back)' if pc == 0x9D0D else '')] += 1
            self.full('launch')
        elif pc in (0x9A9E, 0x9D3C):
            s['release: drawn' + (' (way back)' if pc == 0x9D3C else '')] += 1
        elif pc in (0x9AAC, 0x9D4A):
            if f & CARRY:
                s['release refused: the cave is under 24 rows high'] += 1
        elif pc in (0x9AAD, 0x9D4B):
            s['release' + (' (way back)' if pc == 0x9D4B else '')] += 1
            self.full('release')
        elif pc in (0x9928, 0x9BF3):
            s['radar away: danger up' + (' (way back)' if pc == 0x9BF3 else '')] += 1
        elif pc in (0x9933, 0x9BFE):
            s['radar away: danger kept at 100'] += 1
        elif pc == 0x91DC:
            hl = (r[H] << 8) | r[HL_L]
            kind = 'para' if m[hl] == 5 else 'rocket'
            s['%s in flight hit by: %s' % (kind, self.hit_by(hl))] += 1
            if all(m[BLASTS + 1 + 8 * i] for i in range(10)):
                s['hit with the list of blasts full'] += 1

    def full(self, kind):
        """Start do plného seznamu: originál píše za něj."""
        m = self.mem
        if self.overflow is None and all(m[FLYING + 1 + 8 * i] for i in range(10)):
            self.overflow = {'kind': kind, 'pass': self.passes, 'step': len(self.ops),
                             'before': list(m[BLASTS:BLASTS + 9])}

    def __call__(self, pc):
        if self.after is not None:
            # po zápisu za seznam se už nezapisuje, jen se počítá, co originál vydrží
            after = self.after
            after['instructions'] += 1
            if pc == MAINLOOP:
                after['passes'] += 1
            if after['passes'] >= AFTER_PASSES or after['instructions'] >= AFTER_INSTRUCTIONS:
                self.finish(pc)
            return
        if self.last is None or self.done:
            return
        if pc in LOOK:
            self.look(pc)
        if self.overflow is not None and pc in ENDS:
            # průchod se zápisem za seznam se do záznamu nedává
            m = self.mem
            self.overflow['after'] = list(m[BLASTS:BLASTS + 9])
            self.overflow['flying'] = [m[FLYING + 1 + 8 * i] for i in range(10)]
            self.code = bytes(m[CODE[0]:CODE[1]])
            self.heights = bytes(m[LANDSCAPE:LANDSCAPE + 3 * 2368])
            self.after = {'passes': 0, 'instructions': 0}
            return
        R.Observer.__call__(self, pc)

    def finish(self, pc):
        m = self.mem
        now = bytes(m[CODE[0]:CODE[1]])
        changed = [CODE[0] + i for i in range(len(now)) if now[i] != self.code[i]]
        self.overflow['survived'] = self.after['passes']
        self.overflow['alive'] = self.after['passes'] >= AFTER_PASSES
        self.overflow['pc'] = pc
        self.overflow['code'] = len(changed)
        self.overflow['codeAt'] = changed[:12]
        # výšky dna a stropu se za hry nemění – co se změnilo, přepsal „výbuch“
        # se záznamem letícího objektu místo svého
        self.overflow['heights'] = sum(1 for i in range(3 * 2368)
                                       if i % 3 and m[LANDSCAPE + i] != self.heights[i])
        self.after = {'passes': AFTER_PASSES, 'instructions': AFTER_INSTRUCTIONS}
        self.done = True


class Ace(F.Pilot):
    """Pilot `tracephysics.py` s volbou zbraní: `all`, `shots` (jen střely),
    `bombs` (jen bomby – bez tahu, krátký stisk tahu je střela), `none`,
    `dive` (spustí se na raketu ve své buňce), `low` (před raketou letí
    těsně nad dnem);
    `pattern` = klávesy po řadě dokola, bez ohledu na krajinu."""

    def __init__(self, m, seed, mode='all', pattern=None, **options):
        super().__init__(m, seed, **options)
        self.mode, self.pattern, self.turn = mode, pattern, 0
        self.seen, self.take = -1, False
        self.own = random.Random(seed * 31 + 7)
        self.wait = 3

    def keys(self):
        if self.pattern:
            self.turn += 1
            return self.pattern[self.turn % len(self.pattern)]
        if self.mode == 'low':
            return self.low()
        if self.mode == 'dive':
            return self.glide()
        raw = super().keys()
        if self.mode == 'shots':
            return raw & ~F.BOMB
        if self.mode == 'all':
            return raw
        raw &= ~(F.BOMB | F.THRUST)
        if self.mode == 'bombs':
            self.wait -= 1
            if self.wait <= 0:
                self.wait = self.own.randint(2, 6)
                raw |= F.BOMB
        return raw


    def place(self):
        m = self.m
        address = m.word(SHIP_RECORD + 1)
        return ((m.word(F.V_POSITION) - LANDSCAPE) // 3, address & 0x1F, F.row_of(address))

    def rocket_ahead(self, position, first, last):
        """Nejbližší raketa na zemi před lodí: (půlbuňka na obrazovce, řádek
        základny) a jestli se na ni má letět (losuje se jednou na raketu,
        aby se loď po ztrátě nevracela pořád na totéž místo)."""
        m = self.m
        for i in range(first, last):
            a = LANDSCAPE + 3 * (position + i)
            if m.byte(a) & 7 == 2:
                if position + i != self.seen:
                    self.seen = position + i
                    self.take = self.own.random() < 0.7
                return (i, m.byte(a + 1) - 1) if self.take else None
        return None

    def low(self):
        """Před raketou těsně nad dnem, i když raketa stojí výš: loď je pak
        **pod raketou** (rozdíl řádků je bajt – raketa nestartuje) a do
        schodu narazí. Jinak let pilota bez střelby."""
        m = self.m
        position, cell, y = self.place()
        if m.byte(V_EXPLOSION) or not self.rocket_ahead(position, 2 * cell + 4, 2 * cell + 24):
            return super().keys() & ~(F.BOMB | F.THRUST)
        floor = min(m.byte(LANDSCAPE + 3 * (position + 2 * cell + k) + 1) for k in range(8))
        return F.DOWN if y < floor - 7 else F.UP if y > floor - 4 else 0

    def glide(self):
        """Na raketu shora tak, aby nestartovala dřív, než je v buňce lodi:
        start chce |dy/4 − 2·dx| < 4, loď se proto drží nad hranou
        dy ≥ 8·dx + 16 (klesá 4 řádky za průchod, raketa jde půl buňky –
        hrana klesá stejně rychle) a pod ni jde až s raketou ve své buňce;
        tam brzdí, aby raketa v buňce zůstala."""
        m = self.m
        position, cell, y = self.place()
        target = None if m.byte(V_EXPLOSION) else self.rocket_ahead(position, 2 * cell, 64)
        if not target:
            return F.UP if y > 28 else 0
        i, base = target
        dy, dx, then = base - y, (i >> 1) - cell, ((i - 1) >> 1) - cell
        if dx == 0:
            return F.BRAKE | (F.DOWN if dy >= 16 else 0)
        if dy - 4 >= 8 * then + 16:
            return F.DOWN
        return F.UP if dy < 8 * then + 16 else 0


# ---------------------------------------------------------------------------
# Záplaty dat
# ---------------------------------------------------------------------------

def only(kind):
    """Krajina jen s jedním druhem objektů: 1 = radary, 2 = rakety."""
    def patch(obs):
        m = obs.mem
        for column in range(2368):
            a = LANDSCAPE + 3 * column
            if m[a] & 3 and m[a] & 3 != kind:
                m[a] &= 0xF8
    return patch


def danger(value, step=None):
    """`Danger` teď i na kontrolním bodu; `step` = přírůstek za radar."""
    def patch(obs):
        m = obs.mem
        m[V_DANGER0] = m[V_DANGER] = value
        if step is not None:
            m[V_STEP] = step
    return patch


def crowd(first, last, every=1):
    """Raketa v každém `every`-tém sloupci (mimo hranice etap)."""
    def patch(obs):
        m = obs.mem
        for column in range(first, last, every):
            a = LANDSCAPE + 3 * column
            if not m[a] & 0xC0:
                m[a] = 2
    return patch


def narrow(first, last, height):
    """Jeskyně vysoká jen `height` řádků s raketou v každém sloupci – v krajině
    originálu není u žádné rakety 4. etapy nižší než 63 řádků."""
    def patch(obs):
        m = obs.mem
        for column in range(first, last):
            a = LANDSCAPE + 3 * column
            m[a] = 2
            m[a + 2] = m[a + 1] - height
    return patch


def on_rows(first, last):
    """Dno pod objekty cesty zpět na hranici řádku znaků (y dělitelné 8, ne
    64 – tam originál z `$9BE9` nevyjde): adresa o řádek výš pak jde přes
    hranici znaku (`$9C82`, `$9DB9`). V krajině originálu takové místo není –
    raketa bere řádek ze sloupce + 3, radar ze sloupce + 4."""
    def patch(obs):
        m = obs.mem
        for column in range(first, last):
            kind = m[LANDSCAPE + 3 * column] & 3
            if kind:
                a = LANDSCAPE + 3 * (column + (3 if kind == 2 else 4)) + 1
                y = m[a] & 0xF8
                m[a] = y + 8 if y % 64 == 0 else y
    return patch


def way_back(column, stage):
    """Start na cestě zpět: záznam hráče a poslední snímek výbuchu lodi."""
    def patch(obs):
        m = obs.mem
        address = LANDSCAPE + 3 * column
        m[R.V_CHECKPOINT], m[R.V_CHECKPOINT + 1] = address & 0xFF, address >> 8
        m[V_STAGE] = 0x30 + stage
        m[R.V_BACK] = 1
        m[V_EXPLOSION] = 1
    return patch


def patched(*patches):
    """Skript: záplaty před prvním průchodem a jeden krok `inject`."""
    def make():
        def script(obs):
            if obs.passes == 0 and len(obs.ops) == 1:
                for patch in patches:
                    patch(obs)
                obs.inject()
        return script
    return make


def scenario(stage, passes, patches, **pilot):
    def record(name, out_root):
        def extra(obs):
            if passes and obs.overflow:
                raise SystemExit('%s: seznam letících se naplnil (průchod %d)' % (name, obs.overflow['pass']))
            if passes == 0 and obs.overflow is None:
                raise SystemExit('%s: seznam letících se nenaplnil (nejvíc naráz %d)'
                                 % (name, obs.count['flying']))
            return {'entities': dict(obs.stats), 'overflow': obs.overflow}
        # plný seznam: běh ukončí zápis za seznam, ne počet průchodů
        return R.run_free(name, out_root, R.to_training(stage), stage, pilot, passes or 4000,
                          patched(*patches)(), observer=Watcher, pilot_class=Ace, prefix='ent-',
                          extra=extra)
    return record


ROCKETS, RADARS = only(2), only(1)
SCENARIOS = {}
for _s in range(1, 6):
    SCENARIOS['rockets%d' % _s] = scenario(_s, 1000, (ROCKETS, danger(0)), seed=100 + _s, wild=0.01)
SCENARIOS['follow2'] = scenario(2, 1200, (ROCKETS, danger(100)), seed=111, wild=0.05)
SCENARIOS['follow3'] = scenario(3, 1200, (ROCKETS, danger(100)), seed=112, wild=0.02, bombs=0.2)
SCENARIOS['follow1n'] = scenario(1, 1000, (ROCKETS, danger(100)), seed=113, wild=0.03, mode='none')
SCENARIOS['half3'] = scenario(3, 1000, (ROCKETS, danger(50)), seed=114, wild=0.02)
SCENARIOS['radars1'] = scenario(1, 900, (RADARS, danger(0, 1)), seed=121, mode='none')
SCENARIOS['radars2'] = scenario(2, 1000, (RADARS, danger(0, 7)), seed=122, wild=0.01, bombs=0.8)
SCENARIOS['radarsCap'] = scenario(2, 700, (RADARS, danger(90, 0x20)), seed=123, mode='none')
SCENARIOS['radars5'] = scenario(5, 1500, (RADARS, danger(0)), seed=31, wild=0.0, bombs=0.95)
SCENARIOS['paras4'] = scenario(4, 1500, (ROCKETS, danger(0)), seed=131, wild=0.01)
SCENARIOS['paras4f'] = scenario(4, 1500, (ROCKETS, danger(100)), seed=132, wild=0.03, bombs=0.8)
SCENARIOS['paras4n'] = scenario(4, 1500, (ROCKETS, danger(30)), seed=133, wild=0.02, mode='none')
SCENARIOS['paras4w'] = scenario(4, 1200, (ROCKETS, danger(0)), seed=134, wild=0.25)
SCENARIOS['backRockets'] = scenario(2, 900, (ROCKETS, danger(60), way_back(1038, 2)), seed=141, wild=0.01)
SCENARIOS['backRadars'] = scenario(2, 800, (RADARS, danger(60, 7), way_back(1038, 2)), seed=142, mode='none')
SCENARIOS['backRows'] = scenario(2, 600, (on_rows(540, 1030), danger(0), way_back(1038, 2)), seed=144, wild=0.01, mode='none')
SCENARIOS['backParas'] = scenario(4, 900, (ROCKETS, danger(20), way_back(2063, 4)), seed=143, wild=0.01)
SCENARIOS['shoot2'] = scenario(2, 1500, (danger(30),), seed=151, wild=0.01, mode='shots', bombs=0.0)
SCENARIOS['shoot4'] = scenario(4, 1500, (danger(30),), seed=152, wild=0.01, mode='shots', bombs=0.0)
SCENARIOS['bomb2'] = scenario(2, 1500, (danger(30),), seed=153, wild=0.01, mode='bombs')
SCENARIOS['bomb4'] = scenario(4, 1500, (danger(30),), seed=154, wild=0.01, mode='bombs')
SCENARIOS['ram2'] = scenario(2, 1200, (danger(60),), seed=155, wild=0.01, mode='none')
SCENARIOS['ram4'] = scenario(4, 1200, (danger(60),), seed=156, wild=0.01, mode='none')
# raketa v každém druhém sloupci, loď střídá brzdu a stoupání (nalezeno na převodu:
# z osmi semínek osmkrát zápis za seznam do 720 průchodů; s raketou v každém sloupci
# se rakety ruší navzájem a letí nejvýš 6)
SCENARIOS['dive1'] = scenario(1, 1200, (ROCKETS, danger(0)), seed=171, mode='dive')
SCENARIOS['low1'] = scenario(1, 1000, (ROCKETS, danger(0)), seed=173, mode='low')
SCENARIOS['low2'] = scenario(2, 1000, (ROCKETS, danger(0)), seed=174, mode='low')
SCENARIOS['store5'] = scenario(5, 1200, (crowd(2132, 2300, 8), danger(0)), seed=31, wild=0.0, bombs=0.95)
SCENARIOS['full1'] = scenario(1, 0, (crowd(70, 520, 2), danger(0)), seed=161, pattern=(F.BRAKE, F.UP))
SCENARIOS['full4'] = scenario(4, 0, (crowd(1620, 2060), danger(0)), seed=162, mode='none')
# 5. etapa, hustší rakety kolem skladu a pilot, který střílí i bombarduje
SCENARIOS['full5'] = scenario(5, 0, (crowd(2132, 2300, 3), danger(0)), seed=31, wild=0.0, bombs=0.95)
SCENARIOS['narrow4'] = scenario(4, 500, (ROCKETS, narrow(1640, 1664, 20), danger(0)), seed=163, mode='none')


def record(job):
    name, out_root = job
    try:
        line, times, done = SCENARIOS[name](name, out_root)
    except SystemExit as error:
        # `SystemExit` v procesu poolu by nechal `pool.map` čekat navždy
        raise RuntimeError(str(error))
    info = json.load(open(os.path.join(out_root, 'ent-' + name, 'steps.json')))
    return name, line, done, info['entities'], info['overflow']


def coverage(executed):
    code = [int(line.strip().lstrip('$'), 16)
            for line in open(os.path.join(L.ROOT, 'sources', 'asm', 'code.map')) if line.strip()]
    mine = [a for a in code if any(lo <= a < hi for lo, hi in COVERED)]
    missing = [a for a in mine if a not in executed]
    print('pokryti kodu nepratel (%s): %d z %d instrukci'
          % (', '.join('$%04X-$%04X' % (lo, hi - 1) for lo, hi in COVERED), len(mine) - len(missing), len(mine)))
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
    map_path = os.path.join(L.ROOT, 'build', 'coverage', 'entities.map')
    executed = set()
    if args.scenario and os.path.exists(map_path):
        executed = set(int(line.strip().lstrip('$'), 16) for line in open(map_path) if line.strip())
    jobs = [(name, args.out) for name in names]
    if len(jobs) > 1 and args.jobs > 1:
        with multiprocessing.Pool(min(args.jobs, len(jobs))) as pool:
            results = pool.map(record, jobs, 1)
    else:
        results = [record(job) for job in jobs]
    total = collections.Counter()
    for name, line, done, stats, overflow in results:
        print(line)
        if overflow:
            print('          plny seznam: %s v pruchodu %d; $B925 %s -> %s; potom %d pruchodu%s, kodu zmeneno %d B, '
                  'vysek krajiny prepsano %d'
                  % (overflow['kind'], overflow['pass'],
                     ' '.join('%02X' % v for v in overflow['before']),
                     ' '.join('%02X' % v for v in overflow['after']), overflow['survived'],
                     '' if overflow['alive'] else ' a konec (PC $%04X)' % overflow['pc'], overflow['code'],
                     overflow['heights']))
        executed.update(done)
        total.update(stats)
    os.makedirs(os.path.dirname(map_path), exist_ok=True)
    with open(map_path, 'w') as f:
        f.write(''.join('$%04X\n' % a for a in sorted(executed)))
    if not args.scenario:
        for key in sorted(total):
            print('  %-62s %6d' % (key, total[key]))
    coverage(executed)


if __name__ == '__main__':
    main()
