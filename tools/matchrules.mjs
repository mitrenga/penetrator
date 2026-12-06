#!/usr/bin/env node
/**
 * **Akceptace M4**: celé partie originálu proti kódu, který jde do
 * prohlížeče (volný přepis, `app/penetratorLogic.js`).
 *
 *   ./tools/tracerules.py && ./tools/matchrules.mjs [--verbose] [scénář …]
 *
 * Záznamy `tools/tracerules.py` (`build/trace/rules-*`): originál **běží
 * sám** od menu – kód se nezáplatuje a hlavní smyčka se nevolá po rutinách;
 * nástroj se jen dívá. Je mezi nimi nahrávka RZX (partie člověka etapami
 * 1–5 po zničení skladu), hry z menu až po `GAME  OVER`, výcvik od každé
 * etapy, cesta zpět, konce misí a další kola.
 *
 * `PenetratorLogic` tu **nezačíná ze stavu originálu, ale z dat**
 * (`data/*.json` + font ROM): `newGame()` nebo `training(etapa)`. Dostane
 * klávesy každého průchodu a čísla, která originál vylosoval
 * (`randomFeed`), a po každém kroku se porovná **celá videopaměť, celá
 * krajina, proměnné, loď, bomby, střely, letící, výbuchy, stavba skladu,
 * inkousty tabulek a stav zvuku** (`matchlib.mjs` `compareState`) a to, čím
 * průchod skončil.
 *
 * Kroky: `start` (první průchod hlavní smyčkou po startu lodi – po
 * mezihře `resume()`), `pass` (průchod; končí-li mimo smyčku, je stav
 * z místa, kde ji originál opustil: `$8154` ztráta lodi, `$A107` sklad,
 * `$8A26` konec mise), `player` / `bonus` / `over` (obrazovka mezihry
 * hotová – `showInterlude()`), `inject` (záplata dat originálu mimo
 * průchod: převod si stav vezme znovu).
 *
 * K tomu se hlídá **vrstva krajiny** (co z bitmapy patří krajině – pro
 * plynulý posuv zobrazení): kdykoli nic neletí, nestřílí a nevybuchuje,
 * musí být zbytek hrací plochy jen loď.
 */
import { Counter, appData, replayGame, PenetratorLogic, ROOT } from './matchlib.mjs';
import fs from 'node:fs';
import path from 'node:path';

const counter = new Counter('matchrules');
const data = await appData();
const wanted = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const names = fs.readdirSync(path.join(ROOT, 'build/trace')).filter((d) => d.startsWith('rules-'))
  .map((d) => d.slice(6)).filter((n) => !wanted.length || wanted.includes(n)).sort();
if (!names.length) { throw new Error('žádný záznam build/trace/rules-* (tools/tracerules.py)'); }

const total = {passes: 0};
for (const name of names) {
  const {info, passes, seen, drawn} = replayGame('rules-'+name, name, counter, data);
  // the blinking after the depot: the length of a turn as the original has it
  (info.rzx ? [] : info.times.blinkTurn || []).forEach((turn) => {
    counter.check(turn === PenetratorLogic.BLINK.turn, () => `${name}: kolo blikání ${turn} T, převod ${PenetratorLogic.BLINK.turn} T`);
  });
  // ... and its colours: the border of every turn and the attributes the
  // turn before it left behind
  {
    const B = PenetratorLogic.BLINK;
    let turn = 0;
    (info.blinks || []).forEach(([border, attribute, uniform]) => {
      const where = `${name}: blikání, kolo ${turn}`;
      if (turn > 0) {
        // the turn before has written all its 768 cells by now
        const done = B.first+B.cell*767+(turn-1)*B.turn;
        counter.check(uniform === 1 && attribute === PenetratorLogic.blinkAttribute(done, 767)
                      && attribute === PenetratorLogic.blinkAttribute(done, 0),
                      () => `${where}: atributy po kole ${turn-1} $${attribute.toString(16)}, převod $${PenetratorLogic.blinkAttribute(done, 767).toString(16)}`);
      }
      if (border < 0) {
        counter.check(turn === B.turns && PenetratorLogic.blinkBorder(turn*B.turn) === 0,
                      () => `${where}: blikání skončilo po ${turn} kolech, převod jich má ${B.turns}`);
        turn = 0;
      } else {
        counter.check(border === PenetratorLogic.blinkBorder(turn*B.turn),
                      () => `${where}: border ${border}, převod ${PenetratorLogic.blinkBorder(turn*B.turn)}`);
        turn++;
      }
    });
  }
  total.passes += passes;
  const c = info.count;
  counter.section(`${name}: ${passes} průchodů (${Object.keys(seen).map((k) => `${k} ${seen[k]}`).join(', ')}), startů raket ${c.launched}, výsadků ${c.released}, losováno ${drawn}×`);
}
console.log(`průchodů celkem ${total.passes}`);
counter.finish();
