#!/usr/bin/env node
/**
 * **Akceptace M6**: zvuk originálu zápis po zápisu proti kódu, který jde do
 * prohlížeče (`app/beeperSound.js` + stav zvuku v `app/penetratorLogic.js`).
 *
 *   ./tools/tracesound.py && ./tools/matchsound.mjs [--verbose] [scénář …]
 *
 * Záznamy `tools/tracesound.py` (`build/trace/sound-*`): partie originálu
 * bez záplat kódu jako u `matchrules`, a k nim **každý zápis zvukových
 * rutin na port `$FE`** s časem v T-stavech.
 *
 * Převod hraje tutéž partii **z dat** (`replayGame` – klávesy a čísla
 * generátoru ze záznamu; stav hry se po každém kroku porovná jako
 * v `matchrules`) a po každém průchodu se porovná:
 *
 * - **kolik volání `$A499` průchod měl** a **který zvuk** každé je (bomba,
 *   výbuch, střela, start rakety, šum výbuchu lodi, motor) – proti stavu
 *   originálu na vstupu volání, včetně toho, z čeho se zvuk počítá (bajty
 *   bomb, čítač střely, ukazatel šumu, border)
 * - **každý zápis na port**: čas od vstupu do rutiny v T-stavech a zapsaný
 *   bajt (reproduktor i bity borderu) – `BeeperSound.call()`
 * - **délka volání** v T-stavech (vstup → návrat do hlavní smyčky)
 *
 * U meziher **melodie**: která se hraje (`BeeperSound.TUNES`), každý její
 * zápis a celková délka – `BeeperSound.tune()`; délka se drží i proti času
 * mezihry, který měří `tracerules.py` (podle něj čeká worker).
 *
 * K tomu **rozložení volání v průchodu** (`BeeperSound.layout`): originál
 * zvukem hlavní smyčku drží, remake má průchod stejně dlouhý a čtyři
 * volání na něj pokládá. Kontroluje se proti své definici (volání začíná
 * ve svém místě průchodu, nebo až skončí předchozí; zápisy jdou v čase za
 * sebou) a místa `BeeperSound.SLOTS` proti průměru originálu z průchodů,
 * ve kterých hraje jen motor.
 *
 * `PEN_SOUND` / `PEN_LOGIC` = jiný soubor (zkouška nástroje záměrnou chybou).
 */
import { Counter, appData, replayGame, json, ROOT, verbose } from './matchlib.mjs';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const { BeeperSound } = await import(path.resolve(process.env.PEN_SOUND || path.join(ROOT, 'app/beeperSound.js')));

const counter = new Counter('matchsound');
// kontroly zvuku zvlášť: `replayGame` počítá do téhož počítadla i stav hry
let soundChecks = 0;
const check = (ok, what) => { soundChecks++; return counter.check(ok, what); };
const data = await appData();
const beeper = new BeeperSound(json('data/sound.json'));
const wanted = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const names = fs.readdirSync(path.join(ROOT, 'build/trace')).filter((d) => d.startsWith('sound-'))
  .map((d) => d.slice(6)).filter((n) => !wanted.length || wanted.includes(n)).sort();
if (!names.length) { throw new Error('žádný záznam build/trace/sound-* (tools/tracesound.py)'); }

// ★ průchod remaku: 70 ms (gameWorker.js `PASS_MS`)
const PASS_T = 70*3500;
// čas mezihry z `tracerules.py` (`times`) = `CALL` + melodie
const SPAN = {player: 'playerTune', over: 'overTune'};
const CALL_T = 17;

/** který zvuk volání je – ze stavu originálu na vstupu `$A499` */
function kindOf([first, second, blast, fired, launched, explosion]) {
  if (first || second) { return 'bomb'; }
  if (blast) { return 'blast'; }
  if (fired) { return 'shot'; }
  if (launched) { return 'launch'; }
  if (explosion) { return 'noise'; }
  return 'engine';
}

