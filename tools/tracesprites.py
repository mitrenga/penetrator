#!/usr/bin/env python3
"""Kreslicí rutiny originálu případ po případu – reference pro
`tools/matchsprites.mjs` a `tools/matchpanel.mjs`.

    ./tools/mksnapshot.sh && ./tools/dumpsprites.py && ./tools/tracesprites.py [--set NAME]

Originál se dovede svým kódem na první vstup do hlavní smyčky `$8902` (hra
jednoho hráče, obrazovka etapy 1 nakreslená). Z toho stavu se **volají jeho
rutiny** s připravenými registry a proměnnými; po každém volání se uloží, co
se v RAM `$4000`–`$FFFF` změnilo, a registry na výstupu. Pak se paměť vrátí
do výchozího stavu – případy jsou na sobě nezávislé.

Sada `sprites` (→ `build/trace/sprites/`):

    $9FA8 / $A00C / $A07E  každá fáze každé tabulky z `data/sprites.json` na
                           síti pozic (řádky po 7 px a všechny hrany třetin
                           a znakových řádků; sloupce 0, 13, 29, 30, 31);
                           i fáze, které tabulka nemá (ukazatel 0 → čte ROM)
    $96F9                  úsečka krajiny: výšky 8–190 × rozdíl −40…+40 ×
                           obě poloviny buňky, strop 8
    $9DE0                  první kresba obrazovky od různých míst krajiny,
                           oběma směry

Sada `panel` (→ `build/trace/panel/`):

    $965E   řádek nebezpečí: `($B7D2)` 0–100 × fáze blikání `($B7D3)` 0–5
    $8A56   barvy etapy `($B76D)` '1'–'5' (a znak mimo)
    $8889   start lodi → `$8902`: text `Ships n` pro 0–255 lodí, etapy 1–5,
            oba směry
    $8B3B   místo startu lodi od různých míst krajiny, oběma směry
    $837E / $8375  tisk fontem ROM: všech 96 znaků, texty panelu
    $8AF9   číslice počtu lodí
    $96B1   generátor náhody: stavy ukazatele, meze, `DE`, ukázková hra
    $8CE1   volný záznam seznamu

Sada `scroll` (→ `build/trace/scroll/`, měří ji `matchlandscape`):

    $9854   krok krajiny z připravených stavů: radar odchází při nebezpečí
            0–100 a přírůstku 1, 2, $20; loď na síti míst proti raketám
            (start rakety), výsadek 4. etapy z různých stavů generátoru,
            etapa 5, oba směry; čísla vylosovaná generátorem se zapisují jako
            v `tracegame.py`

Výstup: `init.bin` (64 KB výchozího stavu), `steps.json` (případy:
[rutina, A, BC, DE, HL, [adresa, bajt, …], A', BC', DE', HL']),
`steps.bin.gz` (změny RAM každého případu proti výchozímu stavu).
"""
import argparse, gzip, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import penlib as L          # noqa: E402
import tracegame as G       # noqa: E402

A, F, B, C, D, E, H, LREG = 0, 1, 2, 3, 4, 5, 6, 7
SHIP = 0xBC4B


def row_address(y, col=0):
    return ((0x40 | ((y & 0xC0) >> 3) | (y & 7)) << 8) | ((y & 0x38) << 2) | col


