#!/usr/bin/env python3
"""Společné čtení kazety a obrazu paměti hry Penetrator.

Jedno místo, kde je napsané, co je na kazetě a kde v paměti co leží. Nástroje
`dump*`, `trace*` a `match*` to berou odsud, aby se ta znalost nemusela
opakovat (a rozcházet).

Kazetu popisuje `sources/docs/tape_layout.md`, původ souborů
`sources/docs/provenance.md`, mapu paměti `sources/docs/disasm_notes.md`.

Čtení TZX je převzaté z `f.i.r.e./tools/firelib.py` (ten z `bobbybearing`
a `thunderbirds`); je to čtvrtý konzument téhož kódu, takže je kandidát do
`svision/tools/retro/` (R-008).
"""
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# ★ předloha (operátor 2026-12-06)
TAPE = os.path.join(ROOT, 'sources', 'tape', 'Penetrator.tzx')
BUILD = os.path.join(ROOT, 'build')
# snapshot na vstupu do hry (tools/mksnapshot.sh)
SNAPSHOT = os.path.join(BUILD, 'penetrator.z80')


def _skoolkit():
    """SkoolKit vendorovaný ve svision (R-008), přes symlink `app/svision`,
    nebo – dokud projekt `app/` nemá – ze sdíleného checkoutu vedle."""
    for base in (os.path.join(ROOT, 'app', 'svision'),
                 os.path.join(ROOT, '..', 'svision')):
        p = os.path.join(base, 'sources', 'skoolkit')
        if os.path.isdir(p):
            return os.path.normpath(p)
    raise FileNotFoundError('SkoolKit ve svision/sources/skoolkit neni '
                            '(stahne ho svision/tools/retro/fetchsources.py)')


SKOOLKIT = _skoolkit()
# the shared offline tools of svision (scr2png, pngread …)
RETRO = os.path.normpath(os.path.join(SKOOLKIT, '..', '..', 'tools', 'retro'))
TAP2SNA = os.path.join(SKOOLKIT, 'skoolkit-10.1.data', 'scripts', 'tap2sna.py')

# --- kazeta -----------------------------------------------------------------

TYPES = {0: 'Program', 1: 'Number array', 2: 'Character array', 3: 'Bytes'}

ARCHIVE_INFO = {0x00: 'title', 0x01: 'publisher', 0x02: 'author', 0x03: 'year',
                0x04: 'language', 0x05: 'type', 0x06: 'price',
                0x07: 'loader', 0x08: 'origin', 0xFF: 'comment'}


def tzx_all_blocks(path=TAPE):
    """TZX → seznam **všech** bloků, i těch bez dat (archivní info)."""
    raw = open(path, 'rb').read()
    if raw[:8] != b'ZXTape!\x1a':
        raise ValueError('%s neni TZX' % path)
    out, i = [], 10
    while i < len(raw):
        bid = raw[i]
        offset = i
        i += 1
        if bid == 0x32:
            length = raw[i] | (raw[i + 1] << 8)
            body = raw[i + 2:i + 2 + length]
            info, k = {}, 1
            for _ in range(body[0]):
                tid, n = body[k], body[k + 1]
                info[ARCHIVE_INFO.get(tid, '%02X' % tid)] = body[k + 2:k + 2 + n].decode('latin1')
                k += 2 + n
            out.append({'id': bid, 'offset': offset, 'info': info})
            i += 2 + length
            continue
        if bid == 0x30:
            length = raw[i]
            out.append({'id': bid, 'offset': offset,
                        'text': raw[i + 1:i + 1 + length].decode('latin1')})
            i += 1 + length
            continue
        timing = None
        if bid == 0x10:
            pause = raw[i] | (raw[i + 1] << 8)
            length = raw[i + 2] | (raw[i + 3] << 8)
            i += 4
        elif bid == 0x11:
            h = raw[i:i + 18]
            w = lambda k: h[k] | (h[k + 1] << 8)   # noqa: E731
            timing = {'pilot': w(0), 'sync1': w(2), 'sync2': w(4), 'zero': w(6),
                      'one': w(8), 'pilotPulses': w(10), 'lastBits': h[12]}
            pause = w(13)
            length = h[15] | (h[16] << 8) | (h[17] << 16)
            i += 18
        else:
            # schválně spadne: blok, který se tiše přeskočí, je ztracený blok
            raise NotImplementedError('blok ID $%02X na offsetu %d' % (bid, offset))
        blk = raw[i:i + length]
        i += length
        acc = 0
        for b in blk[:-1]:
            acc ^= b
        flag, body = blk[0], blk[1:-1]
        header = None
        if flag == 0 and len(body) == 17:
            header = {
                'type': body[0],
                'typeName': TYPES.get(body[0], str(body[0])),
                'name': body[1:11].decode('latin1'),
                'length': body[11] | (body[12] << 8),
                'param1': body[13] | (body[14] << 8),
                'param2': body[15] | (body[16] << 8),
            }
        out.append({'id': bid, 'offset': offset, 'flag': flag, 'data': body,
                    'raw': blk, 'checksum': blk[-1], 'ok': acc == blk[-1],
                    'header': header, 'pause': pause, 'timing': timing})
    return out


