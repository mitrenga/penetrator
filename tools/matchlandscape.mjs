#!/usr/bin/env node
/**
 * Krajina: data a **krok krajiny po kroku** kódem, který jde do prohlížeče
 * (volný přepis, `app/penetratorLogic.js`), proti originálu.
 *
 *   ./tools/dumplandscape.py && ./tools/tracegame.py && ./tools/matchlandscape.mjs [--verbose]
 *
 * 1. `data/landscape.json` proti obrazu paměti z kazety (`build/trace/tape.bin`)
 *    a to, co z ní data odvozují (hranice etap, konce, počty objektů)
 * 2. scénáře `tools/tracegame.py` – hra (cesta tam pěti etapami, obrat, cesta
 *    zpět, konec mise, druhé kolo) a výcvik od každé etapy: `PenetratorLogic`
 *    začne ze stavu originálu na `$8886` a po každém kroku (`play`, `pass`,
 *    `turn`, `clearFlying`) se porovná **celá videopaměť, celá krajina
 *    (příznaky, dno, strop), proměnné, loď a seznamy** (`matchlib.mjs`
 *    `compareState`)
 *
 * 3. sada `scroll` z `tools/tracesprites.py`: krok krajiny `$9854` z připravených
 *    stavů, kam let scénářů nedojde – nebezpečí u stropu 100, loď na síti míst
 *    proti raketám, výsadek 4. etapy z různých stavů generátoru, oba směry
 *
 * Krok krajiny `$9854` nese i start raket, výsadek 4. etapy a nebezpečí. Generátor
 * náhody originálu převod nemá: čísla, která originál vylosoval, dostane ze
 * záznamu (`randomFeed`) a kontroluje se, že losuje stejněkrát, ve stejném
 * pořadí a se stejnou mezí.
 */
import { Counter, Trace, appData, tapeImage, runCases, casesTitle, segmentMemory, newLogic, inject, compareState, verbose } from './matchlib.mjs';

const counter = new Counter('matchlandscape');
const data = await appData();
const lists = data.panel.lists;

// --- 1. the data against the tape
{
  const tape = tapeImage();
  const memory = segmentMemory([data.landscape]);
  const segment = data.landscape.segments[0];
  const end = segment.address+data.landscape.columns*data.landscape.columnBytes;
  counter.compare(memory, tape, segment.address, end, 'data/landscape.json');
  const flags = (column) => tape[segment.address+3*column];
  const stage = [], last = [];
  for (let column = 0; column < data.landscape.columns; column++) {
    if (flags(column) & 0x40) { stage.push(column); }
    if (flags(column) & 0x80) { last.push(column); }
  }
  counter.check(JSON.stringify(stage) === JSON.stringify(data.landscape.boundaries.stage), () => 'hranice etap');
  counter.check(JSON.stringify(last) === JSON.stringify(data.landscape.boundaries.end), () => 'konce krajiny');
  data.landscape.objects.forEach((o) => {
    let radars = 0, rockets = 0;
    for (let column = o.from; column <= o.to; column++) {
      radars += (flags(column) & 3) === 1 ? 1 : 0;
      rockets += (flags(column) & 3) === 2 ? 1 : 0;
    }
    counter.check(radars === o.radars && rockets === o.rockets, () => `objekty sloupců ${o.from}–${o.to}`);
  });
  // what the port reads out of the file: the three arrays of the columns
  const logic = newLogic(data);
  for (let column = 0; column < data.landscape.columns; column++) {
    const a = segment.address+3*column;
    counter.check(logic.flags[column] === tape[a] && logic.floor[column] === tape[a+1]
                  && logic.ceiling[column] === tape[a+2], () => `sloupec ${column} po načtení`);
  }
  counter.section(`data/landscape.json × kazeta (${data.landscape.columns} sloupců)`);
}

// --- 2. the scenarios, step by step
const names = ['game', 'train1', 'train2', 'train3', 'train4', 'train5'];
for (const name of names) {
  const trace = new Trace(name);
  const reference = Uint8Array.from(trace.init);
  const logic = newLogic(data);
  inject(logic, reference, lists);
  const count = {play: 0, pass: 0, turn: 0, clearFlying: 0};
  let stopped = false, drawn = 0;
  trace.info.ops.forEach((op, index) => {
    trace.apply(reference);
    if (stopped) { counter.check(false, () => `${name} krok ${index}: převod skončil`); return; }
    // the numbers the original's generator drew in this step
    logic.randomFeed = (trace.info.randoms[index] || []).slice();
    drawn += logic.randomFeed.length;
    try {
      // the pass of M2: the picture alone (`scrollPass`); the whole pass is M3
      logic[op === 'pass' ? 'scrollPass' : op]();
      counter.check(logic.randomFeed.length === 0, () => `${name} krok ${index}: originál losoval víckrát než převod`);
    } catch (error) {
      stopped = true;
      counter.check(false, () => `${name} krok ${index} (${op}): ${error.message}`);
      return;
    }
    count[op]++;
    if (!compareState(logic, reference, lists, counter, `${name} krok ${index} (${op})`)) {
      // one wrong step would be counted in every step after it
      if (verbose) { console.log(`  ${name}: rozdíl v kroku ${index} (${op}), sloupec ${logic.position}`); }
      inject(logic, reference, lists);
    }
  });
  counter.section(`${name}: ${count.play} start, ${count.pass} průchodů, ${count.turn} obrat, losováno ${drawn}×`);
}

// --- 3. the step of the landscape from prepared states
counter.section(casesTitle('scroll', runCases('scroll', counter, data)));

counter.finish();
