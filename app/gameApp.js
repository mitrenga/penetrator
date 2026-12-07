const { Version } = await import('./version.js?ver='+window.srcVersion);
const { AbstractApp } = await import('./svision/js/abstractApp.js?ver='+window.srcVersion);
const { AudioManager } = await import('./audioManager.js?ver='+window.srcVersion);
const { ZXFonts8x8 } = await import('./svision/js/platform/canvas2D/zx/zxFonts8x8.js?ver='+window.srcVersion);
const { Fonts5x5 } = await import('./svision/js/platform/canvas2D/fonts5x5.js?ver='+window.srcVersion);
const { Fonts3x3 } = await import('./svision/js/platform/canvas2D/fonts3x3.js?ver='+window.srcVersion);
const { ZXResetModel } = await import('./svision/js/platform/canvas2D/zx/zxResetModel.js?ver='+window.srcVersion);
const { MenuModel } = await import('./menuModel.js?ver='+window.srcVersion);
const { AboutModel } = await import('./aboutModel.js?ver='+window.srcVersion);
const { HallOfFameModel } = await import('./hallOfFameModel.js?ver='+window.srcVersion);
const { GameModel } = await import('./gameModel.js?ver='+window.srcVersion);
const { GameOverModel } = await import('./gameOverModel.js?ver='+window.srcVersion);
const { TapeLoadingModel } = await import('./tapeLoadingModel.js?ver='+window.srcVersion);
const { ZXErrorEntity } = await import('./svision/js/platform/canvas2D/zx/zxErrorEntity.js?ver='+window.srcVersion);
const { Tool } = await import('./svision/js/tool.js?ver='+window.srcVersion);
const { ZXColor } = await import('./svision/js/platform/canvas2D/zx/zxColor.js?ver='+window.srcVersion);
// begin code

/**
 * Penetrator application shell, a ZX game on ZXPlatform.
 * LoadingModel -> MenuModel -> GameModel (the game) -> GameOverModel, plus
 * TapeLoadingModel, HallOfFameModel and AboutModel off the menu.
 *
 * ★ **LOAD TAPE is one of the ways to see the game start**, not a
 * decoration: the tape's blocks sound in their own timing and the loading
 * picture comes into the video memory byte by byte out of the bytes that
 * are heard (tapeLoadingModel.js, romLoader.js, ZADANI chap. 1).
 *
 * What is the original's rather than the remake's idea:
 *
 * - **Five inputs on the keys** (`$8BB6`): up, down, the brake, the thrust
 *   — which is also the shot, when the key is let go at once — and the
 *   bomb on the whole bottom row. The original has no redefining; it reads
 *   the Sinclair joystick's keys and a Kempston as well. ★ The remake has
 *   six: right only moves the ship and the shot has a key of its own.
 * - **Five ships** (`$818E`) and a score of six digits (`($B772)`).
 *
 * ★ The original's landscape editor is not converted at all (ZADANI
 * chap. 10/1), nor its loading of landscapes from tape.
 */
export class GameApp extends AbstractApp {

