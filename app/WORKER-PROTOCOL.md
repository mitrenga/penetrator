# Protokol mezi `gameModel.js` a `gameWorker.js`

Worker drží hru a tiká. Model do něj posílá jen vstupy a kreslí to, co
dostane zpátky (R-037: kreslí se na zprávu `frame`, smyčka modelu je
záloha).

## Stav: M6 – celá partie se zvukem

**Hra je volný přepis** (operátor 2026-12-06): `landscapeRenderer.js`
kreslí, `penetratorLogic.js` drží stav a pravidla (klasické skripty přes
`importScripts`), obojí postavené z `data/landscape.json`,
`data/sprites.json` a `data/panel.json` a z fontu ROM od modelu. Jeden tik =
jeden průchod hlavní smyčky originálu `$8902` (`PenetratorLogic.pass`):
řádek nebezpečí, loď, klávesy, střely, bomby, krok krajiny s raketami
a radary na zemi, výbuchy, kolize čtením obrazu, zásahy a body, stavba
a zničení skladu 5. etapy, konec etapy, ztráta lodi; od M4 i **let raket
a výsadku** (`$9497`) a stav zvuku (`$A499`, čtyřikrát za průchod); od M6
logika ke každému volání poznamená, **který zvuk to je**, a worker to pošle
ve snímku (`sounds`). Pulzy worker nedělá – viz Zvuk níž.

★ Originál z hlavní smyčky **odchází**: po ztrátě lodi na `P L A Y E R  n`
s melodií, po zničení skladu na blikání, ohňostroj a `BONUS POINTS`, po
misi na melodii, po poslední lodi na `GAME  OVER`. Logika to hlásí jako
`interlude` (`'player'` / `'bonus'` / `'mission'` / `'over'`) a worker z něj
udělá **mezihru**: frontu kroků „ukaž obrazovku, stůj tak dlouho jako
originál“ (níž). ★ Konec krajiny cesty tam je v originálu nedosažitelný (jeskyně se za
skladem zavírá); kdyby za něj hra přece došla, worker loď zničí.

## Hodiny: průchod hlavní smyčky

★ Originál běží se zakázaným přerušením a na snímek nečeká: průchod trvá
46–99 ms podle toho, kolik se kreslí, průměr **71,7 ms**
(`../sources/docs/hw_notes.md`, `tools/tracecadence.py`). ? Worker tiká
každých **`PASS_MS` = 70 ms** (operátor 2026-12-06) rekurzivním `setTimeout` s akumulátorem
(R-046), nejvýš čtyři průchody naráz po výpadku. ★ Od toho se odečítá, oč
je zdržení (★ `($B77A)`) kratší než na startu (`$0400`, po každé misi o `$0100`
méně, 26 T na jednotku – `$8228`): po první misi 70,1 ms. Mezi tímhle
a modelem délky průchodu rozhodne operátor (`../ZADANI.md` §10).

## Mezihry

Časy jsou ★ změřené na originálu v T-stavech (`tools/tracerules.py`,
konstanta `WAITS`; 3 500 T = 1 ms) – je to délka melodie, kterou v nich
originál hraje (+ 17 T volání). Snímek, kterým mezihra začíná, nese jméno
melodie (`tune`); ★ rámeček je pod melodií černý.

| mezihra | kdy | co worker pošle | jak dlouho stojí |
|---|---|---|---|
| `player` | před každou lodí hry – i před první (★ `$8844`) | snímek `phase: 'player'` (černá, `P L A Y E R  n`), po čekání snímek `outcome: 'start'` s herní obrazovkou | 6,65 s, po startu 0,49 s |
| start lodi výcviku | ztráta lodi ve výcviku (★ `$88FC`) | herní obrazovka je už ve snímku `'lost'` | 0,49 s |
| `bonus` | sklad zničen (★ `$A0F7`) | 94 snímků `phase: 'blink'` po 20 ms (★ 400 výměn barev celé obrazovky, jak je ukáže televize – pruhy; rámeček s nimi), pak `phase: 'bonus'` (`BONUS POINTS`), po čekání `'start'` – cesta zpět | 1,86 s blikání, 11,7 s, po obratu 0,97 s |
| `mission` | konec mise (★ `$8A26`) | snímek `phase: 'mission'` – herní obrazovka stojí –, po čekání `'start'` – další kolo | 11,7 s, pak 0,97 s |
| `over` | poslední loď (★ `$83DD`) | snímek `phase: 'over'` – `GAME  OVER` přes herní obrazovku –, po čekání zpráva `gameOver` | 7,45 s |

? **Ohňostroj** po blikání (★ `$A550`, 30,5 s) worker vynechává. `pause`
čekání mezihry zastaví a `continue` dočká jeho zbytek (od M6 – melodie
stojí se zvukovou sběrnicí a pokračuje s ní). `initData.interludes: false`
(`?devInterlude=0`) dá všem čekáním nulu – obrazovky jen probliknou
a melodie se nehrají. V režimu `headless` je jeden
`tick` jeden krok mezihry, nebo jeden průchod.

