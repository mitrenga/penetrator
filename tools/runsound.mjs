#!/usr/bin/env node
/**
 * **M6 – zvuk v aplikaci**: cesta, kterou zvuk jde v prohlížeči, pod Node –
 * worker → `AudioManager.hearFrame` → svision `ChipStream` → model beeperu
 * → vzorky.
 *
 *   ./tools/tracesound.py && ./tools/runsound.mjs [scénář …]
 *
 * `tools/matchsound.mjs` měří převod zvukových rutin proti originálu; tady
 * se měří, že **totéž dojde až do zvukového vlákna**:
 *
 * - **worker** (`app/gameWorker.js`, `headless`) hraje partii záznamu
 *   `build/trace/sound-*` (klávesy a čísla generátoru ze záznamu) a jeho
 *   snímky jdou do **`AudioManager.hearFrame`** (`app/audioManager.js`,
 *   načtený tak, jak ho načte prohlížeč)
 * - co správce zvuku pošle sběrnici `game` (`writeChip`), se porovná se
 *   záznamem originálu: **každý zápis každého volání `$A499`** – bajt
 *   a čas od začátku volání – a **každý zápis melodie**; snímek jde na své
 *   místo hodin hry a zápisy jdou v čase za sebou i přes hranice průchodů
 * - zápisy projdou **`ChipStream` s čipem `Beeper`** (svision) při 44,1 kHz
 *   tak, jak chodí ve hře (snímek přijde, když zvukové vlákno dojde na
 *   jeho místo hodin): proud se nesmí znovu ukotvit a hrana melodie musí
 *   padnout na vzorek, který jí patří
 * - **worklet**: soubory čipu, proudu a procesoru složené tak, jak je
 *   skládá `AudioChipHandler` (bez `export`), se musí dát spustit jako
 *   klasický skript a hrát
 * - melodie trvá tak dlouho, jak worker čeká (`WAITS`), a worker i správce
 *   zvuku hrají v mezihře tutéž (`TUNES`)
 * - vzorek dialogu SOUNDS jsou první noty melodie `P L A Y E R  n`
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import vm from 'node:vm';
import zlib from 'node:zlib';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const APP = path.join(ROOT, 'app');
await import(path.join(ROOT, 'app/svision/tools/nodeEnv.mjs'));
// the audio manager reads its slider out of a cookie
globalThis.document = globalThis.document || {};
if (!('cookie' in globalThis.document)) { globalThis.document.cookie = ''; }
const json = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));

const { AudioManager } = await import(path.join(APP, 'audioManager.js'));
const { BeeperSound } = await import(path.join(APP, 'beeperSound.js'));
const { RomLoader } = await import(path.join(APP, 'romLoader.js'));
const { ChipStream } = await import(path.join(APP, 'svision/js/audio/chip/chipStream.js'));
const { Beeper } = await import(path.join(APP, 'svision/js/audio/chip/beeper.js'));

let checks = 0, diffs = 0, shown = 0;
function check(ok, what) {
  checks++;
  if (!ok) {
    diffs++;
    if (shown++ < 40) { console.log('  ROZDÍL: '+(typeof what === 'function' ? what() : what)); }
  }
  return ok;
}
let c0 = 0, d0 = 0;
function section(title) {
  console.log(`${title.padEnd(64)} ${String(checks-c0).padStart(9)} kontrol, ${diffs-d0} rozdílů`);
  c0 = checks; d0 = diffs;
}

const WORKER = fs.readFileSync(path.join(APP, 'gameWorker.js'), 'utf8');
function newWorker() {
  const messages = [];
  const sandbox = {
    postMessage: (message) => messages.push(structuredClone(message)),
    setTimeout, clearTimeout, Date, Math, console, atob, Uint8Array,
    importScripts: (...files) => files.forEach((file) => {
      const name = path.join(APP, file.split('?')[0]);
      vm.runInContext(fs.readFileSync(name, 'utf8'), sandbox, {filename: name});
    })
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(WORKER, sandbox, {filename: 'gameWorker.js'});
  return {sandbox, send(message) { sandbox.onmessage({data: message}); }, take() { return messages.splice(0, messages.length); }};
}

/** the audio manager of the application, with the bus `game` caught */
function newManager() {
  const files = {sound: json('data/sound.json')};
  const app = {model: {loadDataFile: (key) => files[key] || null}};
  const manager = new AudioManager(app);
  manager.batches = [];
  manager.writeChip = (bus, batch) => { manager.batches.push({bus, batch}); };
  return manager;
}

