#!/usr/bin/env node
/**
 * Obrazovky originálu mimo hru složené **kódem, který jde do prohlížeče**,
 * proti videopaměti běžícího originálu, bajt po bajtu.
 *
 *   ./tools/mksnapshot.sh && ./tools/dumpscreen.py && ./tools/tracescreen.py && ./tools/matchscreen.mjs [--verbose]
 *
 * `app/screenComposer.js` složí z `data/screen.json`:
 *
 * - **kreslený nápis** `Penetrator` převodem `$8251` / `$82A3` – **krok po
 *   kroku**: před každým z kroků stav rutiny (`HL`, `B`, `IX`) a otisk
 *   bitmapy (CRC-32) proti záznamu `tools/tracescreen.py`
 * - **titulku** (nápis + dva řádky textu), **menu** `INSTRUCTIONS` a obrazovku
 *   **výcviku** – všech 6912 bajtů každé
 *
 * Font je ROM: skladatel ho bere ze svision (`ZXFonts8x8`), originál z ROM
 * – shoda textů je tedy i kontrola, že svision má font ROM.
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
await import(path.join(ROOT, 'app/svision/tools/nodeEnv.mjs'));
const { ScreenComposer } = await import(path.join(ROOT, process.env.PEN_COMPOSER || 'app/screenComposer.js'));

// CRC-32 as Python's zlib.crc32 (Node 18 has none)
const CRC = new Uint32Array(256).map((_, n) => {
  for (let k = 0; k < 8; k++) { n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; }
  return n >>> 0;
});
function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) { c = CRC[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8); }
  return (c ^ 0xFFFFFFFF) >>> 0;
}

const verbose = process.argv.includes('--verbose');
const hex = (v, n = 2) => '$'+v.toString(16).toUpperCase().padStart(n, '0');

let checks = 0, diffs = 0, shown = 0;
function count(ok, what) {
  checks++;
  if (!ok) {
    diffs++;
    if (verbose && shown++ < 40) { console.log('  '+what()); }
  }
  return ok;
}
function section(title, c0, d0) {
  console.log(`${title.padEnd(58)} ${String(checks-c0).padStart(7)} kontrol, ${diffs-d0} rozdílů`);
}
function where(offset) {
  if (offset >= 0x1800) {
    const cell = offset-0x1800;
    return `atribut řádek ${cell >> 5} sloupec ${cell & 31}`;
  }
  const row = ((offset >> 11) << 3) | ((offset >> 5) & 7);
  return `bitmapa řádek ${row} linka ${(offset >> 8) & 7} sloupec ${offset & 31}`;
}
function compare(mine, name) {
  const want = fs.readFileSync(path.join(ROOT, 'build/ref', name+'.scr'));
  for (let i = 0; i < 6912; i++) {
    count(mine[i] === want[i], () => `${name}: ${where(i)}  mám ${hex(mine[i])} originál ${hex(want[i])}`);
  }
}

function main() {
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/screen.json'), 'utf8'));
  const ref = JSON.parse(fs.readFileSync(path.join(ROOT, 'build/ref/screens.json'), 'utf8'));
  const composer = new ScreenComposer(data);

  // --- the drawn title, step by step
  let c0 = checks, d0 = diffs;
  let screen = ScreenComposer.newScreen();
  composer.cls(screen, data.title.attribute);
  const state = composer.logoStart();
  const crc = () => crc32(screen.subarray(0, 0x1800));
  count(crc() === ref.blank, () => 'prázdná bitmapa před nápisem');
  ref.logoSteps.forEach(([hl, b, ix, sum], k) => {
    const more = composer.logoNext(state);
    count(more, () => `krok ${k}: převod skončil dřív`);
    count(state.hl === hl, () => `krok ${k}: HL ${hex(state.hl, 4)} originál ${hex(hl, 4)}`);
    count(state.b === b, () => `krok ${k}: B ${state.b} originál ${b}`);
    count(state.ix === ix, () => `krok ${k}: IX ${hex(state.ix, 4)} originál ${hex(ix, 4)}`);
    count(crc() === sum, () => `krok ${k}: bitmapa před krokem`);
    if (more) {
      composer.logoStep(screen, state);
    }
  });
  count(composer.logoStep(screen, state) === false, () => 'převod kreslí dál, originál skončil');
  section(`kreslený nápis $8251: ${ref.logoSteps.length} kroků (HL, B, IX, bitmapa)`, c0, d0);

  // --- the three screens
  for (const name of ref.screens) {
    c0 = checks; d0 = diffs;
    screen = ScreenComposer.newScreen();
    composer[name](screen);
    compare(screen, name);
    section(`obrazovka ${name} (6912 B)`, c0, d0);
  }

  console.log(`matchscreen: ${checks} kontrol, **${diffs} rozdílů**`);
  process.exit(diffs ? 1 : 0);
}

main();