  constructor(platform, importPath, wsURL, devModeName, appIconSprite) {
    super(platform, 'bodyApp', importPath, wsURL);

    this.worker = new Worker(this.importPath+'/gameWorker.js?ver='+window.srcVersion);
    // the number of the worker's session: the worker returns it in every
    // message and only the messages of the last one reach the model, so a
    // frame of the game before cannot arrive in a new GameModel
    this.workerSession = 0;
    this.worker.onmessage = (event) => {
      if (this.model && event.data.session === this.workerSession) {
        this.model.handleWorkerMessage(event);
      }
    };
    // A worker that dies (a syntax error on an old engine) is otherwise
    // silent: the game just never ticks.
    this.worker.onerror = (event) => {
      console.error('gameWorker: '+event.message+' ('+event.filename+':'+event.lineno+')');
    };

    this.version = Version;
    this.copyright = 'Remake by L. Mitrenga';
    this.devModeName = devModeName;
    this.appIconSprite = appIconSprite;

    this.audioManager = new AudioManager(this);
    // one switch, SOUNDS in the pause menu (pauseGameEntity.js) and in the
    // main menu; there is no key for it
    this.muted = {sounds: false};

    // ★ No game font is loaded into any of these, and that is the finding,
    // not an omission: Penetrator prints with the **ZX Spectrum ROM font**
    // (`$837E`: `$3C00 + 8 × code`), which is what svision's ZXFonts8x8
    // carries as its default table. tools/matchscreen.mjs proves it: with
    // any other font the original's screens would not match.
    this.fonts = {
      zxFonts8x8Mono: new ZXFonts8x8(this, false),
      zxFonts8x8: new ZXFonts8x8(this, true),
      fonts5x5: new Fonts5x5(this),
      fonts3x3: new Fonts3x3(this)
    };
    // Hard/short spaces live in the game (svision core fonts have the normal space only).
    this.fonts.fonts5x5.addSpace('␣', {width: 2, breaking: false, stretch: true});

    this.fonts.zxFonts8x8.addSpace('␣', {width: 3, breaking: false, stretch: false});
    this.fonts.zxFonts8x8.addSpace('▭', {width: 4, breaking: false, stretch: false});

    // ★ The original reads fixed keys (`$8BB6`) and cannot redefine them.
    // The remake's defaults are the arrow keys, SPACE to fire and B for the
    // bomb (getControls()), and **every key comes from SETTINGS** — nothing is
    // accepted beside the configured keys, so the remap dialog always tells
    // the truth. The mouse is not offered for the game: it serves the
    // buttons and the menu.
    this.controlsOptions = {
      keyboard: {
        device: 'keyboard',
        keys: [
          {action: 'up', label: 'UP'},
          {action: 'down', label: 'DOWN'},
          {action: 'left', label: 'LEFT'},
          {action: 'right', label: 'RIGHT'},
          {action: 'fire', label: 'FIRE'},
          {action: 'bomb', label: 'BOMB'}
        ]
      },
      gamepads: {
        device: 'gamepads',
        keys: [
          {action: 'up', label: 'UP', eventKey: 'GamepadUp'},
          {action: 'down', label: 'DOWN', eventKey: 'GamepadDown'},
          {action: 'left', label: 'LEFT', eventKey: 'GamepadLeft'},
          {action: 'right', label: 'RIGHT', eventKey: 'GamepadRight'},
          {action: 'fire', label: 'FIRE', eventKey: 'GamepadFire'},
          {action: 'bomb', label: 'BOMB', eventKey: 'GamepadJump'},
          // the buttons of the menu, the dialogs and the tape loading listen
          // to GamepadOK (like manicminer, jetsetwilly)
          {action: 'ok', label: 'OK', eventKey: 'GamepadOK'},
          {action: 'exit', label: 'EXIT', eventKey: 'GamepadExit'}
        ]
      },
      // ★ Touch controls are part of M1 (MILNIKY.md): one half of the screen
      // is a **stick** in all eight directions — up, down, left and right —
      // the other the two buttons: BOMB, a tap, on a band along its top and
      // FIRE, a tap as well, on the rest. Which half is which is the left-handed / right-handed
      // choice in SETTINGS.
      touchscreen: {
        device: 'touchscreen',
        types: {
          // ★ the default is the buttons on the left and the stick on the
          // right, as the sibling remakes have it; the first key is also the
          // fallback for a broken cookie
          keys: [
            'leftFire',
            'rightFire'
          ],
          leftFire: {
            left: {half: 'buttons', sprite: 'buttons'},
            right: {half: 'stick', sprite: 'stick'}
          },
          rightFire: {
            left: {half: 'stick', sprite: 'stick'},
            right: {half: 'buttons', sprite: 'buttons'}
          }
        },
        // What each half does. `rect` is a fraction of that half
        // ([x, y, width, height]), so the layout does not depend on how big
        // the half happens to be.
        halves: {
          // ★ the original reads its keys at once (`$8BB6`), so the stick
          // sends the diagonals too
          stick: {
            icon: 'stick',
            zones: [
              {rect: [0, 0, 1, 1], type: 'joystick', control: 'both',
               actions: {left: 'left', right: 'right', up: 'up', down: 'down'}}
            ]
          },
          buttons: {
            icon: 'buttons',
            zones: [
              // the bomb is a single press; the tap is held long enough for
              // the worker to see it
              {rect: [0, 0, 1, 0.3], type: 'button', action: 'bomb', tap: true},
              // FIRE: one shot for each tap
              {rect: [0, 0.3, 1, 0.7], type: 'button', action: 'fire', tap: true}
            ]
          }
        },
        // A short tap has to be seen by the game, which reads its keys once
        // per pass of its main loop (70 ms).
        tapHoldTime: 120,
        // how far the finger has to move before the stick changes direction
        joystickStep: 10,
        icons: {
          // the four arrows for the stick are a control glyph of the svision
          // family (the same one the sibling remakes use)
          stick: {
            compressedSpriteData: 'lP101300N0E2P0111030Z051012320B0P020N0601234561718191AB9BCDB1BDCB9BA19181716543210'
          },
          // the fire button of the sibling remakes: a ring with a ring
          // inside, 39x23
          buttons: {
            compressedSpriteData: 'lP101300N0G2M070U0B0R04050P03090N0M020L0K01012345657898A838BC686CD88188EC5F6F5CEC8C6C8CEC8C6C8CEC8C6C8CEC5F6F5CE88188DC686CB838A898756543210'
          }
        }
      },
      // SETTINGS > DISPLAY, SCROLLING: SMOOTH is the smooth scroll of the
      // landscape (the display shows it in steps of 1 px between the game's
      // steps of 4 px, gameAreaEntity.js) — the default; an older device can
      // choose STEPS and see the original's steps (the operator, 2026-12-07)
      display: {
        rows: [
          {id: 'scrolling', label: 'SCROLLING', values: ['smooth', 'steps']}
        ]
      }
    };

    // the player's display options: kept in cookies (R-062), changed in SETTINGS > DISPLAY
    this.displayOptions = {
      scrolling: Tool.readCookie('scrolling', 'smooth') == 'steps' ? 'steps' : 'smooth'
    };

    this.controls = {
      keyboard: this.getControls('keyboard'),
      touchscreen: this.getControls('touchscreen'),
      gamepads: this.getControls('gamepads')
    };

    // ★ five ships (`$818E`: LD A,$05 into `$B780`), the score from nought
    this.lives = 5;
    this.score = 0;
    this.hiScore = 0;
    this.stage = 1;
    this.playerName = Tool.readCookie('playerName', '');
    this.globalData = false;
    this.id = 'GameApp';
    this.fetchDataId = '';
    this.setModel('LoadingModel');
    this.loadAppData();
  } // constructor