const SAMPLE_RATE = 44100;
const PER_MS = BeeperSound.CLOCK/1000;
const data = {landscape: json('data/landscape.json'), sprites: json('data/sprites.json'),
              panel: json('data/panel.json'), global: json('data/global.json')};
const rom = [RomLoader.romFont()];
const wanted = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const names = ['game1', 'game2', 'game3', 'train1', 'train2', 'train3', 'train4', 'train5']
  .filter((n) => !wanted.length || wanted.includes(n))
  .filter((n) => fs.existsSync(path.join(ROOT, 'build/trace/sound-'+n, 'sound.json.gz')));
if (!names.length) { throw new Error('žádný záznam build/trace/sound-* (tools/tracesound.py)'); }

const options = AudioManager.GAME_OPTIONS;
check(options.rate*options.lines === BeeperSound.CLOCK, 'proud: jednotka zápisu je T-stav (rate × lines = 3 500 000)');
check(options.chip === 'Beeper' && fs.existsSync(path.join(APP, 'svision/js', options.chipSource)), 'čip Beeper je ve svision');

let totalWrites = 0, totalEdges = 0;
for (const name of names) {
  const dir = path.join(ROOT, 'build/trace/sound-'+name);
  const steps = json('build/trace/sound-'+name+'/steps.json');
  const sound = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, 'sound.json.gz'))));
  const tunes = {};
  sound.tunes.forEach((tune) => { tunes[tune[0]] = tune; });
  const randomFeed = [];
  steps.ops.forEach((op, index) => (steps.randoms[index] || []).forEach((drawn) => randomFeed.push(drawn)));

  const worker = newWorker();
  const manager = newManager();
  const stream = new ChipStream(new Beeper(options.clock, SAMPLE_RATE), SAMPLE_RATE, options);
  const out = new Float32Array(SAMPLE_RATE);
  // the sample every write is expected on, and what it leaves there
  let anchor = null, lastT = -1, lastSample = -1, edges = 0, level = 0;
  const expected = [];
  const renderTo = (sample) => {
    while (stream.samples < sample) {
      const count = Math.min(out.length, sample-stream.samples);
      const from = stream.samples;
      stream.render(out, 0, count);
      for (let i = 0; i < count; i++) {
        while (expected.length && expected[0][0] <= from+i) { level = expected.shift()[1]; }
        if (expected.length === 0 || expected[0][0] > from+i) {
          // between two writes the level is the last write's
          check(out[i] === level, () => `${name}: vzorek ${from+i} je ${out[i]}, má být ${level}`);
        }
      }
    }
  };
  worker.send({id: 'init', session: 1, initData: Object.assign({headless: true, data, rom, seed: 0, randomFeed},
                                                               steps.training ? {training: true, stage: steps.training} : {})});
  for (let index = 0; index < steps.ops.length; index++) {
    const op = steps.ops[index];
    const where = `${name} krok ${index} (${op})`;
    if (op === 'pass') {
      const raw = steps.keys[index];
      worker.send({id: 'controls', bomb: !!(raw & 0x80), right: !!(raw & 0x40), left: !!(raw & 0x20),
                   down: !!(raw & 0x10), up: !!(raw & 0x08)});
    }
    if (index > 0) { worker.send({id: 'tick'}); }
    const frame = worker.take()[0];
    if (!check(frame && frame.id === 'frame', `${where}: snímek`)) { break; }
    // the audio thread has come to the frame's place on the game's clock
    renderTo(Math.round(frame.clock*SAMPLE_RATE/1000));
    manager.batches.length = 0;
    manager.hearFrame(frame);
    const theirs = op === 'pass' ? (sound.calls[index] || []) : [];
    const tune = tunes[index];
    const batch = manager.batches.length ? manager.batches[0].batch : null;
    check(manager.batches.length === (theirs.length || tune ? 1 : 0), `${where}: ${manager.batches.length} dávek zápisů`);
    if (!batch) { continue; }
    check(manager.batches[0].bus === 'game' && batch.frame === frame.clock, `${where}: dávka jde na sběrnici game na místo hodin hry`);
    // the original's writes, call by call (or the tune's), in the batch's order
    const writes = batch.writes;
    let at = 0;
    const compare = (original, what) => {
      let start = null;
      for (let k = 0; k < original.length; k += 2, at++) {
        const w = writes[at];
        if (!check(!!w, `${where}, ${what}: zápis ${k/2} chybí`)) { return; }
        if (start === null) { start = w[0]-original[k]; }
        check(w[0]-start === original[k] && w[2] === original[k+1] && w[1] === 0,
              () => `${where}, ${what}: zápis ${k/2} v ${w[0]-start} T bajt ${w[2]}, originál v ${original[k]} T bajt ${original[k+1]}`);
        const t = Math.round(frame.clock*PER_MS)+w[0];
        check(t > lastT, () => `${where}, ${what}: zápis ${k/2} není v čase za předchozím`);
        lastT = t;
      }
      return start;
    };
    if (tune) {
      const start = compare(tune[3], `melodie ${tune[1]}`);
      check(start === 0, `${where}: melodie začíná na místě snímku`);
      check(frame.tune === tune[1], `${where}: worker hlásí melodii '${frame.tune}', originál hraje '${tune[1]}'`);
    } else {
      theirs.forEach((call, i) => {
        const start = compare(call[3], `volání ${i+1}`);
        check(start >= Math.round(BeeperSound.SLOTS[i]*frame.passMs*PER_MS), `${where}, volání ${i+1}: nezačíná před svým místem v průchodu`);
      });
    }
    check(at === writes.length, `${where}: dávka má ${writes.length} zápisů, originál ${at}`);
    totalWrites += writes.length;
    // into the stream, as the worklet does it
    stream.frame(batch.frame, writes);
    if (anchor === null) { anchor = {sample: stream.anchor, frame: stream.anchorFrame}; }
    writes.forEach((w) => {
      // the stream's own arithmetic, so that a write half way between two samples rounds the same way
      const sample = Math.round(anchor.sample+(batch.frame-anchor.frame)*stream.samplesPerFrame+w[0]*(stream.samplesPerFrame/stream.lines));
      const value = (w[2] & 0x10) ? 1 : 0;
      if (expected.length && expected[expected.length-1][0] === sample) {
        expected[expected.length-1][1] = value;
      } else {
        expected.push([sample, value]);
      }
      edges++;
      lastSample = sample;
    });
  }
  renderTo(lastSample+SAMPLE_RATE);
  check(stream.reanchors === 0, `${name}: proud se znovu neukotvil (${stream.reanchors}×)`);
  check(stream.queue.length === 0 && expected.length === 0, `${name}: všechny zápisy se přehrály`);
  totalEdges += edges;
  section(`${name}: ${steps.ops.length} kroků, ${edges} zápisů do proudu, ${(stream.samples/SAMPLE_RATE).toFixed(1)} s zvuku`);
}