/** zápisy `[t, bajt, …]` proti záznamu; počítá každý zápis */
function compareWrites(mine, theirs, where) {
  check(mine.length === theirs.length, () => `${where}: ${mine.length/2} zápisů, originál ${theirs.length/2}`);
  const n = Math.min(mine.length, theirs.length);
  let reported = false;
  for (let i = 0; i < n; i += 2) {
    const same = mine[i] === theirs[i] && mine[i+1] === theirs[i+1];
    check(same || reported, () => `${where}: zápis ${i/2} v ${mine[i]} T bajt $${mine[i+1].toString(16)}, originál v ${theirs[i]} T bajt $${theirs[i+1].toString(16)}`);
    reported = reported || !same;       // jeden posun by se počítal v každém dalším zápisu
  }
}

const total = {passes: 0, calls: 0, writes: 0, tunes: 0, tuneWrites: 0, kinds: {}};
const slots = [0, 0, 0, 0];
let slotPasses = 0;
const lengths = {};
let overflow = 0, laidPasses = 0, longest = 0;
const tuneRuns = {};

for (const name of names) {
  const sound = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(ROOT, 'build/trace/sound-'+name, 'sound.json.gz'))));
  const interludes = {};
  let busy = 0;
  let info = null;
  const result = replayGame('sound-'+name, name, counter, data, (logic, op, index) => {
    interludes[index] = logic.interlude;
    if (op !== 'pass') {
      busy = 0;
      return;
    }
    const where = `${name} krok ${index}`;
    const theirs = sound.calls[index] || [];
    const mine = logic.sounds;
    check(mine.length === theirs.length, () => `${where}: převod má ${mine.length} volání zvuku, originál ${theirs.length}`);
    const runs = [];
    for (let i = 0; i < Math.min(mine.length, theirs.length); i++) {
      const [, length, state, writes] = theirs[i];
      const call = `${where}, volání ${i+1}`;
      const kind = kindOf(state);
      const s = mine[i];
      check(s.kind === kind, () => `${call}: převod hraje '${s.kind}', originál '${kind}'`);
      check(s.border === state[7], () => `${call}: border ${s.border}, originál ${state[7]}`);
      if (kind === 'bomb') {
        check(s.first === state[0] && s.second === state[1], () => `${call}: bomby ${s.first} / ${s.second}, originál ${state[0]} / ${state[1]}`);
      } else if (kind === 'shot') {
        check(s.fired === state[3], () => `${call}: střela ${s.fired}, originál ${state[3]}`);
      } else if (kind === 'noise') {
        check(s.pointer === state[6], () => `${call}: ukazatel šumu ${s.pointer}, originál ${state[6]}`);
      }
      const run = beeper.call(s);
      runs.push(run);
      check(run.length === length, () => `${call} (${s.kind}): délka ${run.length} T, originál ${length} T`);
      compareWrites(run.writes, writes, `${call} (${s.kind})`);
      total.calls++;
      total.writes += writes.length/2;
      total.kinds[kind] = (total.kinds[kind] || 0)+1;
      const l = lengths[kind] = lengths[kind] || {min: Infinity, max: 0};
      l.min = Math.min(l.min, length);
      l.max = Math.max(l.max, length);
    }
    // the calls laid over the remake's pass, against the definition
    const laid = BeeperSound.layout(runs, PASS_T, busy);
    let at = busy, last = -1, write = 0;
    runs.forEach((run, i) => {
      const start = Math.max(Math.round(BeeperSound.SLOTS[i]*PASS_T), at);
      for (let k = 0; k < run.writes.length; k += 2, write++) {
        const w = laid.writes[write];
        check(w && w[0] === start+run.writes[k] && w[1] === run.writes[k+1] && w[0] > last,
                      () => `${where}: rozložení, volání ${i+1}, zápis ${k/2}`);
        last = w ? w[0] : last;
      }
      at = start+run.length;
    });
    check(laid.busy === at && laid.writes.length === write, () => `${where}: rozložení končí v ${laid.busy} T, má v ${at} T`);
    laidPasses++;
    if (laid.busy > PASS_T) { overflow++; }
    longest = Math.max(longest, laid.busy);
    busy = laid.busy-PASS_T;
  });
  info = result.info;

  // where in a pass the original's calls start: the passes of the engine alone
  info.ops.forEach((op, index) => {
    const calls = sound.calls[index];
    if (op !== 'pass' || info.outcomes[index] !== 'pass' || !calls || calls.length !== 4
        || !['pass', 'start'].includes(info.ops[index-1]) || calls.some((c) => kindOf(c[2]) !== 'engine')) {
      return;
    }
    const start = info.at[index-1], length = info.at[index]-start;
    calls.forEach((c, i) => { slots[i] += (c[0]-start)/length; });
    slotPasses++;
  });

  // the tunes of the interludes
  const spans = {};
  sound.tunes.forEach(([index, tune, length, writes]) => {
    const where = `${name} krok ${index}: melodie '${tune}'`;
    const interlude = interludes[index];
    check(BeeperSound.TUNES[interlude] === tune, () => `${where}: převod je v mezihře '${interlude}' a hraje '${BeeperSound.TUNES[interlude]}'`);
    const run = tuneRuns[tune] = tuneRuns[tune] || beeper.tune(tune);
    check(run.length === length, () => `${where}: délka ${run.length} T, originál ${length} T`);
    compareWrites(run.writes, writes, where);
    // ... and the time the worker waits (tracerules.py `times`)
    const kind = interlude === 'bonus' ? 'bonusTune' : interlude === 'mission' ? 'missionTune' : SPAN[interlude];
    const n = spans[kind] = (spans[kind] || 0)+1;
    const span = (info.times[kind] || [])[n-1];
    check(span === length+CALL_T, () => `${where}: mezihra ${kind} trvá ${span} T, melodie ${length}+${CALL_T} T`);
    total.tunes++;
    total.tuneWrites += writes.length/2;
  });
  // every interlude of the game has its tune
  const expected = info.ops.filter((op, index) => ['player', 'bonus', 'over'].includes(op)
    || (op === 'pass' && info.outcomes[index] === 'mission')).length;
  check(sound.tunes.length === expected, () => `${name}: melodií ${sound.tunes.length}, meziher ${expected}`);
  total.passes += result.passes;
  counter.section(`${name}: ${result.passes} průchodů, ${Object.values(sound.calls).reduce((n, c) => n+c.length, 0)} volání zvuku, melodií ${sound.tunes.length}`);
}

