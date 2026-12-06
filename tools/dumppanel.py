#!/usr/bin/env python3
"""Z programu na kazetě vytáhne panel, barvy etap a proměnné hry → `data/panel.json`.

    ./tools/dumppanel.py [--dir data]

★ Hra drží stav, barvy a texty panelu v jednom úseku `$B76A`–`$B97C`
(`sources/docs/disasm_notes.md`, mapa paměti) a čte je **na adresách
originálu** – text `Ships   n` skládá přímo do textu řádku 23 (`$888D`),
skóre tiskne ze záznamu hráče. Do dat jde celý úsek tak, jak leží na kazetě
(`segments`), a vedle něj to, co z něj a z operandů kódu jde přečíst:

- `texts`   – texty panelu s adresou zdroje, cílovou adresou ve videopaměti
              a délkou z operandů před `CALL $8375`
- `colours` – tabulka barev pěti etap `$B7AB` (5 × 5 B) a papír etapy
              z operandů `$8A5A`–`$8A72`
- `lists`   – tři seznamy objektů (počet + záznamy po 8 B)
- `bonus`   – ★ obrazovka `BONUS POINTS` po zničení skladu (`$A138`–`$A229`):
              velké znaky po 9 B (`$A2CD`: číslice `0`–`9`, pak písmena),
              čtyři zvětšení (1×, 2×, 4×, 8× – rutiny `$A262`, `$A265`,
              `$A289`, `$A2AF`) a rozložení z operandů: kam který znak
              v jakém zvětšení, kam číslice bonusu a atribut obrazovky
- `rom`     – ★ bajt ROM `$2C34`, který `$8ADC` čte jako index barvy krajiny
              (`LD IX,$2C34`, `IX` se v cyklu neposouvá); jediný bajt ROM mimo
              font, který kreslení potřebuje

Meze úseku: první proměnná `($B76A)` a poslední `($B97C)`; za ní jsou data
ohňostroje.

Vstupem je blok `p` kazety (`penlib.code_image()`) a ROM 48K ze SkoolKitu.
"""
import argparse, base64, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import penlib as L                                                # noqa: E402

CODE = L.code_image()
LO, HI = 0xB76A, 0xB97D


def byte(a):
    return CODE[a - L.CODE]


def word(a):
    return byte(a) | (byte(a + 1) << 8)


def expect(a, *opcodes):
    got = tuple(byte(a + i) for i in range(len(opcodes)))
    if got != opcodes:
        raise SystemExit('$%04X: cekam %s, je %s' % (a, opcodes, got))


