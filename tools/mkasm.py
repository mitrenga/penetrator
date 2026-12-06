#!/usr/bin/env python3
"""Disassembly hry Penetrator: obraz paměti → mapa kódu → SkoolKit `.ctl` → `.skool`.

    ./tools/mkasm.py                 # sources/asm/penetrator.skool z .ctl
    ./tools/mkasm.py --coverage      # sources/asm/coverage.map z běhů RUNS (minuty)
    ./tools/mkasm.py --code-map      # sources/asm/code.map: pokrytí + statický průchod
    ./tools/mkasm.py --ctl-from-map [--force]

Vstupem je RAM na vstupu do hry `$8000` (`build/penetrator.z80`,
tools/mksnapshot.sh); program je `$8000`–`$FFFF` a na kazetě leží stejně
(`sources/docs/tape_layout.md`).

`--coverage` sestaví mapu provedených adres ze skriptovaných běhů `RUNS`
(tools/playtrace.py) a z nahrávky RZX (tools/playrzx.py). `--code-map` k ní přidá **statický průchod**: od každé
provedené instrukce a od vstupů `ENTRIES` jde po `CALL` / `JP` / `JR` / `DJNZ`
dál, takže zachytí i větve, které běhy neprovedly. Nepřímé skoky (`JP (HL)`,
tabulky) statický průchod nevidí — ty dodává jen pokrytí. Výpis říká, kolik
bajtů programu je doloženě kód, a kolik z něj patří **editoru krajiny a kódu
kazety** (`EDITOR`), které se nepřevádějí (`ZADANI.md` §10/1).

`sources/asm/penetrator.ctl` je ručně udržovaný podklad: první podobu vyrobí
`--ctl-from-map` ze SkoolKit `sna2ctl.py`, co je ručně, se dopisuje a **znovu
se negeneruje** (bez `--force` to nástroj odmítne). `penetrator.skool` se
z `.ctl` dělá vždycky znovu.
"""
import argparse, os, re, subprocess, sys, types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import penlib as L   # noqa: E402

ORG = L.CODE
SNAPSHOT = L.SNAPSHOT
ASM = os.path.join(L.ROOT, 'sources', 'asm')
CTL = os.path.join(ASM, 'penetrator.ctl')
SKOOL = os.path.join(ASM, 'penetrator.skool')
COVERAGE = os.path.join(ASM, 'coverage.map')
CODEMAP = os.path.join(ASM, 'code.map')
BIN = os.path.join(L.BUILD, 'penetrator_code.bin')
SCRIPTS = os.path.join(L.SKOOLKIT, 'skoolkit-10.1.data', 'scripts')

