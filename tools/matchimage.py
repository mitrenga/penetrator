#!/usr/bin/env python3
"""Obraz paměti z kazety bez pulzů proti simulovanému nahrání a proti
druhým svědkům programu.

    ./tools/matchimage.py

Akceptace M0 (`MILNIKY.md`). Kontroly, které musí dát **nulu**:

1. `penlib.memory_image()` (kazeta bez pulzů a bez CPU: blok `p` na `$8000`,
   blok `s` ve videopaměti přetištěný hlášením ROM) proti simulovanému
   nahrání pulz po pulzu kódem ROM (`build/penetrator.z80`,
   tools/mksnapshot.sh) na vstupu `$8000` – program `$8000`–`$FFFF`
   a videopaměť `$4000`–`$5AFF`.
2. Program ze **snapshotu nahrávky RZX** (`sources/rzx/penetrator.rzx`, PC
   `$800C` – čekání na klávesu nad úvodním obrázkem, hra ještě neběžela)
   proti programu z předlohy, `$8000`–`$FFFF`.

A kontroly, které nulu dát nemůžou a místo toho **třídí**:

3. **Snapshot** `sources/snapshot/Penetrator_1982_Melbourne_House_a.z80`
   (jiný soubor, stojí v ohňostroji po startu) proti programu z předlohy.
   Rozdíly se dělí podle mapy kódu (`sources/asm/code.map`, tools/mkasm.py
   --code-map) na „kód“ – bajt uvnitř instrukce, tedy samomodifikující se
   operand, nebo jiný program – a „stav“ – data. Kódové rozdíly se vypíšou
   všechny; **operační kód se lišit nesmí** (to už by byl jiný program
   a počítá se jako rozdíl).
4. `sources/snapshot/Penetrator_1982_Melbourne_House.z80` je **jiné
   sestavení** programu (bez joysticku Kempston); jen se vypíše, jak se
   liší – do kontrol se nepočítá.
"""
import collections, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import penlib as L   # noqa: E402

CODEMAP = os.path.join(L.ROOT, 'sources', 'asm', 'code.map')


def diff(a, b, base):
    return [base + i for i in range(len(a)) if a[i] != b[i]]


def spans(addrs, gap=1):
    out = []
    for a in addrs:
        if out and a - out[-1][1] <= gap:
            out[-1][1] = a
        else:
            out.append([a, a])
    return out


def code_bytes():
    """{adresa bajtu: adresa instrukce} z mapy kódu."""
    import mkasm
    mem = L.memory64()
    starts = sorted(int(l[1:5], 16) for l in open(CODEMAP) if l.startswith('$'))
    seen = mkasm.static_closure(mem, starts)
    out = {}
    for a, n in seen.items():
        for k in range(n):
            out[a + k] = a
    return out, mem


def snapshot_ram(data, ext):
    """RAM `$4000`–`$FFFF` ze snapshotu v paměti (přes dočasný soubor)."""
    import tempfile
    with tempfile.NamedTemporaryFile(suffix='.' + ext.lower()) as f:
        f.write(data)
        f.flush()
        info = L.snapshot_info(f.name)
        return bytes(info.ram(-1)), info


def main():
    checks = fails = 0

    def report(name, d, n):
        nonlocal checks, fails
        checks += n
        fails += len(d)
        print('%-66s %6d kontrol, %d rozdilu' % (name, n, len(d)))
        for s, e in spans(d)[:12]:
            print('    $%04X-$%04X' % (s, e))

    if not os.path.exists(L.SNAPSHOT):
        sys.exit('chybi %s - spust tools/mksnapshot.sh' % L.SNAPSHOT)
    ref = L.ram()
    info = L.snapshot_info()
    if info.pc != L.ENTRY:
        sys.exit('snapshot neni na vstupu $%04X' % L.ENTRY)
    mem = L.memory_image()
    code = L.code_image()
    report('1. bez pulzu x simulovane nahrani, program $8000-$FFFF',
           diff(mem[L.CODE:], ref[L.CODE - 0x4000:], L.CODE), L.CODE_LEN)
    report('1. bez pulzu x simulovane nahrani, videopamet $4000-$5AFF',
           diff(mem[0x4000:0x5B00], ref[:L.SCREEN_LEN], 0x4000), L.SCREEN_LEN)

    if os.path.exists(L.RZX):
        ext, data = L.rzx_snapshot()
        ram, rinfo = snapshot_ram(data, ext)
        report('2. snapshot nahravky RZX (PC $%04X) x predloha, $8000-$FFFF' % rinfo.pc,
               diff(ram[L.CODE - 0x4000:], code, L.CODE), L.CODE_LEN)
    else:
        print('2. chybi %s' % L.RZX)

    # 3. druhý svědek: třídění
    if os.path.exists(L.Z80_A):
        snap = L.ram(L.Z80_A)[L.CODE - 0x4000:]
        sinfo = L.snapshot_info(L.Z80_A)
        d = diff(snap, code, L.CODE)
        print('\n3. snapshot [a] (PC $%04X, SP $%04X) x predloha, $8000-$FFFF: %d B, shodnych %d, jinak %d'
              % (sinfo.pc, sinfo.sp, L.CODE_LEN, L.CODE_LEN - len(d), len(d)))
        if os.path.exists(CODEMAP):
            cb, m64 = code_bytes()
            in_code = [a for a in d if a in cb]
            data = [a for a in d if a not in cb]
            print('   stav (data): %d B v %d usecich' % (len(data), len(spans(data, 4))))
            for s, e in spans(data, 4):
                print('      $%04X-$%04X %4d B' % (s, e, e - s + 1))
            print('   kod (bajt uvnitr instrukce z mapy kodu): %d B' % len(in_code))
            opcodes = 0
            for a in in_code:
                ins = cb[a]
                text = L.disassemble(m64, ins, ins + 1)[0]
                role = 'operand' if a != ins else 'OPERACNI KOD'
                opcodes += a == ins
                print('      $%04X  kazeta $%02X  snapshot $%02X  %-12s %s'
                      % (a, code[a - L.CODE], snap[a - L.CODE], role, text[19:]))
            checks += L.CODE_LEN - len(d) + len(d)
            fails += opcodes
            print('   -> %d kontrol, rozdilu v operacnim kodu %d' % (L.CODE_LEN, opcodes))
        else:
            print('   (chybi %s — tools/mkasm.py --code-map; netridim)' % CODEMAP)
    else:
        print('3. chybi %s' % L.Z80_A)

    # 4. jiné sestavení: jen popis
    if os.path.exists(L.Z80_OTHER):
        other = L.ram(L.Z80_OTHER)[L.CODE - 0x4000:]
        d = diff(other, code, L.CODE)
        shift = collections.Counter()
        for a in range(0, L.CODE_LEN - 16, 16):
            k = other.find(code[a:a + 16])
            if k >= 0:
                shift[k - a] += 1
        land = diff(other[0x5000:0x6CD0], code[0x5000:0x6CD0], 0xD000)
        print('\n4. JINE SESTAVENI Penetrator_1982_Melbourne_House.z80 (nepocita se): jinak %d B'
              % len(d))
        print('   useky predlohy po 16 B nalezene s posunem: '
              + ', '.join('%+d B ×%d' % kv for kv in shift.most_common(5)))
        print('   krajina $D000-$ECCF: jinak %d B (%s)'
              % (len(land), ' '.join('$%04X' % a for a in land[:8])))
        print('   vstup: predloha  %s' % code[:17].hex(' '))
        print('          snapshot  %s' % other[:17].hex(' '))

    print('\nmatchimage: %d kontrol, %d rozdilu' % (checks, fails))
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
