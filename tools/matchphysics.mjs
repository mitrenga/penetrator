#!/usr/bin/env node
/**
 * **Akceptace M3**: hra průchod po průchodu kódem, který jde do prohlížeče
 * (volný přepis, `app/penetratorLogic.js`), proti originálu.
 *
 *   ./tools/tracephysics.py && ./tools/matchphysics.mjs [--verbose] [scénář …]
 *
 * Záznamy `tools/tracephysics.py` (`build/trace/phys-*`): originál dovedený
 * na start lodi `$8886` a pak jeho hlavní smyčka `$8902` rutinu po rutině
 * s klávesami pro každý průchod – loď, střely, bomby, krok krajiny, výbuchy,
 * kolize, zásahy objektů na zemi, body, hranice etap, ztráta lodi, konec
 * hry, zásah skladu, cesta zpět a konec mise.
 *
 * `PenetratorLogic` začne ze stavu originálu na `$8886` a dostane tytéž
 * klávesy a čísla, která originál vylosoval (`randomFeed`). Po každém kroku
 * se porovná **celá videopaměť, celá krajina, proměnné, loď, bomby, střely,
 * letící, výbuchy, stavba skladu a inkousty tabulek** (`matchlib.mjs`
 * `compareState` s `physics`) a to, čím průchod skončil (`outcome`).
 *
 * Kroky: `play` (start lodi), `pass` (průchod), `over` (průchod, kterým hra
 * končí – originál na `$8154`), `inject` (zápis do stavu originálu mimo
 * průchod: převod si stav vezme znovu), `shipStart` (start lodi `$8889` od
 * zapsaného kontrolního bodu), `turn` (obrat `$8A29`), `groundHits` (rutina
 * zásahů `$8F5D` volaná zvlášť z připraveného stavu).
 */
import { Counter, Trace, appData, newLogic, inject, compareState, verbose } from './matchlib.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './matchlib.mjs';

const counter = new Counter('matchphysics');
const data = await appData();
const lists = data.panel.lists;
const wanted = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const names = fs.readdirSync(path.join(ROOT, 'build/trace')).filter((d) => d.startsWith('phys-'))
  .map((d) => d.slice(5)).filter((n) => !wanted.length || wanted.includes(n)).sort();
if (!names.length) { throw new Error('žádný záznam build/trace/phys-* (tools/tracephysics.py)'); }

const total = {passes: 0};
for (const name of names) {
  const trace = new Trace('phys-'+name);
  const reference = Uint8Array.from(trace.init);
  const logic = newLogic(data);
  inject(logic, reference, lists);
  const seen = {};
  let stopped = false, drawn = 0, passes = 0, repaired = 0;
  trace.info.ops.forEach((op, index) => {
    // what the original's state says the pass came to
    const before = {lives: reference[0xB76C], stage: reference[0xB76D], back: reference[0xB771],
                    depots: reference[0xB779], explosion: reference[0xB7A5]};
    trace.apply(reference);
    if (stopped) { counter.check(false, () => `${name} krok ${index}: převod skončil`); return; }
    const where = `${name} krok ${index} (${op})`;
    logic.randomFeed = (trace.info.randoms[index] || []).slice();
    drawn += logic.randomFeed.length;
    let outcome = op;
    try {
      if (op === 'play') {
        logic.play();
      } else if (op === 'inject') {
        inject(logic, reference, lists);
      } else if (op === 'shipStart') {
        logic.shipStart();
      } else if (op === 'turn') {
        logic.turn();
      } else if (op === 'groundHits') {
        logic.groundHits();
      } else {
        passes++;
        // the pass of M3: no sound, no flight, no interlude (`physicsPass`)
        outcome = logic.physicsPass(trace.info.keys[index]);
        let expected = 'pass';
        if (op === 'over') {
          expected = 'over';
        } else if (before.explosion === 1) {
          expected = 'lost';
        } else if (reference[0xB779] !== before.depots) {
          expected = 'depot';
        } else if (reference[0xB771] !== before.back) {
          expected = 'mission';
        } else if (reference[0xB76D] !== before.stage) {
          expected = 'stage';
        }
        counter.check(outcome === expected, () => `${where}: průchod skončil '${outcome}', originál '${expected}'`);
      }
      counter.check(logic.randomFeed.length === 0, () => `${where}: originál losoval víckrát než převod`);
    } catch (error) {
      stopped = true;
      counter.check(false, () => `${where}: ${error.message}`);
      if (verbose) { console.log(error.stack); }
      return;
    }
    seen[outcome] = (seen[outcome] || 0)+1;
    if (!compareState(logic, reference, lists, counter, where, true)) {
      // one wrong step would be counted in every step after it
      if (verbose && repaired++ < 5) { console.log(`  ${name}: rozdíl v kroku ${index} (${op}), sloupec ${logic.position}, klávesy $${(trace.info.keys[index] || 0).toString(16)}`); }
      inject(logic, reference, lists);
    }
  });
  total.passes += passes;
  const c = trace.info.count;
  counter.section(`${name}: ${passes} průchodů (${Object.keys(seen).map((k) => `${k} ${seen[k]}`).join(', ')}), střel ${c.shots}, bomb ${c.bombs}, výbuchů ${c.blasts}, losováno ${drawn}×`);
}
console.log(`průchodů celkem ${total.passes}`);
counter.finish();
