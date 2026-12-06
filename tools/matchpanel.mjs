#!/usr/bin/env node
/**
 * Panel, barvy etap a start lodi kódem, který jde do prohlížeče (volný přepis),
 * proti originálu.
 *
 *   ./tools/dumppanel.py && ./tools/tracegame.py && ./tools/tracesprites.py && ./tools/matchpanel.mjs [--verbose]
 *
 * 1. `data/panel.json` proti obrazu paměti z kazety: celý úsek
 *    `$B76A`–`$B97C`, texty, tabulka barev, bajt ROM `$2C34`; `data/global.json`
 * 2. sada `panel` z `tools/tracesprites.py`: řádek nebezpečí pro každou
 *    hodnotu a fázi blikání, barvy každé etapy, start lodi s každým počtem
 *    lodí, v každé etapě a oběma směry, místo startu, tisk fontem ROM,
 *    seznamy – po každém volání celá videopaměť, krajina, proměnné, loď
 *    a seznamy (`matchlib.mjs` `compareState`). Případy číslic `$8AF9`
 *    a generátoru `$96B1` protějšek nemají a přeskočí se (číslice měří
 *    start lodi s každým počtem lodí; generátor originálu převod nemá)
 * 3. **start hry z dat**: převod postavený jen z `data/*.json` a fontu ROM ze
 *    svision (to, co má worker v prohlížeči) → `newGame()` a `training(1…5)`
 *    proti originálu na prvním vstupu do hlavní smyčky
 */
import { Counter, Trace, appData, tapeImage, runCases, casesTitle, segmentMemory, newLogic, compareState, hex } from './matchlib.mjs';

const counter = new Counter('matchpanel');
const data = await appData();
const tape = tapeImage();

// --- 1. the data against the tape
{
  const memory = segmentMemory([data.panel]);
  const segment = data.panel.segments[0];
  const length = atob(segment.bytes).length;
  counter.compare(memory, tape, segment.address, segment.address+length, 'data/panel.json');
  const rom = data.panel.rom.segments[0];
  counter.check(memory[rom.address] === tape[rom.address], () => `bajt ROM ${hex(rom.address, 4)}`);
  Object.keys(data.panel.texts).forEach((name) => {
    const text = data.panel.texts[name];
    for (let i = 0; i < text.length; i++) {
      counter.check(tape[text.source+i] === text.text.charCodeAt(i), () => `text ${name} znak ${i}`);
    }
  });
  data.panel.colours.stages.forEach((stage, index) => {
    const row = data.panel.colours.table+5*index;
    ['ship', 'shots', 'landscape', 'radars', 'panel'].forEach((key, i) => {
      counter.check(tape[row+i] === stage[key], () => `barvy etapy ${index+1}: ${key}`);
    });
  });
  // ★ `$8AD1`: the play area takes the byte of the colours the ROM's
  // `$2C34` picks — the port has it as `landscape`
  counter.check((tape[rom.address] & 3) === 2, () => 'index barvy hrací plochy');
  data.panel.lists.forEach((list) => {
    counter.check(tape[list.address] === list.records, () => `seznam ${hex(list.address, 4)}`);
  });
  // data/global.json: the operands of the start $818E
  counter.check(tape[0x818F] === data.global.lives, () => 'global.json: lives');
  counter.check((tape[0x81AE] | (tape[0x81AF] << 8)) === data.global.delay, () => 'global.json: delay');
  counter.section('data/panel.json, data/global.json × kazeta');
}

// --- 2. the routines, case by case
counter.section(casesTitle('panel', runCases('panel', counter, data)).replace(/ \$[0-9A-F]{4}/g, ''));

// --- 3. a game and the trainings started from the data alone
{
  const starts = [['game', (logic) => { logic.newGame(); logic.showInterlude(); logic.resume(); }]];
  for (let stage = 1; stage <= 5; stage++) {
    starts.push(['train'+stage, (logic) => logic.training(stage)]);
  }
  starts.forEach(([name, start]) => {
    const trace = new Trace(name);
    const original = Uint8Array.from(trace.init);
    trace.apply(original);                  // the step `play`: the first $8902
    const logic = newLogic(data);
    start(logic);
    compareState(logic, original, data.panel.lists, counter, `start z dat ${name}`);
  });
  counter.section('start hry a výcviku 1–5 z dat × originál na $8902');
}

counter.finish();
