#!/usr/bin/env node
/**
 * Sprity a kreslení kódem, který jde do prohlížeče (volný přepis,
 * `app/landscapeRenderer.js`), proti originálu.
 *
 *   ./tools/dumpsprites.py && ./tools/tracesprites.py && ./tools/matchsprites.mjs [--verbose]
 *
 * 1. `data/sprites.json` proti obrazu paměti z kazety: celý úsek
 *    `$BC4B`–`$CEFF` a každá tabulka (atribut, odkaz, 10 fází se šířkou
 *    a výškou) znovu přečtená z kazety
 * 2. sada `sprites` z `tools/tracesprites.py`: **každá fáze každé tabulky** na
 *    síti pozic rutinami `$9FA8`, `$A00C` (ořez vpravo) a `$A07E` (atributy),
 *    úsečka krajiny `$96F9` a první kresba obrazovky `$9DE0` – po každém
 *    volání **celá videopaměť**, krajina, proměnné, loď a seznamy
 *    (`matchlib.mjs` `compareState`) a registry, které mají v převodu protějšek
 */
import { Counter, LandscapeRenderer, PenetratorLogic, appData, tapeImage, runCases, casesTitle, segmentMemory } from './matchlib.mjs';

const counter = new Counter('matchsprites');
const data = await appData();

// --- 1. the data against the tape
{
  const tape = tapeImage();
  const memory = segmentMemory([data.sprites]);
  const segment = data.sprites.segments[0];
  const length = atob(segment.bytes).length;
  counter.compare(memory, tape, segment.address, segment.address+length, 'data/sprites.json');
  const word = (a) => tape[a] | (tape[a+1] << 8);
  let phases = 0;
  data.sprites.tables.forEach((table) => {
    const t = table.address;
    counter.check(tape[t] === table.attribute, () => `tabulka ${t}: atribut`);
    counter.check(word(t+1) === table.link, () => `tabulka ${t}: odkaz`);
    counter.check(table.phases.length === 10, () => `tabulka ${t}: 10 fází`);
    table.phases.forEach((phase, index) => {
      const pointer = word(t+3+2*index);
      counter.check(pointer === (phase ? phase.address : 0), () => `tabulka ${t} fáze ${index}: ukazatel`);
      if (phase) {
        phases++;
        counter.check(tape[pointer] === phase.width && tape[pointer+1] === phase.height,
                      () => `tabulka ${t} fáze ${index}: rozměry`);
      }
    });
  });
  data.sprites.radarTables.forEach((t, index) => {
    counter.check(word(0xC77D+2*index) === t, () => `seznam radarů ${index}`);
  });
  // what the port reads out of the file: the bitmaps and the links
  const tables = LandscapeRenderer.parseSprites(data.sprites);
  data.sprites.tables.forEach((table) => {
    const parsed = tables[table.address];
    counter.check(parsed.link.address === word(table.address+1), () => `tabulka ${table.address}: odkaz po načtení`);
    table.phases.forEach((phase, index) => {
      if (!phase) { return; }
      const rows = parsed.phases[index].rows;
      counter.check(rows.length === phase.width*phase.height, () => `tabulka ${table.address} fáze ${index}: délka`);
      for (let i = 0; i < rows.length; i++) {
        counter.check(rows[i] === tape[phase.address+2+i], () => `tabulka ${table.address} fáze ${index}: bajt ${i}`);
      }
    });
  });
  // ★ `$C4D1`: the type of a launched rocket
  counter.check(tape[0xC4D1] === PenetratorLogic.prototype.rocketType, () => 'typ odstartované rakety');
  counter.section(`data/sprites.json × kazeta (${data.sprites.tables.length} tabulek, ${phases} fází)`);
}

// --- 2. the routines, case by case
counter.section(casesTitle('sprites', runCases('sprites', counter, data)));

counter.finish();