  getControls(device) {
    var result = {};

    switch (device) {
      case 'keyboard':
        // The defaults of the remake: the arrows, SPACE to fire and B for
        // the bomb. ★ The original's own are Q and A (up, down), O or I (the
        // brake), P (the thrust, a shot when let go at once) and the whole
        // bottom row for the bomb (`$8BB6`).
        result = {up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft',
                  right: 'ArrowRight', fire: ' ', bomb: 'B'};
        break;
      case 'touchscreen':
        result = {supported: false, type: 'leftFire'};
        break;
      case 'gamepads':
        result = {supported: false, devices: {}};
        break;
    }

    switch (device) {
      case 'keyboard':
      case 'touchscreen':
        var cfgString = Tool.readCookie(device, false);
        if (cfgString !== false) {
          try {
            var cfg = JSON.parse(cfgString);
            if (device == 'keyboard' && !('fire' in cfg)) {
              // keys saved before the shot had a key of its own: SPACE was
              // the bomb then, so the defaults stand
              cfg = {};
            }
            Object.keys(cfg).forEach((item) => {
              result[item] = cfg[item];
              if (device == 'touchscreen' && !(result[item] in this.controlsOptions.touchscreen.types)) {
                result[item] = this.controlsOptions.touchscreen.types.keys[0];
              }
            });
          } catch (error) {
            console.error(error.message);
          }
        }
        break;
      case 'gamepads':
        var devicesString = Tool.readCookie('gamepads', false);
        if (devicesString !== false) {
          try {
            var devices = JSON.parse(devicesString);
          } catch (error) {
            console.error(error.message);
          } finally {
            if (Array.isArray(devices)) {
              devices.forEach((id) => {
                var deviceString = Tool.readCookie(id, false);
                if (deviceString !== false) {
                  try {
                    var device = JSON.parse(deviceString);
                  } catch (error) {
                    console.error(error.message);
                  } finally {
                    result.devices[id] = device;
                  }
                }
              });
            }
          }
        }
        break;
    }
    return result;
  } // getControls