// the places of the calls in a pass
const means = slots.map((s) => s/Math.max(1, slotPasses));
// (the means are those of all the records: not held with a choice of them)
(wanted.length ? [] : means).forEach((mean, i) => {
  check(Math.abs(mean-BeeperSound.SLOTS[i]) < 0.0005, () => `místo ${i+1}. volání v průchodu: převod ${BeeperSound.SLOTS[i]}, originál ${mean.toFixed(4)}`);
});

// the tunes whole
Object.keys(beeper.tunes).forEach((tune) => {
  const run = tuneRuns[tune] || beeper.tune(tune);
  check(!!tuneRuns[tune] || wanted.length > 0, () => `melodie '${tune}' v záznamech není`);
  console.log(`melodie ${tune}: ${run.writes.length/2} zápisů, ${run.length} T = ${(run.length/3500000).toFixed(2)} s`);
});

console.log(`průchodů ${total.passes}, volání zvuku ${total.calls} (${Object.keys(total.kinds).sort().map((k) => `${k} ${total.kinds[k]}`).join(', ')}), zápisů ${total.writes}; melodií ${total.tunes}, zápisů ${total.tuneWrites}`);
console.log('délka volání v T: '+Object.keys(lengths).sort().map((k) => `${k} ${lengths[k].min}–${lengths[k].max}`).join(', '));
console.log(`místa volání v průchodu originálu (${slotPasses} průchodů jen s motorem): ${means.map((m) => m.toFixed(4)).join(', ')}`);
console.log(`rozložení na průchod ${PASS_T} T: ${overflow} z ${laidPasses} průchodů přesáhlo do dalšího, nejdál ${longest} T`);
console.log(`z toho kontrol zvuku ${soundChecks} (zbytek je stav hry po každém kroku jako v matchrules)`);
counter.finish();