// --- the tunes last as long as the worker waits, and both play the same one
{
  const worker = newWorker();
  const manager = newManager();
  const beeper = manager.getBeeper();
  const CALL_T = 17;
  const waits = worker.sandbox.WAITS;
  [['player', 'player'], ['over', 'over'], ['bonus', 'mission'], ['mission', 'mission']].forEach(([interlude, tune]) => {
    check(worker.sandbox.TUNES[interlude] === tune && BeeperSound.TUNES[interlude] === tune, `mezihra ${interlude} hraje melodii ${tune}`);
    const length = beeper.tune(tune).length;
    check(waits[interlude] === length+CALL_T, `mezihra ${interlude}: worker čeká ${waits[interlude]} T, melodie ${length}+${CALL_T} T`);
  });
  // the sample of the SOUNDS dialog
  const whole = beeper.tune('player');
  const part = beeper.tune('player', AudioManager.SAMPLE_NOTES);
  check(part.writes.length > 100 && part.writes.length < whole.writes.length
        && part.writes.every((v, i) => v === whole.writes[i]), 'vzorek SOUNDS je začátek melodie PLAYER n');
  const sample = manager.volumeSample(SAMPLE_RATE, 0.1);
  const samples = sample && sample.pulses ? sample.pulses.reduce((n, p) => n+sample.fragments[p], 0) : 0;
  check(sample && sample.volume === 0.1 && samples > 0.5*SAMPLE_RATE && samples < 4*SAMPLE_RATE,
        `vzorek SOUNDS: pulzy pro svision, ${(samples/SAMPLE_RATE).toFixed(2)} s`);
  // the first pulse of the sample is the tune's first: the speaker on for its first width
  const first = part.writes[2]-part.writes[0];
  check(sample && Math.abs(sample.fragments[sample.pulses[0]]-first*SAMPLE_RATE/BeeperSound.CLOCK) <= 1, 'vzorek SOUNDS: první pulz má šířku prvního pulzu melodie');
  section(`melodie a čekání workeru, vzorek SOUNDS (${(samples/SAMPLE_RATE).toFixed(2)} s)`);
}