  setModel(model) {
    if (model == 'MenuModel' && this.globalData === false) {
      // the fetch may still be pending or has failed: as a last resort try the
      // data cached in localStorage before bothering the user
      if (!this.loadGlobalDataFromStorage()) {
        this.showErrorMessage('Game data could not be loaded.', 'retry');
        return;
      }
    }
    var needResizeApp = false;
    var selectionItem = 0;
    if (this.model) {
      // where to put the menu cursor on the way back (menuModel.menuItems)
      if (this.model.id == 'TapeLoadingModel') {
        selectionItem = 5;
      } else if (this.model.id == 'AboutModel') {
        selectionItem = 6;
      } else if (this.model.id == 'HallOfFameModel') {
        selectionItem = 2;
      }
      this.model.shutdown();
      needResizeApp = true;
    }
    // whatever the worker still has on the way belongs to the model that is
    // leaving
    this.workerSession++;
    switch (model) {
      case 'LoadingModel':
        this.model = new ZXResetModel(this);
        break;
      case 'MenuModel':
        this.model = new MenuModel(this, selectionItem);
        break;
      case 'AboutModel':
        this.model = new AboutModel(this);
        break;
      case 'HallOfFameModel':
        this.model = new HallOfFameModel(this);
        break;
      case 'GameModel':
        this.model = new GameModel(this);
        break;
      case 'GameOverModel':
        // the game is over either way: lost, or left through EXIT GAME; the
        // score is stored in both cases (R-049, as manicminer / booty)
        this.model = new GameOverModel(this, 'MenuModel');
        break;
      case 'TapeLoadingModel':
        this.model = new TapeLoadingModel(this);
        break;
    } // switch
    this.model.init();
    if (needResizeApp) {
      this.resizeApp();
    }
  } // setModel

  /**
   * Starts the worker on a new game. The session number goes with `init` and
   * comes back in every message; the application hands the model only the
   * messages of this session.
   * @param {Object} initData - What the worker's `init` takes (WORKER-PROTOCOL.md).
   */
  startWorkerSession(initData) {
    this.workerSession++;
    this.worker.postMessage({id: 'init', session: this.workerSession, initData: initData});
  } // startWorkerSession

  /**
   * Starts a new game.
   */
  startGame() {
    this.score = 0;
    this.stage = 1;
    // ★ five ships: `$818E` (data/global.json)
    this.lives = (this.globalData && this.globalData.lives) || 5;
    this.setModel('GameModel');
  } // startGame

  applyGlobalData(global) {
    this.globalData = global;
    // ★ data/global.json: the operand of `LD A,$05` at `$818E`
    this.lives = global.lives || this.lives;
  } // applyGlobalData

  setGlobalData(data) {
    this.applyGlobalData(data.data.global);

    var files = {};
    Object.keys(data.data).forEach((key) => {
      if (key == 'hiScore') {
        this.hiScore = Math.max(this.hiScore || 0, data.data[key] || 0);
      } else if (key != 'global') {
        files[key] = data.data[key];
      }
    });
    // global goes last; a full localStorage is cleared and tried once more
    // (R-062)
    this.saveAppDataToStorage(files, data.data.global);
  } // setGlobalData

  // Load the application data: from the server when online (which also refreshes
  // localStorage), or rehydrate the global data from localStorage when offline.
  loadAppData() {
    if (navigator.onLine) {
      this.fetchDataId = this.fetchData('appData.db', false, {}, this, 2000);
    } else {
      this.loadGlobalDataFromStorage();
    }
  } // loadAppData

  loadGlobalDataFromStorage() {
    var stored = localStorage.getItem(window.appPrefix+'.global');
    if (stored !== null) {
      try {
        this.applyGlobalData(JSON.parse(stored));
        return true;
      } catch (error) {
        console.error(error.message);
      }
    }
    return false;
  } // loadGlobalDataFromStorage

  setData(data) {
    this.setGlobalData(data);
  } // setData

  errorData(error) {
    // The network request failed (offline, unreachable server, or the fetch
    // timeout). Fall back to the data cached in localStorage; if none exists,
    // log it and let the MenuModel guard surface the error to the user.
    if (!this.loadGlobalDataFromStorage()) {
      console.error(error.message ? error.message : error);
      return;
    }
    if (this.model && this.model.id == 'ZXResetModel'
        && !this.model.events.some((queued) => queued.id == 'setMenuModel')
        && !this.model.desktopEntity.modalEntity) {
      this.setModel('MenuModel');
    }
  } // errorData

  showErrorMessage(message, action) {
    var topModalEntity = this.model.desktopEntity.topModalEntity();
    topModalEntity.addModalEntity(
      new ZXErrorEntity(
        topModalEntity,
        -topModalEntity.absoluteX(),
        -topModalEntity.absoluteY(),
        this.fonts.zxFonts8x8,
        message,
        action,
        ZXColor.white,
        ZXColor.red
      )
    );
  } // showErrorMessage

} // GameApp