class Cases:
    def __init__(self, m):
        self.m = m
        self.base = m.ram()
        self.registers = list(m.sim.registers)
        self.cases = []
        self.randoms = {}
        self.blob = []

    def run(self, routine, pokes=(), a=0, bc=0, de=0, hl=0, until=None):
        """Jeden případ: `pokes` do paměti, registry, `CALL routine` (nebo běh
        od `routine` do `until`), změny RAM a registry ven, paměť zpátky."""
        m = self.m
        r, mem = m.sim.registers, m.sim.memory
        for i, v in enumerate(self.registers):
            r[i] = v
        flat = []
        for address, value in pokes:
            mem[address] = value & 0xFF
            flat += [address, value & 0xFF]
        r[A], r[B], r[C], r[D], r[E], r[H], r[LREG] = (
            a & 0xFF, bc >> 8, bc & 0xFF, de >> 8, de & 0xFF, hl >> 8, hl & 0xFF)
        if routine == G.SCROLL:
            # krok krajiny volá generátor: co vylosoval, dostane převod jako vstup
            reads = m.call_watching(routine)
            if reads:
                self.randoms[len(self.cases)] = reads
        elif until is None:
            m.call(routine)
        else:
            m.run(until, routine)
        after = m.ram()
        changes = G.delta(self.base, after)
        self.cases.append([routine, a & 0xFF, bc, de, hl, flat, r[A], (r[B] << 8) | r[C],
                           (r[D] << 8) | r[E], (r[H] << 8) | r[LREG]])
        self.blob.append(G.pack(changes))
        for address, _ in changes:
            mem[address] = self.base[address - 0x4000]

    def save(self, name, out_root):
        out = os.path.join(out_root, name)
        os.makedirs(out, exist_ok=True)
        base = bytes(self.m.sim.memory[0:0x4000]) + self.base
        open(os.path.join(out, 'init.bin'), 'wb').write(base)
        with gzip.open(os.path.join(out, 'steps.bin.gz'), 'wb', compresslevel=6) as f:
            f.write(b''.join(self.blob))
        with open(os.path.join(out, 'steps.json'), 'w') as f:
            json.dump({'set': name, 'sp': self.registers[G.SP], 'cases': self.cases,
                       'randoms': self.randoms}, f,
                      separators=(',', ':'))
            f.write('\n')
        print('%-8s %6d pripadu -> %s' % (name, len(self.cases), out))


def record_pokes(phase, address, table):
    return [(SHIP, phase), (SHIP + 1, address & 0xFF), (SHIP + 2, address >> 8),
            (SHIP + 3, table & 0xFF), (SHIP + 4, table >> 8)]


def sprites(cases):
    data = json.load(open(os.path.join(L.ROOT, 'data', 'sprites.json')))
    rows = sorted(set(range(0, 192, 7)) | {1, 2, 7, 8, 9, 15, 16, 63, 64, 65, 127, 128, 129,
                                           184, 190, 191})
    cols = (0, 13, 29, 30, 31)
    for table in data['tables']:
        for index, phase in enumerate(table['phases']):
            # fáze, kterou tabulka nemá: ukazatel 0, rutina čte „fázi“ z ROM
            where = [(y, col) for y in rows for col in cols] if phase else \
                    [(100, 13), (40, 30), (191, 0)]
            for y, col in where:
                address = row_address(y, col)
                offset = 2 + 2 * index
                # `E` se k fázi přičítá: posun krajiny volá s fází 2 / $0C a E = 4
                split = 4 if index >= 2 and (y + col) % 2 else 0
                pokes = record_pokes(offset - split, address, table['address'])
                cases.run(0x9FA8, pokes, de=split, hl=SHIP)
                cases.run(0xA00C, pokes, de=split, hl=SHIP)
                cases.run(0xA07E, record_pokes(offset, address, table['address']), hl=SHIP)
    # ★ `$A07E` bere papír z `($B7A7)`
    table = data['tables'][0]['address']
    for paper in (0x00, 0x08, 0x10, 0x20, 0x28):
        for y in (20, 90, 191):
            cases.run(0xA07E, record_pokes(2, row_address(y, 10), table) + [(0xB7A7, paper)],
                      hl=SHIP)
    # úsečka krajiny
    for b in range(8, 191, 3):
        for diff in range(-40, 41):
            c = b + diff
            if not 8 <= c <= 191:
                continue
            for d in (0xF0, 0x0F):
                cases.run(0x96F9, bc=(b << 8) | c, de=d << 8, hl=row_address(b, (b + diff) & 31))
    for b in (8, 9, 10, 11, 16, 60):          # strop 8 = žádný strop
        for d in (0xF0, 0x0F):
            cases.run(0x96F9, bc=(b << 8) | 8, de=d << 8, hl=row_address(b, 5))
            cases.run(0x96F9, bc=(8 << 8) | b, de=d << 8, hl=row_address(8, 5))
    # první kresba obrazovky
    for back in (0, 1):
        for pointer in range(0xD0C3, 0xEB00, 0x00C3):
            cases.run(0x9DE0, [(0xB771, back), (0xB76A, pointer & 0xFF), (0xB76B, pointer >> 8)])