// --- the worklet as AudioChipHandler composes it
{
  const bundle = (file) => {
    const text = fs.readFileSync(path.join(APP, 'svision/js', file), 'utf8');
    const marker = '// begin code';
    const pos = text.indexOf(marker);
    let code = pos < 0 ? text : text.substring(pos+marker.length);
    code = code.replace(/^[ \t]*export[ \t]+default[ \t]+[^\n;]+;[ \t]*$/gm, '');
    return code.replace(/^([ \t]*)export[ \t]+/gm, '$1');
  };
  const parts = [options.chipSource, 'audio/chip/chipStream.js', 'audio/worker/chipProcessor.js'].map(bundle);
  parts.push(`registerChip(${JSON.stringify(options.chip)}, ${options.chip});\n`);
  const registered = {};
  const sandbox = {
    sampleRate: SAMPLE_RATE, Float32Array, Math, console,
    AudioWorkletProcessor: class { constructor() { this.port = {postMessage() {}}; } },
    registerProcessor: (processorName, cls) => { registered[processorName] = cls; }
  };
  vm.createContext(sandbox);
  let error = null;
  try {
    vm.runInContext(parts.join('\n'), sandbox, {filename: 'chipWorklet.js'});
  } catch (e) {
    error = e;
  }
  check(error === null && !!registered.ChipProcessor, `worklet se složí a zaregistruje (${error ? error.message : 'ok'})`);
  if (registered.ChipProcessor) {
    const processor = new registered.ChipProcessor({processorOptions: {chip: options.chip, clock: options.clock, rate: options.rate,
                                                                        lines: options.lines, latency: options.latency, maxLead: options.maxLead, gain: options.gain}});
    const beeper = new BeeperSound(json('data/sound.json'));
    const run = beeper.call({kind: 'engine', border: 0});
    const writes = [];
    for (let i = 0; i < run.writes.length; i += 2) { writes.push([run.writes[i], 0, run.writes[i+1]]); }
    processor.port.onmessage({data: {id: 'frame', frame: 0, writes}});
    let high = 0, rises = 0, before = 0;
    for (let quantum = 0; quantum < 60; quantum++) {
      const channel = new Float32Array(128);
      processor.process([], [[channel]]);
      channel.forEach((v) => { high += v; rises += v > before ? 1 : 0; before = v; });
    }
    // ★ the engine: two pulses of `$30` turns of DJNZ a call
    const width = Math.round((7+((0x30-1)*13+8)+13+11)*SAMPLE_RATE/BeeperSound.CLOCK);
    check(rises === 2 && Math.abs(high-2*width) <= 2, `worklet zahraje motor: 2 pulzy po ${width} vzorcích (bylo ${rises} pulzů, ${high} vzorků)`);
  }
  section('worklet složený jako v AudioChipHandler');
}

console.log(`zápisů do proudu ${totalEdges}`);
console.log(`runsound: ${checks} kontrol, **${diffs} rozdílů**`);
process.exit(diffs ? 1 : 0);
