![](/images/app-icon-256x256.png)

PENETRATOR
=====================
The 1982 ZX Spectrum cave shooter, being rebuilt for modern web browsers.

## About
Penetrator was written in 1982 by Philip Mitchell at Beam Software and
published by Melbourne House for the ZX Spectrum. This is a faithful remake
based on the original tape — not an emulator and not a binary copy. It is
built on the [svision](https://github.com/mitrenga/svision) library, on its
ZX Spectrum platform.

**Status: a whole game from `P L A Y E R  1` to `GAME  OVER` with its
sound (M6) — not yet seen or heard in a browser.** The tape is taken apart, and the application has its menu, LOAD
TAPE — the ROM loading the original's picture byte by byte, out of the very
bytes that are heard — and the hall of fame. The worker flies through the
landscape of all five stages: as the original does, it erases and draws the
64 columns of the line on every pass, with the rockets and radars on the
ground, the panel and the colours of the stages. The game is a free rewrite
that draws in the original's order. One deviation is tried out: the display
shows the landscape in four places a pass, a pixel apart, where the original
steps by 4 px (on by default, SETTINGS > DISPLAY switches it off). The ship flies, brakes and thrusts,
shoots and drops its two bombs; collisions read the screen as the original's
do; rockets and radars on the ground can be hit, the depot of stage 5 blown
up and the way back flown. Rockets take off and fly — by what the ship
does, when the danger is high —, stage 4 releases its own things, and the
game leaves its main loop where the original does: `P L A Y E R  n` before
every ship, the blinking and `BONUS POINTS` after the depot, the end of a
mission and the next round, `GAME  OVER`. Whole games of the original,
running by itself with its code untouched — a recording of a player among
them —, are compared pass by pass with the remake's whole screen and
state. The sound is the original's beeper, write by write to the port in
T states of its Z80: the engine, the shots, the bombs' whistle, the blasts,
the rockets going up, the noise of the ship blowing up, and the three tunes
of the screens between the ships. The original makes its sound inside its
main loop and is held up by it; the remake's pass has a steady length, so
the sounds of a pass are laid over it. The fireworks after the depot, two
players, the demo and the siren of the original's menu are not converted. The
original's title with its drawn `Penetrator`, its menu and its training
screen are converted and checked, and wait for their place in the
application.

The original's editor of the landscape is not part of the remake.

Supported:
- keyboard (redefinable keys)
- gamepad
- touchscreen
- PWA application

Everything is checked against the running original — the whole video memory
after every pass, byte for byte:

| tool | what it compares | checks | differences |
|---|---|---|---|
| `tools/matchimage.py` | the memory image put together from the tape | 105 216 | 0 |
| `tools/matchloading.py` | the loading picture | 20 736 | 0 |
| `tools/matchscreen.mjs` | the title drawn stroke by stroke, the menu and the training screen | 22 638 | 0 |
| `tools/matchtape.mjs` | the tape's pulses and the screen through the whole load, frame by frame | 2 364 741 | 0 |
| `tools/matchlandscape.mjs` | the landscape there and back, pass by pass — the screen, the landscape and the game's state after every step | 457 201 515 | 0 |
| `tools/matchsprites.mjs` | every phase of every sprite at a grid of places, the attributes, the lines, the first drawing of the screen | 1 504 094 638 | 0 |
| `tools/matchpanel.mjs` | the panel, the colours of the stages, the start of the game and of the training | 16 596 836 | 0 |
| `tools/matchphysics.mjs` | ship, shots, bombs, blasts, collisions and hits — every pass of 17 records | 264 438 344 | 0 |
| `tools/matchrules.mjs` | whole games: 21 388 passes of 14 records with the flight of the rockets and the screens between the ships | 307 357 395 | 0 |
| `tools/matchsound.mjs` | the sound: every write to the speaker's port and its time in T states — 68 504 calls of the game's sound and 53 tunes in 11 whole games | 249 749 147 | 0 |
| `tools/matchentities.mjs` | the enemies one kind at a time — rockets, radars and what stage 4 releases, there and back, every way of hitting them, the places the original landscape never reaches: 36 126 passes of 35 records | 517 015 312 | 0 |
| `tools/runworker.mjs` | the worker's protocol, whole games against the records, the waits between the ships, the clock, the sounds of every frame | 53 816 | 0 |


## Controls
| key | action |
|---|---|
| ↑ ↓ | up, down |
| ← → | left (brake), right (thrust) |
| space | fire |
| B | bomb |
| Esc | pause |

All keys can be redefined in the menu. The original's own keys are Q and A
(up, down), P (thrust, and fire when pressed shortly — the remake gives fire
a key of its own), O (brake) and the bottom row (bomb). A
touchscreen gets a stick on one half of the screen and fire and the bomb on
the other; gamepads are supported.


## Requirements
- PHP 8.1+
- nginx
- MySQL / MariaDB
- Node.js + terser, for building the bundle (`npm i -g terser`)
- es-check, for the ES2018 compatibility gate in `svtool verify` (`npm i -g es-check`)
- Python 3, only for the tools that extract and verify the data of the original


## Install
(`~/` below refers to the project root, not your home directory.)
- clone this repository
- clone library repository https://github.com/mitrenga/svision **next to it** —
  `~/app/svision` is a relative symlink to `../../svision`
- check symlink ~/app/svision
- configure nginx (example: ~/config/nginx.conf)
- create path ~/js with permissions 0777
- create database (script: ~/config/createDB.sql) — the hall of fame needs it;
  the game itself starts without it
- create configuration file ~/config/config.php (example: ~/config/config.php.sample)
- build the production bundle: ~/app/svision/tools/svtool build bundle


## Developer mode
`$devMode = true;` in `~/config/config.php` serves the sources under `app/`
directly, without a bundle, and bypasses the service worker;
`['serviceWorker' => true]` keeps the service worker; `false` or not set is
production (minified bundle + service worker). `$devModeName` is a label
shown in the top border of the screen, so a development instance is
recognizable at a glance.

`?devSeed=<n>` starts the game from a given seed, `?devStage=<n>` from a
given stage (1–5, the way the original's training does). `?devImmortal=1`
lets nothing blow the ship up, `?devInterlude=0` takes the waiting out of
the screens between the ships. The smooth scroll of the display
(the landscape shown in steps of 1 px) is the player's choice in SETTINGS >
DISPLAY; `?devSmooth=2` shows it in steps of 2 px, `?devSmooth=1` of 1 px
and `?devSmooth=0` in the original's steps of 4 px, whatever the setting.


## Build & tooling
The `svtool` CLI (`~/app/svision/tools/svtool`) builds and checks the deploy. Run it from the project root:
- `svtool build bundle` — minified production bundle `js/bundle.<version>.min.js` (requires terser)
- `svtool build debug-bundle` — the same concatenation left unminified, for debugging on a device whose console cannot be opened
- `svtool verify` — check the `js/` deploy is complete, matches the current sources, and stays within ES2018
- `svtool info` — show the app version, deploy state and the most recent database records
- `svtool clean` — remove everything generated from `js/`


## Game data
The data of the game are in `data/` — `global.json`, `screen.json`,
`tape.json`, `loading.json`, `landscape.json`, `sprites.json`,
`panel.json` and `sound.json`, described in [data/README.md](data/README.md).
The server sends them to the application in a single request
(`db/appData.php`). Each file is written by one tool from `tools/`
([tools/README.md](tools/README.md)), never by hand, so the application runs
from this repository as it is. The protocol between the game and its worker
is in [app/WORKER-PROTOCOL.md](app/WORKER-PROTOCOL.md).

Regenerating or verifying the data needs the original tape image, which is
copyrighted and **not part of this repository**. It goes to
`sources/tape/Penetrator.tzx`. The program's code and its BASIC loader are
not in the data: LOAD TAPE plays them as noise. Only the program's data —
the landscape, the sprites, the panel's texts, the tunes and the game's
variables — are there, and the stretch of the ZX Spectrum ROM the original
reads its noise from. The tools need Python 3 with
the SkoolKit vendored in svision, and Node.js for the `*.mjs` tools, which
load the application's own code from `app/`.


## Repository layout
| path | contents |
|---|---|
| `app/` | the game — ES modules; the worker is a classic script |
| `data/` | the data extracted from the original |
| `tools/` | extraction (`dump*`, `mk*`), recording (`trace*`) and verification (`match*`) tools |
| `db/` | PHP endpoints: game data, hall of fame, statistics |
| `config/` | nginx, database, bundle configuration |
| `images/` | icons |


## Credits
- **Penetrator** © 1982 Beam Software / Melbourne House, written by Philip
  Mitchell. This is an unofficial fan remake, not affiliated with the
  original's authors or publishers.
- The game prints with the ZX Spectrum ROM font and reads the noise of its
  blasts from the ROM © Amstrad plc; Amstrad permits its redistribution for
  non-commercial use.
- Built on the [svision](https://github.com/mitrenga/svision) library.


## License
The remake's source code is licensed under CC BY-NC-SA 4.0, see the
[LICENSE](LICENSE) file. The license does not cover the original game — its
graphics, texts, music and the data extracted from it belong to their
authors.