def panel(cases):
    for danger in range(0, 101):
        for blink in range(6):
            cases.run(0x965E, [(0xB7D2, danger), (0xB7D3, blink)])
    for danger in (101, 127, 128, 200, 255):
        cases.run(0x965E, [(0xB7D2, danger)])
    for stage in (0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x30):
        cases.run(0x8A56, [(0xB76D, stage)])
    starts = {0x31: 0xD003, 0x32: 0xD630, 0x33: 0xDC30, 0x34: 0xE230, 0x35: 0xE830}
    for ships in range(256):
        cases.run(0x8889, [(0xB76C, ships)], until=G.MAINLOOP)
    for stage, pointer in starts.items():
        for back in (0, 1):
            if back and stage == 0x31:
                # cesta zpět od sloupce 1 by četla „krajinu“ před `$D000` –
                # hra tam nedojde (cesta zpět končí sloupcem 64)
                continue
            for danger in (0, 37, 100):
                cases.run(0x8889, [(0xB76D, stage), (0xB76E, pointer & 0xFF), (0xB76F, pointer >> 8),
                                   (0xB771, back), (0xB770, danger)], until=G.MAINLOOP)
    for back in (0, 1):
        for pointer in range(0xD0C3, 0xEB00, 0x0057):
            cases.run(0x8B3B, [(0xB771, back), (0xB76A, pointer & 0xFF), (0xB76B, pointer >> 8)])
    for code in range(0x20, 0x80):
        cases.run(0x837E, a=code, de=0x4000 + ((code * 37) & 0xFF) + (0x0800 if code & 1 else 0))
    for hl, de, c in ((0xB7EA, 0x4000, 0x20), (0xB80A, 0x50E0, 0x20), (0xB7D4, 0x50E8, 0x0B),
                      (0xB7DF, 0x50E8, 0x0B), (0xB772, 0x401A, 0x06), (0xB839, 0x4808, 0x0D),
                      (0xB846, 0x48C6, 0x12), (0xB7EA, 0x40F0, 0x20)):
        cases.run(0x8375, bc=c, de=de, hl=hl)
    for b in range(256):
        for c in (0x64, 0x0A):
            for seen in (0, 0x31):
                cases.run(0x8AF9, [(0x8AF8, seen)], bc=(b << 8) | c)
    # generátor: ukazatel na hranách, různé meze a DE; ukázka čte ROM
    for low in (0x00, 0x01, 0x40, 0x7F):
        for high in (0x00, 0x3F, 0x57, 0x7F, 0xB7, 0xFE, 0xFF):
            for acc in (0x00, 0x5A, 0xFF):
                for de in (0x0000, 0x0FF3, 0x0008, 0x0602, 0xFFFF):
                    for limit in (0x64, 0x01, 0x1E, 0xFF):
                        cases.run(0x96B1, [(0xB858, acc), (0xB859, low), (0xB85A, high)],
                                  a=limit, de=de)
    for n in range(0, 300, 7):
        cases.run(0x96B1, [(0xB77D, 1), (0xB77E, n & 0xFF), (0xB77F, n >> 8)], a=0x64)
    for taken in range(0, 11):
        pokes = [(0xB8D5 + 8 * i, 1) for i in range(taken)]
        cases.run(0x8CE1, pokes, hl=0xB8D4)


