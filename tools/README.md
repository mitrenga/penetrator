# Nástroje projektu

Prefixy podle `../../METHODOLOGY.md`: `dump*` (data z originálu),
`trace*` (záznam z běhu), `match*` (porovnání), `mk*` (artefakty),
`run*` (běh kódu aplikace bez prohlížeče), `*lib` (sdílené).

Spouští se z kořene projektu. SkoolKit je **sdílený** ve
`svision/sources/skoolkit` (R-008). Nástroje v Node jsou `*.mjs` a jako první
si berou `app/svision/tools/nodeEnv.mjs` (R-001); kód aplikace načítají
z `app/`, worker jako klasický skript.

| nástroj | co dělá |
|---|---|
| `penlib.py` | **jedno místo, kde je napsané, co je na kazetě** a jak se z ní skládá obraz paměti (`memory_image()`, `code_image()`, `loaded_screen()`), kde jsou kontrolní soubory |
| `tapinfo.py [--basic]` | vypíše kazetu blok po bloku a zavaděč v BASICu |
| `mksnapshot.sh` | kazeta → `build/penetrator.z80` na vstupu `$8000` (simulované nahrání pulz po pulzu, ne build) |
| `matchimage.py` | **akceptace M0**: obraz paměti bez pulzů × simulované nahrání × snapshot nahrávky RZX × druhý snapshot |
| `matchloading.py [--write]` | **akceptace M0**: úvodní obrázek – blok `s` × `.scr` × videopaměť po nahrání × snapshot RZX |
| `traceloading.py [--analyze]` | co je vidět při nahrávání pulz po pulzu, snímek po snímku |
| `playtrace.py` | běh originálu se skriptem kláves → snímky, výpisy RAM, mapa pokrytí |
| `playrzx.py [--loop --watch --shots --every]` | přehrání nahrávky RZX (cesta tam etapami 1–5) |
| `tracecadence.py [--demo --cmio --passes N --list]` | délka průchodu hlavní smyčky `$8902` v T-stavech |
| `tracestate.py` | které bajty programu se za běhu mění: proměnné × operandy instrukcí × krajina |
| `mkasm.py [--coverage] [--code-map] [--ctl-from-map]` | pokrytí, mapa kódu, vymezení editoru, disassembly → `sources/asm/` |
| `mkglobal.py` | start hry `$818E` → `data/global.json` (lodě, etapa, zdržení – operandy instrukcí) |
| `dumpscreen.py` | texty titulky, menu a výcviku a tahy kresleného nápisu → `data/screen.json` |
| `tracescreen.py` | běh originálu: nápis krok po kroku (`$82A3`), titulka, menu, výcvik → `build/ref/` |
| `matchscreen.mjs` | **akceptace M1**: `app/screenComposer.js` × `build/ref/` – 22 638 kontrol / 0; `PEN_COMPOSER` = jiný soubor (zkouška záměrnou chybou) |
| `dumpfireworks.py` | dráhy raket a jisker ohňostroje `$A550`, start, počty a meze z operandů → `data/fireworks.json` |
| `tracefireworks.py [--scenario NAME] [--list]` | běh originálu: ohňostroj `$A550` kolo po kole (videopaměť, stav raket a jisker, čísla generátoru, T-stavy) → `build/trace/fw-*/`; 5 scénářů (100 a 1000 kol, tři jiné stavy generátoru), pokrytí kódu ohňostroje 525 z 525 instrukcí |
| `matchfireworks.mjs` | **ohňostroj v About**: `app/fireworks.js` × `build/trace/fw-*/` po každém kole – 5 záznamů, 5 007 kol, 37 382 262 kontrol / 0; `PEN_FIREWORKS` = jiný soubor (zkouška záměrnou chybou) |
| `mktape.py` | kazeta → `data/tape.json` (šest bloků, hlavičky) a `data/loading.json` (blok `s`, čísla BASICu) |
| `matchtape.mjs` | **akceptace M1**: data × kazeta, pulzy `app/tapeSounds.js` × pulzy kazety, kroky `app/romLoader.js` × 319 snímků `traceloading` – 2 364 741 / 0; `PEN_LOADER` |
| `dumplandscape.py` | krajina `$D000`–`$EBBF` a starty etap → `data/landscape.json` |
| `dumpsprites.py` | tabulky spritů a fáze `$BC4B`–`$CEFF` → `data/sprites.json` |
| `dumppanel.py` | proměnné, barvy etap, texty panelu `$B76A`–`$B97C` a bajt ROM `$2C34` → `data/panel.json` |
| `tracegame.py [--scenario NAME] [--list]` | originál dovedený na `$8886`, pak jeho rutiny volané nástrojem: scénáře `game` (krajina tam, obrat, zpět, druhé kolo) a `train1`–`train5`; celá RAM po každém kroku jako rozdíl a **čísla, která vylosoval generátor** → `build/trace/<scénář>/` |
| `tracesprites.py [--set NAME]` | rutina po rutině z připravených stavů: sady `sprites` (`$9FA8`, `$A00C`, `$A07E`, `$96F9`, `$9DE0`), `panel` (`$965E`, `$8A56`, `$8889`, `$8B3B`, tisk, číslice, generátor) a `scroll` (krok krajiny `$9854`) → `build/trace/<sada>/` |
| `traceentities.py [--scenario NAME] [--list] [--jobs N]` | **nepřátelé po druzích** – originál běží sám jako v `tracerules.py`, záplatovaná jsou jen **data** před prvním průchodem (krajina jen s raketami / jen s radary, `Danger` a přírůstek, start cestou zpět, nízká jeskyně, dno na hranici řádku znaků, rakety navíc): 35 scénářů (`rockets*`, `follow*`, `half3`, `radars*`, `paras4*`, `narrow4`, `back*`, `shoot*`, `bomb*`, `ram*`, `dive1`, `low*`, `store5`, `full*`); **počítadla z registrů originálu** na 28 místech rozhodnutí (`entities`), plný seznam letících (`overflow`: co originál přepsal a co potom) → `build/trace/ent-<scénář>/`; vypíše **pokrytí instrukcí kódu nepřátel** (`build/coverage/entities.map`) |
| `matchentities.mjs` | **akceptace M5**: záznamy `ent-*` × `PenetratorLogic` – totéž co `matchrules` po každém kroku, 49 větví nepřátel, které v záznamech musí nastat, plný seznam – 517 015 312 / 0 na 36 126 průchodech |
| `matchlib.mjs` | společné pro `match*` M2: načtení klasických skriptů `app/`, **kde originál drží to, co volný přepis jmenuje** (`inject` = stav převodu z paměti originálu, `compareState` = porovnání), čítač kontrol, přehrání záznamu, **přehrání celé partie** (`replayGame` – smyčka `matchrules` a `matchentities`), tabulka rutin a jejich protějšků; `PEN_RENDERER`, `PEN_LOGIC` = jiný soubor (zkouška záměrnou chybou) |
| `matchlandscape.mjs` | **akceptace M2**: data × kazeta, scénáře `tracegame` a sada `scroll` × `app/penetratorLogic.js` – videopaměť, krajina a proměnné po každém kroku – 457 201 515 / 0 |
| `matchsprites.mjs` | **akceptace M2**: data × kazeta, sada `sprites` – 1 504 094 638 / 0 |
| `matchpanel.mjs` | **akceptace M2**: data × kazeta, sada `panel`, start hry a výcviku jen z dat – 16 596 804 / 0 |
| `tracephysics.py [--scenario NAME] [--list]` | originál průchod po průchodu, rutiny hlavní smyčky `$8946`–`$89BF` volané nástrojem bez záplat kódu, klávesy přes porty: scénáře `fly1`–`fly5` (pilot čtoucí krajinu), `wild1`–`wild5`, `calm`, `game` (do GAME OVER), `bonus`, `bonus0`, `edge`, `slope`, `depot` (sklad, obrat, cesta zpět, konec mise) → `build/trace/phys-<scénář>/`; vypíše **pokrytí instrukcí kódu M3** (`build/coverage/physics.map`) |
| `matchphysics.mjs` | **akceptace M3**: záznamy `phys-*` × `PenetratorLogic.pass()` – po každém průchodu celá videopaměť, krajina, proměnné, loď, střely, bomby, výbuchy, sklad, skóre – 264 438 344 / 0 na 18 170 průchodech |
| `tracerules.py [--scenario NAME] [--list] [--jobs N]` | **celé partie originálu, který běží sám** (kód bez záplat, nástroj se jen dívá na `PC`): nahrávka `rzx`, hry `game1`–`game3`, výcvik `train1`–`train5`, `stages`, `back`, `rounds`, `bonus105`, `bonus120` (starty jinde záplatou **dat**); celá RAM na začátku každého průchodu a na místech, kde hra smyčku opouští, klávesy, čísla generátoru, časy mezihry v T-stavech, barvy blikání → `build/trace/rules-<scénář>/`; pokrytí kódu letu `$9497` (`build/coverage/rules.map`) |
| `matchrules.mjs` | **akceptace M4**: záznamy `rules-*` × `PenetratorLogic` startovaná jen z dat – po každém průchodu a po každé obrazovce mezihry celá videopaměť, krajina a stav, výsledek průchodu, vrstva krajiny, blikání – 307 357 395 / 0 na 21 388 průchodech |
| `runsmooth.mjs` | plynulý posuv zobrazení (`app/gameAreaEntity.js`) proti své definici, pixel po pixelu – 165 434 400 / 0 |
| `runworker.mjs` | **akceptace M1–M6**: `app/gameWorker.js` v atrapě workeru – protokol, ovládání, `P L A Y E R  1` a start, **worker proti záznamům `rules-game1`, `rules-train4` a `rules-rzx` krok po kroku** (obraz, stav, mezihry, skutečné čekání po každém kroku proti časům originálu, blikání 94 snímků, `BONUS POINTS`, `gameOver`; od M6 hodiny hry, zvuky průchodu a melodie mezihry ve snímku, rámeček pod melodií), výcvik, `immortal`, konec mise, semínko, hodiny a pauza v čekání – 53 808 / 0; `PEN_WORKER` |
| `dumpsound.py` | melodie přehrávače `$A385` (`$ECD0`–`$EF6A`, adresy z operandů vstupů) a úsek ROM, který čte šum výbuchu lodi (`$0401`–`$1F20`) → `data/sound.json` |
| `tracesound.py [--scenario NAME] [--list] [--jobs N]` | **zvuk originálu zápis po zápisu** – druhý průchod partií `tracerules.py` (originál běží sám, kód bez záplat; 11 scénářů bez `rzx`): ke každému volání `$A499` stav na vstupu, čas, zápisy na port `$FE` [T od vstupu, bajt] a délka; totéž ke každé melodii → `build/trace/sound-<scénář>/` (`sound.json.gz` vedle záznamu partie); vypíše **pokrytí zvukového kódu** (`build/coverage/sound.map`) a kam až šum čte ROM |
| `matchsound.mjs` | **akceptace M6**: záznamy `sound-*` × `PenetratorLogic` (který zvuk volání je) a `app/beeperSound.js` (každý zápis na port a délka volání, melodie), rozložení volání na průchod proti své definici a místa volání proti průměru originálu – 249 749 147 / 0, z toho zvuk 1 960 242; `PEN_SOUND`, `PEN_LOGIC` |
| `runsound.mjs` | **zvuk v aplikaci** pod Node: worker hraje záznam, `AudioManager.hearFrame` jeho snímky, co odejde na sběrnici `game` × zápisy originálu; pak svision `ChipStream` s čipem `Beeper` vzorek po vzorku, worklet složený jako v `AudioChipHandler`, délky melodií × čekání workeru, vzorek dialogu SOUNDS – 38 043 325 / 0 |