def tzx_blocks(path=TAPE):
    """Jen bloky s daty ($10, $11), v pořadí na kazetě."""
    return [b for b in tzx_all_blocks(path) if b['id'] in (0x10, 0x11)]


# ★ Předloha má šest standardních bloků (ID $10): tři hlavičky a tři těla.
BLOCK_BASIC, BLOCK_SCREEN, BLOCK_CODE = 1, 3, 5

PROG = 23755            # začátek programu v BASICu (bez mikrodrivu)
SCREEN = 0x4000         # ★ `LOAD "s"CODE 16384` – hlavička říká $9C40
SCREEN_LEN = 6912
CODE = 0x8000           # ★ blok `p`: `$8000`–`$FFFF`
CODE_LEN = 0x8000
ENTRY = 0x8000          # ★ `PRINT USR 32768`

FRAME_T = 69888
INT_T = 32


def basic_block(path=TAPE):
    """★ Program `penetrator` tak, jak ho ROM nahraje na PROG."""
    blocks = tzx_blocks(path)
    assert blocks[0]['header'] and blocks[0]['header']['type'] == 0, blocks[0]
    return blocks[BLOCK_BASIC]['data']


def basic_lines(prog):
    """[(číslo řádku, adresa, tělo bez čísla, délky a koncového ENTER)]."""
    out, i = [], 0
    while i + 4 <= len(prog):
        num = (prog[i] << 8) | prog[i + 1]
        length = prog[i + 2] | (prog[i + 3] << 8)
        out.append((num, PROG + i, prog[i + 4:i + 4 + length]))
        i += 4 + length
    return out


def loading_screen(path=TAPE):
    """★ Blok `s`: 6912 B úvodního obrázku tak, jak jdou do videopaměti."""
    data = tzx_blocks(path)[BLOCK_SCREEN]['data']
    assert len(data) == SCREEN_LEN, len(data)
    return data


def code_image(path=TAPE):
    """★ Program `$8000`–`$FFFF` = blok `p` beze změny (kazeta nemá ochranu,
    program na ní leží nešifrovaný na svých adresách)."""
    data = tzx_blocks(path)[BLOCK_CODE]['data']
    assert len(data) == CODE_LEN, len(data)
    return data


# ★ Po obrázku tiskne ROM při `LOAD "p"CODE` na řádek 23 hlášení
# `Bytes: ` + jméno bloku doplněné na 10 znaků – 17 znaků přes spodní okraj
# obrázku, s atributem `$09` (modrá na modré; `BORDER 1: PAPER 1: INK 1`).
LOAD_MESSAGE_ROW = 23
LOAD_MESSAGE_ATTR = 0x09


def load_message(path=TAPE):
    """Text, který ROM vytiskne před blokem `p`."""
    return 'Bytes: ' + tzx_blocks(path)[BLOCK_CODE - 1]['header']['name']


def screen_cells(row, col):
    """Offsety osmi bajtů bitmapy znakové buňky ve videopaměti."""
    return [((row >> 3) << 11) | (line << 8) | ((row & 7) << 5) | col for line in range(8)]


def loaded_screen(path=TAPE):
    """★ Videopaměť na vstupu `$8000`: obrázek z bloku `s` přetištěný
    hlášením ROM (`load_message`, font ROM `$3D00`, atribut `$09`)."""
    scr = bytearray(loading_screen(path))
    rom = rom48()
    for col, ch in enumerate(load_message(path)):
        glyph = rom[0x3C00 + 8 * ord(ch):0x3C08 + 8 * ord(ch)]
        for a, b in zip(screen_cells(LOAD_MESSAGE_ROW, col), glyph):
            scr[a] = b
        scr[6144 + LOAD_MESSAGE_ROW * 32 + col] = LOAD_MESSAGE_ATTR
    return bytes(scr)