def scroll(cases):
    """Krok krajiny `$9854` z připravených stavů: kde ho hra jednoho letu
    nedovede – nebezpečí u stropu 100, loď na různých místech proti raketám,
    výsadek 4. etapy z různých stavů generátoru, etapa 5 s `($B97C)` u konce."""
    mem = cases.m.sim.memory
    radars = [a for a in range(0xD0C3, 0xEAFD, 3) if mem[a] & 7 == 1]
    rockets = [a for a in range(0xD0C3, 0xEAFD, 3) if mem[a] & 7 == 2]

    def pointer(p):
        return [(0xB76A, p & 0xFF), (0xB76B, p >> 8)]

    # radar odchází vlevo: tam je to sloupec ukazatele, zpět o tři dál
    for back, shift in ((0, 0), (1, 9)):
        for radar in radars[::5]:
            for danger in (0, 62, 63, 98, 99, 100):
                for step in (1, 2, 0x20):
                    cases.run(G.SCROLL, pointer(radar + shift) + [(0xB771, back), (0xB7D2, danger),
                                                                  (0xB77C, step)], de=0x00F3)
    # raketa odchází vlevo
    for back, shift in ((0, 0), (1, 6)):
        for rocket in rockets[::9]:
            cases.run(G.SCROLL, pointer(rocket + shift) + [(0xB771, back)], de=0x00F3)
    # loď na síti míst, krajina od různých sloupců, různé stavy generátoru
    n = 0
    for p in range(0xD0C3, 0xEA40, 3 * 23):
        for back in (0, 1):
            for col in (0, 5, 10, 13):
                for y in (20, 60, 100, 140, 170):
                    n += 1
                    ship = row_address(y, col)
                    stage = 0x31 + (n % 5)
                    cases.run(G.SCROLL, pointer(p) + [
                        (0xB771, back), (0xB76D, stage), (0xBC4C, ship & 0xFF), (0xBC4D, ship >> 8),
                        (0xB858, (n * 37) & 0xFF), (0xB859, (n * 5) & 0x7F), (0xB85A, (n * 11) & 0xFF),
                        (0xB97C, 2 if n % 3 == 0 else 0x32)], de=(n * 29) & 0xFF)
    # výsadek 4. etapy: raketa přichází zprava, 30 % – hodně stavů generátoru
    for back in (0, 1):
        for rocket in rockets[::3]:
            # ukazatel před krokem: tam přijde raketa na pravý okraj ze sloupce
            # ukazatel + 64, zpět ze sloupce ukazatel − 66
            p = rocket - 3 * 64 if not back else rocket + 3 * 66
            if not 0xD0C3 <= p < 0xEA40:
                continue
            # všech 256 stavů střadače: los musí padnout i přesně na práh 30
            for seed in range(256):
                cases.run(G.SCROLL, pointer(p) + [(0xB771, back), (0xB76D, 0x34), (0xB858, seed),
                                                  (0xB859, 0x7F if seed & 1 else seed & 0x7F),
                                                  # liché: horní bajt přeteče a dolní jde ze $7F na 0
                                                  (0xB85A, 0xFF if seed & 1 else (seed * 7) & 0xFF)],
                          de=seed)


SETS = {'sprites': sprites, 'panel': panel, 'scroll': scroll}


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--set', choices=sorted(SETS))
    ap.add_argument('--out', default=os.path.join(L.ROOT, 'build', 'trace'))
    args = ap.parse_args()
    for name in ([args.set] if args.set else SETS):
        m = G.Machine()
        G.start_game(m)
        m.run(G.MAINLOOP, G.PLAY)
        cases = Cases(m)
        SETS[name](cases)
        cases.save(name, args.out)


if __name__ == '__main__':
    main()
