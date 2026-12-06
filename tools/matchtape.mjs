#!/usr/bin/env node
/**
 * LOAD TAPE: co remake zahraje a nakreslí, proti kazetě a nahrání originálu.
 *
 *   ./tools/mktape.py && ./tools/traceloading.py && ./tools/matchtape.mjs [--verbose]
 *
 * - `data/tape.json` (`tools/mktape.py`): délky šesti bloků a tři hlavičky
 *   jsou z TZX (`penlib.tzx_blocks()` přes `python3`), časování je ROM
 * - `data/loading.json`: blok `s` = bajty pásky
 * - ★ **pulzy**: zvuk každého bloku s bajty (`app/tapeSounds.js` – tři
 *   hlavičky a obrázek) **pulz po pulzu v T-stavech** proti pulzům spočteným
 *   z bajtů kazety; k tomu události: konec pilotu, bajt po bajtu (pořadí
 *   i hodnota), konec bloku
 * - ★ **videopaměť po krocích nahrávání**: `app/romLoader.js` prochází kroky
 *   ROM a BASICu (obrazovka BASICu, `Program: penetrator`, `CLEAR`, barvy,
 *   cyklus `POKE`, `Bytes: s`, obrázek bajt po bajtu, `Bytes: p`) a **každý
 *   snímek** simulovaného nahrání pulz po pulzu (`build/loading/`,
 *   `tools/traceloading.py`, 6912 B) musí být stav, kterým převod prochází,
 *   ve stejném pořadí – nebo stav uprostřed jednoho kroku (ROM zrovna maže
 *   nebo tiskne). Poslední snímek = obrazovka na vstupu do hry.
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
await import(path.join(ROOT, 'app/svision/tools/nodeEnv.mjs'));
const { RomLoader } = await import(path.join(ROOT, process.env.PEN_LOADER || 'app/romLoader.js'));
const { TapeSounds } = await import(path.join(ROOT, 'app/tapeSounds.js'));

const verbose = process.argv.includes('--verbose');
const ROM = {pilot: 2168, pulses: {0: 8063, 255: 3223}, sync: [667, 735], zero: 855, one: 1710, end: 945};
// at this sample rate a sample is a T state, so the pulse data are in T states
const T_RATE = 3500000;

let checks = 0, diffs = 0, shown = 0;
function count(ok, what) {
  checks++;
  if (!ok) {
    diffs++;
    if (verbose && what && shown++ < 40) { console.log('  '+(typeof what === 'function' ? what() : what)); }
  }
  return ok;
}
const hex = (bytes) => Buffer.from(bytes).toString('hex');
function section(title, c0, d0) {
  console.log(`${title.padEnd(66)} ${String(checks-c0).padStart(8)} kontrol, ${diffs-d0} rozdílů`);
}

function main() {
  const tape = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/tape.json'), 'utf8'));
  const loading = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/loading.json'), 'utf8'));
  const raw = JSON.parse(execFileSync('python3', ['-c',
    'import sys, json; sys.path.insert(0, "' + HERE + '"); import penlib as L; '
    + 'print(json.dumps([bytes(b["raw"]).hex() for b in L.tzx_blocks()]))'],
    {maxBuffer: 1 << 26})).map((h) => Buffer.from(h, 'hex'));

  // --- data/tape.json
  let c0 = checks, d0 = diffs;
  count(tape.blocks.length === raw.length, 'počet bloků');
  tape.blocks.forEach((block, i) => {
    count(block.length === raw[i].length, `blok ${i+1}: délka`);
    count(block.flag === raw[i][0], `blok ${i+1}: flag`);
    count(block.pilot === ROM.pilot && block.pilotPulses === ROM.pulses[block.flag], `blok ${i+1}: pilot`);
    count(block.sync[0] === ROM.sync[0] && block.sync[1] === ROM.sync[1], `blok ${i+1}: sync`);
    count(block.zero === ROM.zero && block.one === ROM.one, `blok ${i+1}: bity`);
    if (block.header) {
      count(block.bytes === hex(raw[i]), `blok ${i+1}: bajty hlavičky`);
    } else {
      count(block.bytes === undefined, `blok ${i+1}: bajty v datech být nemají`);
    }
  });
  section('data/tape.json proti kazetě (délky, časování, hlavičky)', c0, d0);

  // --- data/loading.json
  c0 = checks; d0 = diffs;
  const screenBlock = TapeSounds.base64(loading.screen);
  count(screenBlock.length === raw[3].length, 'blok s: délka');
  for (let i = 0; i < raw[3].length; i++) { count(screenBlock[i] === raw[3][i], `blok s: bajt ${i}`); }
  count(loading.address === 0x4000, 'blok s: adresa');
  section('data/loading.json = blok s kazety', c0, d0);

  // --- the pulses of the blocks with bytes
  const withBytes = {1: tape.blocks[0].bytes, 3: tape.blocks[2].bytes, 4: screenBlock, 5: tape.blocks[4].bytes};
  Object.keys(withBytes).map(Number).forEach((n) => {
    c0 = checks; d0 = diffs;
    const sound = TapeSounds.block(T_RATE, 1, tape.blocks[n-1], withBytes[n]);
    const bytes = raw[n-1];
    // what the tape is, straight from its bytes
    const want = new Array(ROM.pulses[bytes[0]]).fill(ROM.pilot);
    const pilotEnd = want.length;
    want.push(ROM.sync[0], ROM.sync[1]);
    const byteEnds = [];
    for (let i = 0; i < bytes.length; i++) {
      for (let b = 7; b >= 0; b--) {
        const t = (bytes[i] >> b) & 1 ? ROM.one : ROM.zero;
        want.push(t, t);
      }
      byteEnds.push(want.length);
    }
    want.push(ROM.end);
    count(sound.pulses.length === want.length, `blok ${n}: počet pulzů ${sound.pulses.length} / ${want.length}`);
    for (let i = 0; i < want.length; i++) {
      count(sound.fragments[sound.pulses[i]] === want[i], () => `blok ${n}: pulz ${i}`);
    }
    // the events: the end of the pilot, the content byte by byte, the end
    const events = sound.events || {};
    count(events[pilotEnd] && events[pilotEnd].id === 'tapePilotEnd' && events[pilotEnd].block === n, `blok ${n}: konec pilotu`);
    let seen = 0;
    for (let i = 1; i < bytes.length-1; i++) {
      const e = events[byteEnds[i]];
      count(e && e.id === 'tapeByte' && e.at === i-1 && e.value === bytes[i] && e.block === n, () => `blok ${n}: událost bajtu ${i-1}`);
      seen++;
    }
    const all = Object.keys(events).length;
    count(all === seen+2, `blok ${n}: ${all} událostí, čekám ${seen+2}`);
    const end = events[want.length];
    count(end && end.id === 'tapeBlockEnd' && end.block === n, `blok ${n}: konec bloku`);
    section(`blok ${n}: ${want.length} pulzů v T-stavech + ${seen+2} událostí`, c0, d0);
  });

  // --- the noise and the pilots of the blocks without bytes
  c0 = checks; d0 = diffs;
  [2, 6].forEach((n) => {
    const pilot = TapeSounds.pilot(T_RATE, 1, tape.blocks[n-1]);
    count(pilot.fragments[pilot.pulses[0]] === ROM.pilot && pilot.pulses.length === 1, `blok ${n}: pilot`);
    const noise = TapeSounds.noise(T_RATE, 1, tape.blocks[n-1]);
    count(noise.pulses.map((p) => noise.fragments[p]).join() === ROM.sync.join(), `blok ${n}: sync šumu`);
    count(noise.infinityRndPulses.fragments.map((p) => noise.fragments[p]).join() === [ROM.zero, ROM.one].join()
          && noise.infinityRndPulses.quantity === 2, `blok ${n}: bity šumu`);
  });
  section('bloky 2 a 6 bez bajtů: pilot a šum v časování ROM', c0, d0);

  // --- the screen, step by step, against the frames of the simulated load
  const dir = path.join(ROOT, 'build/loading');
  if (!fs.existsSync(dir)) {
    console.log('build/loading/ není (tools/traceloading.py) – videopaměť po krocích neporovnána');
    diffs++;
  } else {
    c0 = checks; d0 = diffs;
    const loader = new RomLoader(loading);
    const header = (n) => tape.blocks[n-1].name;
    // the steps in the order of the tape
    const steps = [() => loader.reset(), () => loader.programName(header(1)), () => loader.clear(), () => loader.colours()];
    for (let k = 0; k < loader.pokes(); k++) { steps.push(() => loader.poke(k)); }
    steps.push(() => loader.bytesHeader(header(3)));
    for (let i = 0; i < 6912; i++) { steps.push(() => loader.byte(i, screenBlock[i+1])); }
    steps.push(() => loader.bytesHeader(header(5)));

    let at = 0;
    let before = new Uint8Array(6912);
    const step = () => { before = loader.screen.slice(); steps[at++](); };
    step();
    const equal = (scr) => { for (let i = 0; i < 6912; i++) { if (scr[i] !== loader.screen[i]) { return false; } } return true; };
    // a frame caught inside a step: every byte is the old state's or the new one's
    const between = (scr) => { for (let i = 0; i < 6912; i++) { if (scr[i] !== loader.screen[i] && scr[i] !== before[i]) { return false; } } return true; };
    const frames = fs.readdirSync(dir).filter((n) => /^load\d+\.scr$/.test(n)).sort();
    let exact = 0, inside = 0, lost = 0, last = null;
    frames.forEach((name) => {
      const scr = fs.readFileSync(path.join(dir, name));
      const from = at, saved = loader.screen.slice(), savedBefore = before;
      let found = equal(scr) ? 'exact' : false;
      while (!found && at < steps.length) {
        step();
        found = equal(scr) ? 'exact' : (between(scr) ? 'inside' : false);
      }
      if (found === 'exact') { exact++; } else if (found === 'inside') { inside++; } else {
        // not a state of the loader: back to where the search began
        lost++;
        at = from; loader.screen.set(saved); before = savedBefore;
        if (verbose && shown++ < 40) { console.log(`  snímek ${name}: není stav převodu (od kroku ${from})`); }
      }
      for (let i = 0; i < 6912; i++) { checks++; }
      if (!found) { diffs += 6912; }
      last = scr;
    });
    count(at === steps.length, `převod má po posledním snímku ještě ${steps.length-at} kroků`);
    count(last && equal(last), 'poslední snímek není konečný stav převodu');
    section(`videopaměť: ${frames.length} snímků nahrání × 6912 B (${exact} stav, ${inside} uprostřed kroku)`, c0, d0);

    // --- the end: the screen the game starts on (tools/penlib.py loaded_screen)
    c0 = checks; d0 = diffs;
    const loaded = Buffer.from(execFileSync('python3', ['-c',
      'import sys; sys.path.insert(0, "' + HERE + '"); import penlib as L; '
      + 'sys.stdout.write(L.loaded_screen().hex())']).toString(), 'hex');
    for (let i = 0; i < 6912; i++) { count(loader.screen[i] === loaded[i], () => `konec: offset ${i}`); }
    count(loader.border === loading.basic.border, 'border po nahrání');
    section('konec nahrávání = obrazovka na vstupu $8000 (penlib)', c0, d0);
  }

  console.log(`matchtape: ${checks} kontrol, **${diffs} rozdílů**`);
  process.exit(diffs ? 1 : 0);
}

main();
