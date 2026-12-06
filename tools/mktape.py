#!/usr/bin/env python3
"""Z kazety udělá podklady pro LOAD TAPE: `data/tape.json` a `data/loading.json`.

    ./tools/mktape.py [--dir data]

**`data/tape.json`** – šest bloků v pořadí kazety (`sources/docs/tape_layout.md`)
a u každého, **jak zní**: všechny jsou standardní (TZX ID `$10`), takže pilot,
synchronizace a bity jsou časování ROM (`SA-BYTES`): pulz pilotu 2168 T,
8063 pulzů před hlavičkou a 3223 před daty, synchronizace 667 / 735 T, bity
855 / 1710 T. Bajty nesou jen **tři hlavičky** (19 B s flagem a součtem).
BASIC a program `p` v datech nejsou – hrají se jako šum v časování bloku
(`app/audioManager.js`); `durationMs` je přitom z bajtů kazety, jak zní.

**`data/loading.json`** – co LOAD TAPE kreslí:

- `screen`: blok `s` tak, jak leží na pásce (flag, 6912 B úvodního obrázku,
  součet), base64 – zvuk bloku jsou právě tyhle bajty a obrázek z nich
  přibývá ve videopaměti bajt po bajtu
- `address`: kam ho BASIC nahrává (`LOAD "s"CODE 16384`, ne adresa z hlavičky)
- `basic`: co zavaděč v BASICu udělá s obrazovkou, **odečtené z jeho řádků**:
  `BORDER` / `PAPER` / `INK` před `CLS`, cyklus `POKE` přes atributy a `DF_SZ`
  (`POKE 23659,0` → hlášení ROM jde na řádek 23)
"""
import argparse, base64, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import penlib as L                                                # noqa: E402
import tapinfo                                                    # noqa: E402

ROM = {'pilot': 2168, 'sync': [667, 735], 'zero': 855, 'one': 1710}
ROM_PILOT_PULSES = {0x00: 8063, 0xFF: 3223}   # podle flagu: hlavička / data
DF_SZ = 23659
ATTRS = 0x5800


def tape():
    blocks = []
    for n, blk in enumerate(L.tzx_blocks(), 1):
        data = bytes(blk['raw'])
        if blk['id'] != 0x10 or not blk['ok']:
            raise SystemExit('blok %d: neni standardni blok se spravnym souctem' % n)
        out = {'block': n, 'flag': blk['flag'], 'length': len(data), 'pauseMs': blk['pause'],
               'pilot': ROM['pilot'], 'pilotPulses': ROM_PILOT_PULSES[blk['flag']],
               'sync': ROM['sync'], 'zero': ROM['zero'], 'one': ROM['one']}
        if blk['header']:
            h = blk['header']
            # ★ the only bytes of the tape in this file: the three headers
            out.update({'header': True, 'type': h['typeName'], 'name': h['name'],
                        'dataLength': h['length'], 'param1': h['param1'], 'bytes': data.hex()})
        ones = sum(bin(b).count('1') for b in data)
        tstates = (out['pilot'] * out['pilotPulses'] + sum(out['sync'])
                   + 2 * (ones * out['one'] + (8 * len(data) - ones) * out['zero']) + 945)
        out['durationMs'] = round(tstates / 3500)
        blocks.append(out)
    return {'blocks': blocks}


def basic():
    """Co BASIC dělá s obrazovkou – z jeho řádků, ne z hlavy."""
    text = {num: tapinfo.listing(body) for num, _, body in L.basic_lines(L.basic_block())}
    whole = ' '.join(text[n] for n in sorted(text))
    value = lambda m: int(m.group(1))                              # noqa: E731

    def one(pattern):
        m = re.search(pattern, whole)
        if not m:
            raise SystemExit('BASIC: nenasel jsem %r v %r' % (pattern, whole))
        return m

    num = r'[\d.]*\{=(\d+)\}'
    out = {'border': value(one(r'BORDER\s+' + num)),
           'paper': value(one(r'PAPER\s+' + num)),
           'ink': value(one(r'INK\s+' + num))}
    m = one(r'FOR\s+x=' + num + r'\s+TO\s+' + num + r'\s*:\s*POKE\s+x,' + num)
    first, last, val = int(m.group(1)), int(m.group(2)), int(m.group(3))
    if not (ATTRS <= first <= last < ATTRS + 768):
        raise SystemExit('BASIC: cyklus POKE mimo atributy')
    out['poke'] = {'first': first - ATTRS, 'last': last - ATTRS, 'value': val}
    m = one(r'POKE\s+' + num + ',' + num + r'\s*:\s*PRINT\s+AT\s+' + num + ',' + num)
    if int(m.group(1)) != DF_SZ or int(m.group(2)) != 0:
        raise SystemExit('BASIC: cekam POKE 23659,0')
    # ★ DF_SZ = 0: the lower screen has no lines, so the ROM's `Bytes: name`
    # is printed in the main screen below `PRINT AT 22,0` - on row 23
    out['messageRow'] = int(m.group(3)) + 1
    out['address'] = value(one(r'LOAD\s+"s"\s*CODE\s+' + num))
    return out


def loading():
    screen = L.tzx_blocks()[L.BLOCK_SCREEN]['raw']
    b = basic()
    address = b.pop('address')
    if address != L.SCREEN:
        raise SystemExit('BASIC nahrava obrazek na %d' % address)
    return {'screen': base64.b64encode(bytes(screen)).decode('ascii'),
            'address': address, 'basic': b}


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--dir', default=os.path.join(L.ROOT, 'data'))
    args = ap.parse_args()
    os.makedirs(args.dir, exist_ok=True)

    result = tape()
    dst = os.path.join(args.dir, 'tape.json')
    with open(dst, 'w') as f:
        json.dump(result, f, indent=1)
        f.write('\n')
    for b in result['blocks']:
        print('%d  %-10s %6d B  pilot %4d×%d T  %6d ms  pauza %d ms%s'
              % (b['block'], (b.get('name') or '').strip() or '-', b['length'],
                 b['pilotPulses'], b['pilot'], b['durationMs'], b['pauseMs'],
                 '  (bajty v datech)' if 'bytes' in b else ''))
    print('-> %s' % dst)

    result = loading()
    dst = os.path.join(args.dir, 'loading.json')
    with open(dst, 'w') as f:
        json.dump(result, f, indent=1)
        f.write('\n')
    print('blok s %d B na $%04X, BASIC %r' % (len(base64.b64decode(result['screen'])),
                                             result['address'], result['basic']))
    print('-> %s' % dst)


if __name__ == '__main__':
    main()