Pořadí pro M1 od nuly: `mksnapshot.sh` → `traceloading.py` → `tracescreen.py`
→ `mkglobal.py`, `dumpscreen.py`, `mktape.py` → `matchscreen.mjs`,
`matchtape.mjs`, `runworker.mjs`.

Pořadí pro M2: `mksnapshot.sh` → `dumplandscape.py`, `dumpsprites.py`,
`dumppanel.py` → `tracegame.py`, `tracesprites.py` (do `build/trace/`)
→ `matchlandscape.mjs`, `matchsprites.mjs`, `matchpanel.mjs`, `runworker.mjs`.
`--verbose` u `match*` vypíše čísla po částech.

Pořadí pro M3: `mksnapshot.sh` → `tracephysics.py` (všech 17 scénářů) → `matchphysics.mjs`, `runworker.mjs` (ten potřebuje i
`build/trace/game` z `tracegame.py`); regres M2 `matchlandscape.mjs`,
`matchsprites.mjs`, `matchpanel.mjs`, `runsmooth.mjs`.

Pořadí pro M4: `mksnapshot.sh` → `dumppanel.py` → `tracerules.py` (všech
14 scénářů, ≈ 3 minuty; potřebuje `sources/rzx/penetrator.rzx`) →
`matchrules.mjs`, `runworker.mjs`; regres `matchphysics.mjs` a M2.

Pořadí pro M6: `mksnapshot.sh` → `dumpsound.py` → `tracesound.py` (11
scénářů, ≈ 2 minuty na 6 jádrech) → `matchsound.mjs`, `runsound.mjs`,
`runworker.mjs`; regres `matchrules.mjs`, `matchentities.mjs`,
`matchphysics.mjs` a M2; ve svision `tools/checkaudio.mjs`.

Pořadí pro M5: `mksnapshot.sh` → `traceentities.py` (35 scénářů, ≈ 4 minuty
na 6 jádrech) → `matchentities.mjs`; regres `matchrules.mjs`,
`matchphysics.mjs` a M2.