# ★ klávesy (sources/docs/hw_notes.md): titulka čeká na libovolnou klávesu,
# menu ≈ od snímku 1300 (`1` / `2` hráči, `T` výcvik, `E` editor, `S` sirény,
# `L` nahrání krajiny); ve hře Q nahoru, A dolů, O vlevo, P vpravo, spodní
# řada střela. Bez klávesy v menu se po 10 000 průchodech spustí ukázková hra.
# (jméno, skript kláves, snímků)
_FLY = ','.join('%d:%d:%s' % (1900 + 40 * i, 1930 + 40 * i, 'QPAOQQAP'[(i * 5 + i // 3) % 8])
                for i in range(400)) + ',' + ','.join(
    '%d:%d:SPACE' % (a, a + 6) for a in range(1900, 18000, 14))
RUNS = [
    ('demo', '20:30:SPACE', 40000),
    ('game', '20:30:SPACE,1600:1610:1', 12000),
    ('fly', '20:30:SPACE,1600:1610:1,' + _FLY, 18000),
    ('two', '20:30:SPACE,1600:1610:2,' + _FLY, 18000),
    ('sirens', '20:30:SPACE,1500:1510:S,1600:1610:S', 2500),
] + [
    ('train%d' % n, '20:30:SPACE,1600:1610:T,1700:1710:%d,' % n + _FLY, 14000) for n in range(1, 6)
] + [
    ('editor', '20:30:SPACE,1600:1610:E,' + ','.join(
        '%d:%d:%s' % (1700 + 30 * i, 1715 + 30 * i, k) for i, k in enumerate(
            'C,ENTER,P,P,P,Q,Q,A,O,M,R,1,2,3,4,5,6,7,8,9,0,U,D,X,C,ENTER,T,ENTER'.split(','))), 4000),
    ('load', '20:30:SPACE,1600:1610:L,1700:1710:A,1750:1760:ENTER', 3000),
]

# vstupy, které nejsou cílem přímého skoku: start
# a čtyři rutiny velkých písmen obrazovky BONUS POINTS, volané `CALL` se samomodifikovaným operandem (`$A24C`)
ENTRIES = (0x8000, 0xA262, 0xA265, 0xA289, 0xA2AF)

# ★ editor krajiny a kód kazety – nepřevádí se (ZADANI.md §10/1): vstup editoru
# `$AEC0` (`E` v menu) a nahrání krajiny `$B525` (`L` v menu). Kód editoru je
# to, co je dosažitelné **jen** přes tyhle dva vstupy; běhy, které do nich
# jdou, se do pokrytí hry nepočítají.
EDITOR_ENTRIES = (0xAEC0, 0xB525)
EDITOR_RUNS = ('editor', 'load')

# ★ doložené rutiny (sources/docs/disasm_notes.md); doplňují se ručně do .ctl
NAMES = {
    0x8000: ('ENTRY', 'Vstup z BASICu: DI, čekání na klávesu nad úvodním obrázkem (§1)'),
    0x800E: ('RESTART', 'Kempston, SP = $FFFF, ohňostroj, nápis, menu (§1)'),
    0x806D: ('MENU', 'Smyčka menu INSTRUCTIONS: 1, 2, S, E, T, L; po 10 000 průchodech ukázka (§2)'),
    0x80D9: ('TRAINING', 'Výcvik: volba etapy 1–5, ENTER zpět (§2)'),
    0x8139: ('GAME', 'Hra jednoho / dvou hráčů: střídání záznamů $B780 / $B791 (§3)'),
    0x8228: ('DELAY', 'Zpožďovací smyčka BC × 26 T (§3)'),
    0x822E: ('CLS', 'Atributy z ($B7A7) | ($B7A8) a smazání bitmapy (§2)'),
    0x8251: ('LOGO', 'Kreslený nápis Penetrator z dat $EBC0, ENTER zrychlí (§2)'),
    0x8375: ('PRINT', 'Tisk C znaků z (HL) na adresu videopaměti DE (§2)'),
    0x837E: ('PUTCHAR', 'Tisk znaku A fontem ROM $3C00 + 8 × A na DE (§2)'),
    0x83DD: ('HISCORE', 'Konec hry: zápis do tabulky pěti nejlepších $87DE (§3)'),
    0x843D: ('INPUT_NAME', 'Vstup šesti znaků z klávesnice (§2)'),
    0x84AE: ('GETKEY', 'Čekání na klávesu, tabulky znaků $8519 / $8541 (§2)'),
    0x8824: ('KEMPSTON', 'Čtení portu $1F do operandu $8C3E: 0 = joystick připojen (§1)'),
    0x882C: ('DEMO_INIT', 'Ukázková hra: záznam kláves od $F000 (§3)'),
    0x8844: ('PLAY', 'Jedna loď hráče: obrazovka PLAYER n, pak hra (§3)'),
    0x8902: ('MAINLOOP', 'Hlavní smyčka hry – průchod = posun o sloupec (§3)'),
    0x8A56: ('STAGE_COLOURS', 'Barvy etapy z tabulky $B7AB, atributy hrací plochy (§4)'),
    0x8BB6: ('KEYS', 'Ovládání do ($B7A3): klávesy, Sinclair 1–5, Kempston; v ukázce záznam (§3)'),
    0x8CF1: ('SHIP_MOVE', 'Pohyb lodi podle ($B7A3) (§3)'),
    0x8DA3: ('ADD_SCORE', 'Přičtení bodů a bonusová loď (§3)'),
    0x8E32: ('COLLIDE', 'Kolize spritu s videopamětí: maska spritu AND obraz (§4)'),
    0x96AF: ('RANDOM', 'Generátor hry: ($B858) a ukazatel ($B859) přes celou paměť; v ukázce záznam (§5)'),
    0x96F9: ('LINE', 'Úsečka krajiny v jednom sloupci 4 px od výšky B k C, XOR (§4)'),
    0x9854: ('SCROLL', 'Posun krajiny o sloupec: 64 sloupců smazat a nakreslit XOR (§4)'),
    0x9DE0: ('SCREEN', 'Herní obrazovka: panel a první kresba krajiny (§4)'),
    0x9EFE: ('SHIP', 'Loď: pohyb a kresba, výbuch, ztráta lodi (§3)'),
    0x9FA8: ('SPRITE', 'Kresba spritu XOR z tabulky fází (§4)'),
    0xA07E: ('SPRITE_ATTR', 'Atributy pod spritem (§4)'),
    0xA385: ('TUNE', 'Přehrávač melodií beeperem z dat $ECD0 / $ED1D / $EDCE, blokuje (§6)'),
    0xA499: ('SOUND', 'Zvuk hry beeperem – čtyřikrát za průchod, blokuje (§6)'),
    0xA518: ('SIREN', 'Siréna menu; při ($B976) != 0 jen stejně dlouhé ticho (§6)'),
    0xA550: ('FIREWORKS', 'Ohňostroj: 8 raket $A5DF a 50 jisker $A677 (§2)'),
    0xABB5: ('RANDOM_FW', 'Generátor ohňostroje: ($ABB2) a ukazatel ($ABB3) přes ROM (§5)'),
    0xAEC0: ('EDITOR', 'Editor krajiny – NEPŘEVÁDÍ SE (§7)'),
    0xB525: ('TAPE_LOAD', 'Nahrání krajiny z kazety, ROM LD-BYTES – NEPŘEVÁDÍ SE (§7)'),
    0xB56D: ('TAPE_VERIFY', 'Ověření krajiny na kazetě – NEPŘEVÁDÍ SE (§7)'),
    0xB5CB: ('TAPE_SAVE', 'Uložení krajiny, ROM SA-BYTES – NEPŘEVÁDÍ SE (§7)'),
}


def run(script, *args, out=None):
    env = dict(os.environ, PYTHONPATH=L.SKOOLKIT)
    res = subprocess.run([sys.executable, os.path.join(SCRIPTS, script), *args],
                         env=env, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                         check=True)
    if out:
        open(out, 'wb').write(res.stdout)
    return res.stdout


def read_map(path):
    return {int(l[1:5], 16) for l in open(path) if l.startswith('$')}


def coverage():
    """Provedené adresy ze všech běhů RUNS."""
    import contextlib, io
    import playtrace
    addrs = set()
    for name, script, frames in RUNS:
        path = os.path.join(L.BUILD, 'coverage', name + '.map')
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with contextlib.redirect_stdout(io.StringIO()):
            playtrace.run(SNAPSHOT, frames, os.path.dirname(path), path,
                          playtrace.parse_script(script), (), None)
        got = read_map(path)
        print('  %-9s %5d snimku, %5d adres, novych %d' % (name, frames, len(got), len(got - addrs)))
        addrs |= got
    # celá cesta tam z nahrávky RZX (tools/playrzx.py)
    import playrzx
    if os.path.exists(playrzx.RZX):
        path = os.path.join(L.BUILD, 'coverage', 'rzx.map')
        playrzx.play(out=os.path.dirname(path), every=0, map_path=path)
        got = read_map(path)
        print('  %-9s %5s snimku, %5d adres, novych %d' % ('rzx', 'vse', len(got), len(got - addrs)))
        addrs |= got
    open(COVERAGE, 'w').write(''.join('$%04X\n' % a for a in sorted(addrs)))
    print('zapsano %s (%d adres, ROM %d)' % (
        COVERAGE, len(addrs), sum(1 for a in addrs if a < 0x4000)))


def static_closure(mem, starts, cut=()):
    """{adresa instrukce: délka} — statický průchod od `starts`; do adres
    `cut` se nevstupuje."""
    L.skoolkit_path()
    from skoolkit.disassembler import Disassembler

    class Instr:
        def __init__(self, address, operation, data):
            self.address, self.operation, self.bytes = address, operation, data
            self.variant = 0

    cfg = types.SimpleNamespace(asm_hex=True, asm_lower=False, defb_size=8, defm_size=66,
                                defw_size=1, handle_rst=False, imaker=Instr, opcodes='',
                                wrap=False)
    dis = Disassembler(list(mem), cfg)
    seen, todo = {}, list(starts)
    while todo:
        a = todo.pop()
        while a not in seen and a not in cut and ORG <= a < 0x10000:
            i = dis.disassemble(a, min(a + 4, 0x10000), 'h')[0]
            op = i.operation
            seen[a] = len(i.bytes)
            m = re.search(r'\$([0-9A-F]{4})$', op)
            if m and op.startswith(('CALL', 'JP ', 'JR ', 'DJNZ')):
                todo.append(int(m.group(1), 16))
            if op in ('RET', 'RETI', 'RETN') or op.startswith('JP (') \
                    or (op.startswith(('JP ', 'JR ')) and ',' not in op):
                break
            a += len(i.bytes)
    return seen


def code_map():
    mem = L.memory64(SNAPSHOT)
    cov = {a for a in read_map(COVERAGE) if a >= ORG}
    seen = static_closure(mem, sorted(cov) + list(ENTRIES))
    code = bytearray(0x10000)
    for a, n in seen.items():
        for k in range(n):
            code[a + k] = 1
    open(CODEMAP, 'w').write(''.join('$%04X\n' % a for a in sorted(seen)))
    covered = sum(seen[a] for a in cov if a in seen)
    total = 0x10000 - ORG
    print('zapsano %s: %d instrukci, %d B kodu z %d B programu ($%04X-$FFFF) = %.1f %%'
          % (CODEMAP, len(seen), sum(code), total, ORG, 100.0 * sum(code) / total))
    print('  z toho provedeno v bezich: %d instrukci, %d B' % (len(cov), covered))
    game_cov = set()
    for name in [r[0] for r in RUNS] + ['rzx']:
        if name not in EDITOR_RUNS and os.path.exists(os.path.join(L.BUILD, 'coverage', name + '.map')):
            game_cov |= {a for a in read_map(os.path.join(L.BUILD, 'coverage', name + '.map'))
                         if a >= ORG}
    game = static_closure(mem, sorted(game_cov) + list(ENTRIES), EDITOR_ENTRIES)
    editor = sorted(set(seen) - set(game))
    ed = sum(seen[a] for a in editor)
    print('  editor krajiny a kazeta (jen pres $AEC0 / $B525, neprevadi se): %d instrukci, %d B;'
          ' kod hry %d B = %.1f %% programu' % (len(editor), ed, sum(code) - ed,
                                                100.0 * (sum(code) - ed) / total))
    open(os.path.join(ASM, 'editor.map'), 'w').write(''.join('$%04X\n' % a for a in editor))
    run_ = []
    for a in editor:
        if run_ and a - run_[-1][1] <= 16:
            run_[-1][1] = a + seen[a] - 1
        else:
            run_.append([a, a + seen[a] - 1])
    print('  useky editoru: ' + ', '.join('$%04X-$%04X' % (s, e) for s, e in run_ if e - s >= 16))
    # souvislé úseky kódu a dat
    spans, a = [], ORG
    while a < 0x10000:
        b = a
        while b < 0x10000 and code[b] == code[a]:
            b += 1
        spans.append((a, b - 1, code[a]))
        a = b
    big = [(s, e, c) for s, e, c in spans if e - s + 1 >= 256]
    print('  useky >= 256 B:')
    for s, e, c in big:
        print('    $%04X-$%04X %6d B  %s' % (s, e, e - s + 1, 'kod' if c else 'data / neprovedeno'))
    return seen


def ctl_from_map(force):
    if os.path.exists(CTL) and not force:
        raise SystemExit('%s uz existuje a je rucne udrzovany – --force ho prepise' % CTL)
    raw = run('sna2ctl.py', '-h', '-o', '0x%04X' % ORG, '-m', CODEMAP, BIN).decode()
    head = ['; Penetrator (Philip Mitchell, Beam Software 1982) – disassembly $8000-$FFFF',
            '; na vstupu do hry (build/penetrator.z80, tools/mksnapshot.sh). Prvni podoba z mapy kodu',
            '; (tools/mkasm.py --ctl-from-map), dal rucne.']
    out, named = [], set()
    for l in raw.splitlines():
        if not l.strip():
            continue
        p = l.split()
        if len(p) >= 2 and p[0] in 'bcgistuw' and p[1].startswith('$'):
            a = int(p[1][1:], 16)
            if a in NAMES and a not in named:
                name, text = NAMES[a]
                out.append('@ $%04X label=%s' % (a, name))
                l = '%s $%04X %s' % (p[0], a, text)
                named.add(a)
        out.append(l)
    for a in sorted(set(NAMES) - named):      # jména uvnitř bloků: jen štítek
        out.append('@ $%04X label=%s' % (a, NAMES[a][0]))
    open(CTL, 'w').write('\n'.join(head + out) + '\n')
    print('zapsano %s (%d radku)' % (CTL, len(head + out)))


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--coverage', action='store_true')
    ap.add_argument('--code-map', action='store_true')
    ap.add_argument('--ctl-from-map', action='store_true')
    ap.add_argument('--force', action='store_true')
    args = ap.parse_args()
    if not os.path.isfile(SNAPSHOT):
        sys.exit('chybi build/penetrator.z80 - spust tools/mksnapshot.sh')
    os.makedirs(ASM, exist_ok=True)
    if args.coverage:
        coverage()
        return
    if args.code_map:
        code_map()
        return
    # obraz od ORG, aby sna2skool znal adresy (soubor .bin se čte od -o)
    open(BIN, 'wb').write(L.ram(SNAPSHOT)[ORG - 0x4000:])
    if args.ctl_from_map:
        ctl_from_map(args.force)
    run('sna2skool.py', '-H', '-o', '0x%04X' % ORG, '-c', CTL, BIN, out=SKOOL)
    n = sum(1 for _ in open(SKOOL))
    print('zapsano %s (%d radku)' % (SKOOL, n))


if __name__ == '__main__':
    main()