def memory_image(path=TAPE):
    """64K paměti na vstupu `$8000` složené z kazety **bez pulzů a bez CPU**:
    ROM 48K, videopaměť `loaded_screen()` a program z bloku `p`.
    Oblast `$5B00`–`$7FFF` (systémové proměnné, BASIC, zásobník ROM) je
    nulová – program do ní nesahá jinak než generátorem náhody
    (`sources/docs/disasm_notes.md` §5); co v ní po nahrání opravdu je, má
    snapshot `build/penetrator.z80`."""
    mem = bytearray(rom48()) + bytearray(0xC000)
    mem[SCREEN:SCREEN + SCREEN_LEN] = loaded_screen(path)
    mem[CODE:CODE + CODE_LEN] = code_image(path)
    return bytes(mem)


# --- kontrolní soubory (sources/docs/provenance.md) ----------------------------

# ★ druhý svědek programu: snapshot z archive.org (TOSEC `[a]`), stojí
# v ohňostroji po startu – týž program, liší se jen proměnné
Z80_A = os.path.join(ROOT, 'sources', 'snapshot', 'Penetrator_1982_Melbourne_House_a.z80')
# ★ JINÉ SESTAVENÍ programu (bez podpory joysticku Kempston, kód o 45 B
# kratší) – není svědek předlohy, jen doklad, že existují dvě verze
Z80_OTHER = os.path.join(ROOT, 'sources', 'snapshot', 'Penetrator_1982_Melbourne_House.z80')
# ★ nahrávka celé cesty tam (RZX Archive, hráč Daren, SPIN 0.5)
RZX = os.path.join(ROOT, 'sources', 'rzx', 'penetrator.rzx')


def rzx_snapshot(path=RZX):
    """(přípona, bajty) snapshotu vloženého v nahrávce RZX (blok `$30`)."""
    import zlib
    raw = open(path, 'rb').read()
    if raw[:4] != b'RZX!':
        raise ValueError('%s neni RZX' % path)
    i = 10
    while i < len(raw):
        bid = raw[i]
        length = int.from_bytes(raw[i + 1:i + 5], 'little')
        if bid == 0x30:
            flags = int.from_bytes(raw[i + 5:i + 9], 'little')
            ext = raw[i + 9:i + 13].rstrip(b'\0').decode()
            data = raw[i + 17:i + length]
            if flags & 2:
                data = zlib.decompress(data)
            return ext, data
        i += length
    raise ValueError('v %s neni snapshot' % path)


# --- pomůcky ------------------------------------------------------------------

def rom48():
    return open(os.path.join(SKOOLKIT, 'skoolkit', 'resources', '48.rom'), 'rb').read()


def skoolkit_path():
    import sys
    if SKOOLKIT not in sys.path:
        sys.path.insert(0, SKOOLKIT)


def snapshot_info(path=SNAPSHOT):
    skoolkit_path()
    from skoolkit.snapshot import Snapshot
    return Snapshot.get(path)


def ram(path=SNAPSHOT):
    """RAM `$4000`–`$FFFF` snapshotu jako bytes (48 KB)."""
    return bytes(snapshot_info(path).ram(-1))


def memory64(path=SNAPSHOT):
    """64K: ROM 48K + RAM snapshotu."""
    return rom48() + ram(path)


def disassemble(mem, start, end):
    """Řádky `ADDR  bajty  instrukce` z 64K obrazu `mem` (SkoolKit)."""
    import types
    skoolkit_path()
    from skoolkit.disassembler import Disassembler

    class Instr:
        def __init__(self, address, operation, data):
            self.address, self.operation, self.bytes = address, operation, data
            self.variant = 0

    cfg = types.SimpleNamespace(asm_hex=True, asm_lower=False, defb_size=8,
                                defm_size=66, defw_size=1, handle_rst=False,
                                imaker=Instr, opcodes='', wrap=False)
    out = []
    for i in Disassembler(list(mem), cfg).disassemble(start, end, 'h'):
        out.append('$%04X  %-12s %s' % (i.address, bytes(i.bytes).hex(), i.operation))
    return out