**Číslo relace**: `init` nese `session` (dává ho `gameApp.js`
`startWorkerSession`) a worker ho vrací v každé zprávě. Aplikace předá
modelu jen zprávy s číslem poslední relace a při změně modelu číslo zvedne,
takže snímek minulé hry nedojde do nového `GameModel`.

## Model → worker

| zpráva | pole | význam |
|---|---|---|
| `init` | `session`, `initData` | start nové hry, viz níž |
| `controls` | `up`, `down`, `left`, `right`, `fire`, `bomb` (boolean) | úplný stav ovládání; posílá se při každé změně a **celý**; neznámé klíče se zahodí. Stisk `fire` a `bomb`, který se pustí dřív, než průchod klávesy přečte, se pro ten průchod podrží. |
| `pause` | – | zastaví hodiny. |
| `continue` | – | rozjede je; bez předchozí `pause` neudělá nic. |
| `tick` | – | jeden průchod nebo jeden krok mezihry v režimu `headless`. |
| `reset` | – | zahodí stav a zastaví hodiny. |

`initData`:

| pole | význam |
|---|---|
| `data` | `{landscape, sprites, panel, global}` – soubory z `data/`, jak je vrátí `loadDataFiles()` |
| `rom` | seznam úseků `{address, bytes}` (base64) z ROM: model dává font `$3D00`–`$3FFF` ze svision (`RomLoader.romFont()`), kterým originál tiskne panel |
| `lives` | ★ 5 (`$818E`, `data/global.json`) |
| `stage` | 1–5 (`?devStage=`). Od etapy 2 výš startuje **výcvik originálu** (`$8192`: lodě 0, na panelu ` Trainer `, bez `PLAYER n`) – jiný start od pozdější etapy originál nemá |
| `training` | výcvik i od etapy 1 (★ startuje ze sloupce `$D006`, hra z `$D003`) |
| `delay` | ★ `($B77A)`, výchozí `$0400` |
| `seed` | 8 bitů, semínko generátoru hry; model dává `Date.now() & 0xFF`, v `$devMode` jde přebít `?devSeed=`. Stejné semínko a stejné vstupy = stejná hra |
| `separateFire` | `true` = **ovládání remaku** (posílá aplikace): `right` je jen tah a střela je `fire`; bez něj ovládání originálu – střela je krátký stisk `right` a `fire` nedělá nic (tak měří nástroje) |
| `immortal` | `true` = loď nic nezničí (`?devImmortal=1`; originál nic takového nemá) |
| `interludes` | `false` = mezihry nestojí (`?devInterlude=0`) |
| `headless` | `true` tiká jen na zprávu `tick` (`tools/runworker.mjs`) |
| `randomFeed` | jen nástroje: `[[mez, výsledek], …]` – čísla, která vylosoval generátor originálu; worker je bere místo vlastních |

★ **Ovládání originálu** (`$8BB6`, `../sources/docs/hw_notes.md`): bajt
`($B7A3)` – bit 7 bomba (kterákoli klávesa spodní řady), 6 vpravo (`P`:
tah, krátce = střela), 5 vlevo (`O`, `I`: brzda), 4 dolů (`A`), 3 nahoru
(`Q`). Bity 2–0 originál odvozuje z minulých průchodů (`$8BDB`: nově
stisknutá bomba, držené `P` = tah, puštěné `P` = střela) – dělá to logika
(`readKeys`). Střela tedy není zvláštní vstup: je to krátký stisk `right`
(puštění dřív, než se stane tahem – tím je nejpozději druhý průchod
držení).

★ **Ovládání remaku** (`initData.separateFire`, operátor 2026-12-06):
`right` je **jen tah**, a to hned od průchodu, kdy se stiskne (nikdy
střela); střela je vstup `fire` – bit 1 bajtu kláves –, jedna na každý
stisk (`readKeys`). Dál platí pravidla originálu: další střela nejdřív za
tři průchody.

## Worker → model

| zpráva | pole | význam |
|---|---|---|
| `frame` | viz níž | stav po průchodu nebo kroku mezihry; první přijde hned po `init` – ve hře `P L A Y E R  1`, ve výcviku herní obrazovka |
| `error` | `session`, `message` | `init` se nepovedl (chybějící data) |

`frame`:

| pole | význam |
|---|---|
| `session`, `pass` | relace a čítač tiků – z něj se odečítá druhé číslo ukazatele FPS (R-045) |
| `clock` | **hodiny hry** v ms: kde krok, který snímek nese, začíná. Jdou po délkách průchodů a čekání, ne po časovačích; po každém čekání se srovnají se skutečným časem (o co časovač přišel pozdě). Podle nich se pokládá zvuk |
| `sounds` | u průchodu: volání zvuku hry `$A499` v pořadí (nejvýš čtyři; méně, když průchod skončil ztrátou lodi) – `{kind, border, …}`: `'bomb'` (`first`, `second` = bajty zvuku obou bomb před voláním), `'blast'`, `'shot'` (`fired`), `'launch'`, `'noise'` (`pointer` = odkud šum čte ROM), `'engine'`; `border` = bity rámečku, které jdou na port s reproduktorem. Jinak `null` |
| `tune` | u snímku, kterým začíná mezihra: `'player'`, `'mission'` (i `BONUS POINTS`) nebo `'over'`; jinak `null` (i s `interludes: false`) |
| `screen` | **videopaměť** ve tvaru ZX Spectra, `Uint8Array` 6 912 B (bitmapa + atributy), předaná přenosem (transfer); model ji dá do `ZXVideoRAMEntity` |
| `border` | barva rámečku = papír etapy (`$8A7B`); při `phase: 'blink'` barva blikání; ★ pod melodií mezihry 0 (melodie zapisuje na port bez bitů rámečku) |
| `landscape` | pro **plynulý posuv zobrazení** (odchylka remaku, `gameAreaEntity.js`): část bitmapy, která patří krajině – čára a objekty na zemi – `Uint8Array` 6 144 B, předaná přenosem. `screen` = `landscape` XOR zbytek (loď, co letí, panel) |
| `moved` | co průchod udělal s krajinou: −1 o sloupec vlevo (i na cestě zpět – krajina se čte pozpátku, obraz jede stejným směrem), 0 stojí nebo se obrazovka kreslila celá znovu (start lodi) |
| `passMs` | délka průchodu v ms – zobrazení podle ní časuje čtyři mezipolohy |
| `lives` | lodě; 0 = výcvik |
| `score` | body |
| `stage` | 1–5 |
| `wayBack` | cesta zpět |
| `danger` | 0–100 |
| `outcome` | co průchod přinesl: `'pass'`, `'stage'` (hranice etapy), `'depot'` (sklad zničen), `'mission'` (konec mise), `'lost'` (loď ztracena), `'over'` (poslední loď); `'start'` = loď po mezihře nastartovala (herní obrazovka celá znovu). Snímky mezihry nesou `outcome` průchodu, který ji vyvolal |
| `phase` | co je na obrazovce: `'play'`, mezihra `'player'`, `'blink'`, `'bonus'`, `'mission'`, `'over'`, nebo `'driveIn'` – krajina najíždí zprava při startu lodi (jen s `initData.driveIn`: 64 snímků před snímkem `outcome: 'start'`, každý stojí jako v originálu – 8 až 34 ms; `outcome` je `null`, `moved` 0, bez zvuku) |
| `controls`, `keys` | stav ovládání a bity 7–3 `($B7A3)` z něj složené (s `separateFire` k nim bit 1 = `fire`) |
| `seed` | semínko hry |

| `gameOver` | `session`, `score`, `lives` (0) | po mezihře `over`; worker přestane tikat, model přejde na `GameOverModel` |

Při `'start'`, při `'lost'` výcviku a ve všech snímcích mezihry se obrazovka
kreslí celá znovu nebo stojí (`moved` = 0).

## Zvuk (M6)

★ Originál dělá zvuk beeperem ve smyčkách uvnitř hlavní smyčky: čtyři
volání `$A499` za průchod a melodie v každé mezihře. Worker pulzy nedělá
a nic nečasuje – snímek říká, **co zní** (`sounds` / `tune`) a **odkud**
(`clock`). Model snímek předá `AudioManager.hearFrame`:

- `BeeperSound.call(zvuk)` / `BeeperSound.tune(jméno)` (`beeperSound.js`)
  udělají z popisu **zápisy originálu na port `$FE`** v T-stavech
  (`tools/matchsound.mjs` je drží proti originálu zápis po zápisu)
- `BeeperSound.layout()` položí volání průchodu na jeho délku (`passMs`):
  každé na své místo (`SLOTS` – průměr originálu), nebo za předchozí
- zápisy jdou na sběrnici `game` jako `{frame: clock, writes: [[T, 0,
  bajt], …]}` – svision `ChipStream` s čipem `Beeper`, jednotka T-stav,
  „snímek“ proudu = 1 ms hodin hry; rozestup drží zvukové vlákno

`pause` zastaví hodiny workeru a model zastaví sběrnici; proud se po
`continue` sám znovu ukotví, kdyby snímek přišel pozdě.

## Náhoda

★ Generátor originálu `$96AF` má střadač a ukazatel běžící **celou pamětí**
včetně ROM, videopaměti a zásobníku (`../sources/docs/hw_notes.md`) – volný
přepis ho nemá. Hra losuje **vlastním seedovaným generátorem**
(`PenetratorLogic.random`) se stejnými prahy a stejným zúžením na rozsah
jako originál (operátor 2026-12-06, `../ZADANI.md` §10). Nástroje dávají
`randomFeed` a měří, co se s vylosovaným číslem stane. `Math.random()` ve
workeru není.
