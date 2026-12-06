# Data vytažená z originálu

Commituje se. Každý soubor má nástroj, který ho vyrobí — jinak by to nebyl
podklad, ale ruční práce. Vstupem je kazeta (`tools/penlib.py`), bez simulace.

| soubor | co v něm je | vyrábí |
|---|---|---|
| `global.json` | výchozí stav hry ze startu `$818E`: počet lodí, etapa, zdržení průchodu — operandy instrukcí | `tools/mkglobal.py` |
| `screen.json` | obrazovky originálu mimo hru: dva řádky titulky a její atribut, **tahy kresleného nápisu** `Penetrator` (úsek paměti od `$EBC0`, 265 B, base64, s adresou začátku), menu `INSTRUCTIONS` a výcvik `TRAINING MODE`; u každého textu adresa zdroje a cílová adresa ve videopaměti z operandů před `CALL $8375` | `tools/dumpscreen.py` |
| `landscape.json` | **krajina**: úsek `$D000`–`$EBBF` (2 368 sloupců po 3 B: příznaky, dno, strop; base64), starty etap hry a výcviku, start cesty zpět – z operandů; sloupce hranic etap, konců a objektů jsou vypsané pro čtenáře, hra je čte z bajtů | `tools/dumplandscape.py` |
| `sprites.json` | **sprity**: úsek `$BC4B`–`$CEFF` (záznamy objektů, 30 tabulek po 23 B, 155 fází; base64) a rozbor pro čtenáře – adresy tabulek, atribut, ukazatele fází, seznam osmi tabulek radarů `$C77D`; jména tabulek jen tam, kde je říká operand kódu | `tools/dumpsprites.py` |
| `panel.json` | **panel a proměnné hry**: úsek `$B76A`–`$B97C` (proměnné, tabulka barev etap `$B7AB`, texty panelu, seznamy objektů; base64), adresy textů a barev z operandů, a **jeden bajt ROM** `$2C34`, kterým originál indexuje barvu; od M4 text `GAME  OVER` (`$8685`) a **obrazovka `BONUS POINTS`** – úsek `$A2CD`–`$A377` (číslice a písmena po 9 řádcích; base64), atribut, 14 písmen s adresou a zvětšením a místa číslic, vše z operandů `$A138`–`$A229` | `tools/dumppanel.py` |
| `sound.json` | **zvuk** (M6): tři melodie přehrávače `$A385` – úsek `$ECD0`–`$EF6A` (667 B, base64) a adresy z operandů vstupů `$A378`, `$A37D`, `$A382`; ★ **úsek ROM 48K `$0401`–`$1F20`** (6 944 B, base64), který čte šum výbuchu lodi `$A41F` jako dvojice úroveň / délka – začátek z operandu `$88D3`, délka z počtu průchodů výbuchu a volání | `tools/dumpsound.py` |
| `fireworks.json` | **ohňostroj** `$A550`: úsek drah `$B97D`–`$BC4A` (718 B, base64; dvojice *kroky*, *příznaky*), adresy 11 drah raket (`$AAA6`) a 8 drah jisker (`$AAC9`), start raket, počty a meze generátoru, počet kol před titulkou a po skladu – z operandů | `tools/dumpfireworks.py` |
| `tape.json` | šest bloků kazety, jak znějí (časování ROM, délky, pauzy), a bajty tří hlaviček | `tools/mktape.py` |
| `loading.json` | blok `s` tak, jak leží na pásce (úvodní obrázek 6912 B s příznakem a kontrolním součtem, base64), adresa, kam se nahrává, a čísla zavaděče v BASICu (barvy, smyčka `POKE`, řádek hlášení ROM) | `tools/mktape.py` |

Co v datech **není**: BASIC a **kód** programu `p` — LOAD TAPE je hraje jako
šum. Z bloku `p` jsou v repozitáři jen datové úseky vypsané výš (krajina,
sprity, proměnné a texty, písmo bonusu 171 B; dohromady 12,3 KB z 32 KB),
žádná instrukce. Od M6 k tomu 667 B melodií a **6 944 B ROM 48K** pro šum
výbuchu lodi (`sound.json`) – jediný větší kus ROM v datech (jinak jen bajt
`$2C34` v `panel.json`); jestli tam zůstane, rozhodne operátor.
Hra z nich čte krajinu po sloupcích, bitmapy fází, texty a barvy
(`app/penetratorLogic.js`, `app/landscapeRenderer.js`); úseky jsou celé
proto, aby se daly bajt po bajtu ověřit proti kazetě. Font není v datech taky: hra tiskne
fontem ROM a ten nese svision (`ZXFonts8x8`).