def printed(a, length_opcode=0x01):
    """`LD HL,text` / `LD DE,adresa` / `LD BC,délka` (nebo `LD C,délka`)."""
    expect(a, 0x21)
    expect(a + 3, 0x11)
    expect(a + 6, length_opcode)
    src, dst = word(a + 1), word(a + 4)
    n = word(a + 7) if length_opcode == 0x01 else byte(a + 7)
    return {'source': src, 'address': dst, 'length': n,
            'text': bytes(byte(src + i) for i in range(n)).decode('latin1')}


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--dir', default=os.path.join(L.ROOT, 'data'))
    args = ap.parse_args()

    texts = {
        'statusRow': printed(0x9DE3, 0x0E),      # Stage 1. Player -1- Score      0
        'dangerRow': printed(0x9E00, 0x0E),      # Danger                 Ships   4
        'dangerClear': printed(0x965E),          # 11 mezer přes RED ALERT
        'redAlert': printed(0x96A3),
        'player': printed(0x8851),               # P L A Y E R
        'demonstration': printed(0x8869),
        'gameOver': printed(0x83E7),             # ********** GAME  OVER **********
    }
    # ★ `$888D`: do textu řádku 23 se kopíruje ` Trainer `, nebo `Ships ` + číslo
    expect(0x888D, 0x11)
    expect(0x8890, 0x21)
    expect(0x8893, 0x01)
    texts['trainer'] = {'source': word(0x8891), 'target': word(0x888E), 'length': word(0x8894),
                        'text': bytes(byte(word(0x8891) + i) for i in range(word(0x8894))).decode('latin1')}
    expect(0x88A1, 0x21)
    expect(0x88A4, 0x01)
    texts['ships'] = {'source': word(0x88A2), 'target': word(0x888E), 'length': word(0x88A5),
                      'text': bytes(byte(word(0x88A2) + i) for i in range(word(0x88A5))).decode('latin1')}

    # ★ `$8A5A`–`$8A72`: papír etapy (LD B,n; CP '1'…'4'; poslední je etapa 5)
    papers = []
    for a in (0x8A5A, 0x8A60, 0x8A66, 0x8A6C, 0x8A72):
        expect(a, 0x06)
        papers.append(byte(a + 1))
    expect(0x8A8B, 0x11)                         # LD DE,$B7AB
    table = word(0x8A8C)
    colours = {'table': table, 'stages': []}
    for s in range(5):
        row = [byte(table + 5 * s + i) for i in range(5)]
        colours['stages'].append({'stage': s + 1, 'paper': papers[s], 'border': papers[s] >> 3,
                                  'ship': row[0], 'shots': row[1], 'landscape': row[2],
                                  'radars': row[3], 'panel': row[4]})
    expect(0x8AD7, 0xDD, 0x21)                   # LD IX,$2C34
    rom_address = word(0x8AD9)
    rom = L.rom48()

    # ★ `$A138`–`$A229`: BONUS POINTS. Každý znak je `LD HL,kam` / `LD DE,znak`
    # / `CALL zvětšení`; vstupy `$A242`, `$A23D`, `$A238`, `$A233` vybírají
    # rutinu řádku znaku (1×, 2×, 4×, 8×).
    scales = {0xA242: 1, 0xA23D: 2, 0xA238: 4, 0xA233: 8}

    def glyph_call(a, call=0xCD):
        expect(a, 0x21)
        expect(a + 3, 0x11)
        expect(a + 6, call)
        return {'address': word(a + 1), 'glyph': word(a + 4), 'scale': scales[word(a + 7)]}

    letters = [glyph_call(a) for a in range(0xA145, 0xA1A8, 9)]
    letters += [glyph_call(a) for a in range(0xA211, 0xA22C, 9)]
    expect(0xA1AE, 0x21)                         # LD HL,$A2C4: znaky číslic − 9
    expect(0xA1B1, 0x11)                         # LD DE,$0009
    digits, rows = word(0xA1AF) + word(0xA1B2), word(0xA1B2)
    expect(0xA1C0, 0x21)
    expect(0xA1C3, 0xC4)                         # CALL NZ: stovky jen nenulové
    expect(0xA1DB, 0x21)
    expect(0xA1DE, 0xC4)                         # CALL NZ: desítky jen nenulové
    expect(0xA1F0, 0x21)
    expect(0xA1F3, 0xCD)
    zeros = [glyph_call(a) for a in range(0xA1F6, 0xA211, 9)]
    if any(z['glyph'] != digits or z['scale'] != 4 for z in zeros):
        raise SystemExit('BONUS POINTS: tri nuly cekam jako znak 0 ve zvetseni 4')
    expect(0xA141, 0x36)                         # LD (HL),$87
    first, last = digits, max(l['glyph'] for l in letters) + rows
    bonus = {
        'attribute': byte(0xA142),
        'rows': rows,
        'digits': digits,
        'letters': letters,
        'number': {'scale': scales[word(0xA1C4)], 'hundreds': word(0xA1C1), 'tens': word(0xA1DC),
                   'units': word(0xA1F1), 'zeros': [z['address'] for z in zeros]},
        'segments': [{'address': first,
                      'bytes': base64.b64encode(bytes(byte(a) for a in range(first, last))).decode('ascii')}],
    }

    lists = []
    for a in (0xB85B, 0xB8D4, 0xB925):
        lists.append({'address': a, 'records': byte(a), 'recordBytes': 8})

    result = {
        'note': 'promenne hry, barvy etap, texty panelu a seznamy objektu $B76A-$B97C '
                '(tools/dumppanel.py)',
        'texts': texts,
        'colours': colours,
        'lists': lists,
        'bonus': bonus,
        'rom': {'note': 'bajt ROM 48K, ktery $8ADC cte jako index barvy krajiny',
                'segments': [{'address': rom_address,
                              'bytes': base64.b64encode(rom[rom_address:rom_address + 1]).decode('ascii')}]},
        'segments': [{'address': LO,
                      'bytes': base64.b64encode(bytes(byte(a) for a in range(LO, HI))).decode('ascii')}],
    }
    os.makedirs(args.dir, exist_ok=True)
    dst = os.path.join(args.dir, 'panel.json')
    with open(dst, 'w') as f:
        json.dump(result, f, indent=1)
        f.write('\n')
    for name, t in texts.items():
        print('%-14s $%04X -> $%04X  %2d  %r' % (name, t['source'], t.get('address', t.get('target')),
                                                  t['length'], t['text']))
    for c in colours['stages']:
        print('etapa %d: papir $%02X border %d, lod %d strely %d krajina %d radary %d panel %d'
              % (c['stage'], c['paper'], c['border'], c['ship'], c['shots'], c['landscape'],
                 c['radars'], c['panel']))
    print('BONUS POINTS: %d znaku, cislice $%04X, znaky $%04X-$%04X, atribut $%02X'
          % (len(letters), digits, first, last - 1, bonus['attribute']))
    print('ROM $%04X = $%02X (index %d)' % (rom_address, rom[rom_address], rom[rom_address] & 3))
    print('-> %s' % dst)


if __name__ == '__main__':
    main()
