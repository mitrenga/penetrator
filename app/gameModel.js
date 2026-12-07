const { AbstractModel } = await import('./svision/js/abstractModel.js?ver='+window.srcVersion);
const { BorderEntity } = await import('./borderEntity.js?ver='+window.srcVersion);
const { PauseGameEntity } = await import('./pauseGameEntity.js?ver='+window.srcVersion);
const { ZXColor } = await import('./svision/js/platform/canvas2D/zx/zxColor.js?ver='+window.srcVersion);
const { Tool } = await import('./svision/js/tool.js?ver='+window.srcVersion);
const { GameAreaEntity } = await import('./gameAreaEntity.js?ver='+window.srcVersion);
const { RomLoader } = await import('./romLoader.js?ver='+window.srcVersion);
// begin code

/**
 * The game screen.
 *
 * The worker (gameWorker.js, WORKER-PROTOCOL.md) keeps the state and ticks,
 * one pass of the original's main loop at a time; this model routes the
 * controls into it and draws what comes back (R-037: on the worker's
 * message, the model's loop being the fallback).
 *
 * **M2: the picture.** The worker draws the game screen into a video
 * memory of its own, in the original's order — the
 * panel, the landscape stepping by, the rockets and radars on the ground,
 * the colours of the stage; {@link GameAreaEntity} shows the 6912 bytes of
 * every frame and the border takes the stage's paper. The ship stands still:
 * it flies with M3, the rules are M4, the sound M6. The game is left through
 * the pause panel (EXIT GAME).
 *
 * ★ The original has five controls (`$8BB6`): up, down, left (the brake),
 * right (the thrust — and a shot, when let go at once) and the bomb. The
 * remake has **six**: right only moves the ship and FIRE is a control of
 * its own (the worker's `separateFire`). On a touchscreen one half is a
 * stick and the other two buttons, FIRE and BOMB.
 */
export class GameModel extends AbstractModel {

  constructor(app) {
    super(app);
    this.id = 'GameModel';

    this.gameOver = false;
    // ★ the five inputs of the original's `($B7A3)` (`$8BB6`)
    this.controlsState = {up: false, down: false, left: false, right: false,
                          fire: false, bomb: false};
    this.worker = null;
    this.gameAreaEntity = null;
    this.fpsEnabled = false;
    this.fps = {loops: 0, ticks: 0, messageDraws: 0, loopDraws: 0, since: false, lastPass: false};
    // ★ The screen is drawn by whichever of the two clocks got there first.
    // A frame from the worker draws straight away and clears this flag; the
    // model loop draws only when the flag survived, so if the worker stops
    // ticking (pause, a modal, a stalled thread) the application goes on
    // drawing at its own rate (R-037, manicminer's CaveModel).
    this.needDraw = true;
    // a touch that is shorter than one pass of the worker has to be held
    this.heldTaps = {};
    // the last control state sent to the worker (sendControls)
    this.sentControls = false;
  } // constructor

  /**
   * The game's own border: the X in its corner opens the pause menu, and on
   * a touchscreen the two halves of the screen are the controls, so the
   * border carries them and their icons.
   * @returns {BorderEntity}
   */
  newBorderEntity() {
    // the X sends keyPress Escape → pauseGame, for the mouse and the touchscreen
    return new BorderEntity(true, this.app.controls.touchscreen.supported);
  } // newBorderEntity

  init() {
    super.init();

    // ★ the border is the paper of the stage; the first is black (`$B7AB`)
    this.borderEntity.bkColor = ZXColor.black;
    this.desktopEntity.bkColor = ZXColor.black;

    this.app.stack.flashState = false;
    this.sendEvent(330, {id: 'changeFlashState'});

    // ★ the game's sound: the beeper fed with the original's writes to
    // port `$FE` (audioManager.js hearFrame)
    this.app.audioManager.resetGame();
    this.sendEvent(0, {id: 'openAudioBus', bus: 'game',
                       options: {muted: this.app.muted.sounds}});

    this.gameAreaEntity = new GameAreaEntity(this.desktopEntity, 0, 0);
    // the smooth scroll of the display: the landscape is shown by 1 px. The
    // player chooses in SETTINGS > DISPLAY (SCROLLING: SMOOTH by default,
    // STEPS = the original's steps of 4 px — the operator, 2026-12-07). In the dev mode
    // `?devSmooth=` goes over the setting: 2 shows it by 2 px, 1 by 1 px,
    // 0 by 4 px
    var smooth = String(Tool.devParam('devSmooth', this.app.displayOptions.scrolling == 'steps' ? 0 : 1));
    this.gameAreaEntity.smooth = smooth !== '0';
    this.gameAreaEntity.stepPx = smooth === '2' ? 2 : 1;
    this.desktopEntity.addEntity(this.gameAreaEntity);

    // R-045: the indicator is in the border, the picture stays the game's
    this.fpsEnabled = typeof this.app.devModeName === 'string';

    this.showTouchIcons();

    this.worker = this.app.worker;
    this.app.inputEventsManager.sendEventsActiveKeys('Press');
    // the data the worker builds the game from: at once from localStorage,
    // or from the server when they are missing there (R-062)
    this.loadDataFiles(['landscape', 'sprites', 'panel', 'sound'], (files, error) => this.initData(files, error));
  } // init

  /**
   * The part of init() that needs the data files: starts the worker.
   * @param {Object|null} files - The data files, or null.
   * @param {Error} [error] - Why they are missing.
   */
  initData(files, error) {
    if (this.app.model !== this) {
      return;
    }
    if (!files) {
      this.app.showErrorMessage(error ? error.message : 'Game data could not be loaded.', 'restart');
      return;
    }
    // where the remake's randomness starts: the seed of the game's own
    // generator. A fixed seed is what makes a run repeatable — `?devSeed=` in developer mode (R-058); `?devStage=`
    // starts at a later stage (1-5, the original's training)
    var seed = Number(Tool.devParam('devSeed', Date.now() & 0xFF)) & 0xFF;
    var stage = Math.min(5, Math.max(1, Number(Tool.devParam('devStage', 1)) || 1));
    // `?devImmortal=1`: nothing blows the ship up (the original has no such
    // thing); `?devInterlude=0`: the screens between two ships take no time
    var immortal = String(Tool.devParam('devImmortal', '0')) === '1';
    var interludes = String(Tool.devParam('devInterlude', '1')) !== '0';
    var global = this.app.globalData || {};
    this.app.startWorkerSession({
      headless: false, lives: this.app.lives, stage: stage, delay: global.delay, seed: seed,
      immortal: immortal, interludes: interludes,
      // the remake's controls: right only moves, the shot has its own key
      separateFire: true,
      // the landscape slides in from the right at a ship's start
      driveIn: true,
      data: {landscape: files.landscape, sprites: files.sprites, panel: files.panel, global: global},
      // ★ the game prints with the ROM's font; svision carries it
      rom: [RomLoader.romFont()]
    });
    this.sendControls();
  } // initData

  shutdown() {
    super.shutdown();
    this.sendWorkerMessage({id: 'reset'});
    this.sendEvent(0, {id: 'stopAllAudioBuses'});
  } // shutdown

  sendWorkerMessage(event) {
    if (this.worker) {
      this.worker.postMessage(event);
    }
  } // sendWorkerMessage

  /**
   * Sets one control and sends the whole state over when it changed.
   * @param {string} action - The control action.
   * @param {boolean} value - Pressed or released.
   */
  setControl(action, value) {
    if (!(action in this.controlsState)) {
      // loudly, not silently: an action that nobody knows is a dead control
      console.error('GameModel: neznámá akce ovládání "'+action+'"');
      return;
    }
    if (this.controlsState[action] === value) {
      return;
    }
    this.controlsState[action] = value;
    this.sendControls();
  } // setControl

  /**
   * Sends the whole control state to the worker, only when it changed since
   * the last message.
   */
  sendControls() {
    var key = JSON.stringify(this.controlsState);
    if (key === this.sentControls) {
      return;
    }
    this.sentControls = key;
    this.sendWorkerMessage(Object.assign({id: 'controls'}, this.controlsState));
  } // sendControls

  handleEvent(event) {
    if (super.handleEvent(event)) {
      return true;
    }

    switch (event.id) {

      case 'exitGame':
        this.app.setModel('GameOverModel');
        return true;

      case 'changeFlashState':
        this.app.stack.flashState = !this.app.stack.flashState;
        this.sendEvent(330, {id: 'changeFlashState'});
        return true;

      case 'blurWindow':
        this.pauseGame();
        return true;

      case 'continueGame':
        this.sendWorkerMessage({id: 'continue'});
        this.sendEvent(0, {id: 'continueAllAudioBuses'});
        return true;

      case 'releaseTouchAction':
        if (this.heldTaps[event.action]) {
          this.heldTaps[event.action]--;
        }
        this.releaseTouchAction(event.action);
        return true;

      case 'keyPress':
        var key = event.key;
        if (key.length == 1) {
          key = key.toUpperCase();
        }
        switch (key) {
          // ★ The original pauses on the keys 6 to 9 until the next key
          // (`$8924`). The remake binds Escape to a pause panel instead, as
          // the sibling remakes do — a browser tab that loses focus has to
          // stop somewhere (ZADANI chap. 10).
          case 'Escape':
          case 'GamepadExit':
            this.pauseGame();
            return true;
          case 'Touch':
            if (this.borderEntity.leftControlEntity && this.borderEntity.leftControlEntity.pointOnEntity(event)) {
              this.app.inputEventsManager.touchesMap[event.identifier] = this.borderEntity.leftControlEntity;
              this.touchStart(event, 'left', this.borderEntity.leftControlEntity);
              return true;
            }
            if (this.borderEntity.rightControlEntity && this.borderEntity.rightControlEntity.pointOnEntity(event)) {
              this.app.inputEventsManager.touchesMap[event.identifier] = this.borderEntity.rightControlEntity;
              this.touchStart(event, 'right', this.borderEntity.rightControlEntity);
              return true;
            }
            break;
          case 'RetryTouch':
            this.setControl(event.action, true);
            return true;
        }
        var action = this.controlAction(key);
        if (action !== false) {
          this.setControl(action, true);
          return true;
        }
        break;

      case 'keyRelease':
        var releasedKey = event.key;
        if (releasedKey.length == 1) {
          releasedKey = releasedKey.toUpperCase();
        }
        if (releasedKey == 'Touch') {
          this.touchEnd(event);
          return true;
        }
        var releasedAction = this.controlAction(releasedKey);
        if (releasedAction !== false) {
          this.setControl(releasedAction, false);
          return true;
        }
        break;

      case 'keyMove':
        if (event.key == 'Touch') {
          this.touchMove(event);
          return true;
        }
        break;

      case 'errorAudioBus':
        this.app.showErrorMessage(event.error, 'reopen');
        return true;
    }

    return false;
  } // handleEvent

  /** pauses the worker and opens the pause menu */
  pauseGame() {
    if (this.desktopEntity.modalEntity || this.gameOver) {
      return;
    }
    this.sendWorkerMessage({id: 'pause'});
    this.sendEvent(0, {id: 'pauseAllAudioBuses'});
    this.desktopEntity.addModalEntity(new PauseGameEntity(this.desktopEntity, 48, 64, 160, 72, 'PAUSE GAME', 'GameOverModel'));
  } // pauseGame

  handleWorkerMessage(event) {
    var data = event.data;
    switch (data.id) {
      case 'frame':
        if (this.fps.lastPass !== false && data.pass > this.fps.lastPass) {
          this.fps.ticks += data.pass-this.fps.lastPass;
        }
        this.fps.lastPass = data.pass;
        this.app.score = data.score;
        this.app.hiScore = Math.max(this.app.hiScore || 0, data.score || 0);
        this.app.lives = data.lives;
        // ★ M6: what the frame sounds like goes to the beeper's stream
        this.app.audioManager.hearFrame(data);
        if (this.gameAreaEntity) {
          this.gameAreaEntity.setFrame(data, performance.now());
        }
        this.updateBorder(data.border);
        this.fps.messageDraws++;
        this.drawModel();
        this.needDraw = false;
        break;
      case 'gameOver':
        // the end of a game comes with the rules (M4)
        if (!this.gameOver) {
          this.gameOver = true;
          this.app.score = data.score;
          this.app.hiScore = Math.max(this.app.hiScore || 0, data.score || 0);
          this.app.lives = data.lives || 0;
          this.app.setModel('GameOverModel');
        }
        break;
      case 'error':
        console.error(data.message);
        break;
    }
  } // handleWorkerMessage

  /**
   * ★ The border is the paper of the stage (`$8A7B`): black, blue, green,
   * cyan, red.
   * @param {number} border - The colour, 0-7.
   */
  updateBorder(border) {
    var color = ZXColor[ZXColor.colorsNames[(border || 0) & 7]];
    if (this.borderEntity.bkColor !== color) {
      this.borderEntity.bkColor = color;
      this.desktopEntity.bkColor = color;
    }
  } // updateBorder

  /**
   * Maps a key or gamepad event onto a control action. The keyboard keys are
   * **only** the configured ones (`app.controls.keyboard` — the arrows,
   * SPACE to fire and B for the bomb by default, remapped from SETTINGS);
   * the gamepad keys are the fixed names the library gives its buttons.
   * @param {string} key - The event key.
   * @returns {string|false} The action, or false.
   */
  controlAction(key) {
    var kb = this.app.controls.keyboard;
    var is = (configured) => configured === key
      || (typeof configured === 'string' && configured.length == 1 && configured.toUpperCase() === key);
    if (is(kb.up) || key == 'GamepadUp') { return 'up'; }
    if (is(kb.down) || key == 'GamepadDown') { return 'down'; }
    if (is(kb.left) || key == 'GamepadLeft') { return 'left'; }
    if (is(kb.right) || key == 'GamepadRight') { return 'right'; }
    if (is(kb.fire) || key == 'GamepadFire' || key == 'GamepadOK') { return 'fire'; }
    if (is(kb.bomb) || key == 'GamepadJump') { return 'bomb'; }
    return false;
  } // controlAction

  /**
   * What this half of the screen does: the stick or the buttons
   * (controlsOptions.touchscreen.halves). Which half is which is the
   * left-handed / right-handed choice in SETTINGS.
   * @param {string} side - 'left' or 'right'.
   * @returns {Object} {icon, zones}
   */
  touchHalf(side) {
    var ts = this.app.controlsOptions.touchscreen;
    return ts.halves[ts.types[this.app.controls.touchscreen.type][side].half];
  } // touchHalf

  /**
   * Icons into the border: what each half of the screen does. The border draws
   * them only where there is room for them outside the play area.
   */
  showTouchIcons() {
    if (!this.app.controls.touchscreen.supported || !this.borderEntity) {
      return;
    }
    var icons = this.app.controlsOptions.touchscreen.icons;
    this.borderEntity.setGameControlIcons(icons[this.touchHalf('left').icon],
                                          icons[this.touchHalf('right').icon]);
  } // showTouchIcons

  /**
   * The zone of the layout under the finger. `rect` is a fraction of the half,
   * so it is worked out from where on that half the finger is, not from pixels.
   * @param {Object} event - The touch event (x, y).
   * @param {string} side - 'left' or 'right'.
   * @param {Object} entity - The half of the screen (borderEntity).
   * @returns {Object|false} The zone, or false.
   */
  touchZone(event, side, entity) {
    var half = this.touchHalf(side);
    var width = Math.max(entity.width, 1), height = Math.max(entity.height, 1);
    var rx = (event.x-(entity.parentX+entity.x))/width;
    var ry = (event.y-(entity.parentY+entity.y))/height;
    for (var z = 0; z < half.zones.length; z++) {
      var r = half.zones[z].rect;
      if (rx >= r[0] && rx <= r[0]+r[2] && ry >= r[1] && ry <= r[1]+r[3]) {
        return half.zones[z];
      }
    }
    return false;
  } // touchZone

  /**
   * A new touch on a half of the screen. There can be several at once: each
   * keeps its own record in `touchesGameControls` and the control state is
   * their sum, so flying and firing go together.
   * @param {Object} event - The touch event.
   * @param {string} side - 'left' or 'right'.
   * @param {Object} entity - The half of the screen.
   */
  touchStart(event, side, entity) {
    var zone = this.touchZone(event, side, entity);
    var control = {side: side, entity: entity, action: false,
                   type: zone === false ? 'none' : zone.type,
                   control: zone === false ? false : zone.control,
                   actions: zone === false ? false : zone.actions,
                   tap: zone !== false && zone.type == 'button' && !!zone.tap,
                   since: this.app.now,
                   origin: {x: event.x, y: event.y},
                   at: {x: event.x, y: event.y}};
    this.app.inputEventsManager.touchesGameControls[event.identifier] = control;
    // A button holds its action from the moment the finger lands; the stick
    // does nothing until the finger moves, so a tap on it sends nothing.
    if (zone !== false && zone.type == 'button') {
      control.action = zone.action;
      this.setControl(zone.action, true);
    }
  } // touchStart

  /**
   * The finger came up. A short tap has to be **held**: the worker reads the
   * controls once per pass of the main loop (70 ms), so a tap shorter than
   * one pass would never be seen at all.
   * @param {Object} event - The touch event.
   */
  touchEnd(event) {
    var controls = this.app.inputEventsManager.touchesGameControls;
    var control = controls[event.identifier];
    if (control === undefined) {
      return;
    }
    delete controls[event.identifier];
    if (control.action === false) {
      return;
    }
    var rest = this.app.controlsOptions.touchscreen.tapHoldTime-(this.app.now-control.since);
    if (control.tap && rest > 0) {
      this.heldTaps[control.action] = (this.heldTaps[control.action] || 0)+1;
      this.sendEvent(rest, {id: 'releaseTouchAction', action: control.action});
      return;
    }
    [].concat(control.action).forEach((action) => this.releaseTouchAction(action));
  } // touchEnd

  /**
   * Releases an action, but only when no other finger is still holding it —
   * two fingers on the same action must not cancel each other.
   * @param {string} action - The control action.
   */
  releaseTouchAction(action) {
    if (this.heldTaps[action]) {
      return;
    }
    var controls = this.app.inputEventsManager.touchesGameControls;
    var held = Object.keys(controls).some((id) => controls[id].action !== false
                                                  && [].concat(controls[id].action).indexOf(action) !== -1);
    if (!held) {
      this.setControl(action, false);
    }
  } // releaseTouchAction

  /**
   * The finger moved. The stick is **absolute**: the direction is where the
   * finger has moved to from where it landed, with a dead zone of
   * `joystickStep` in the middle. It holds two directions at once, the
   * diagonals.
   * @param {Object} event - The touch event.
   */
  touchMove(event) {
    var controls = this.app.inputEventsManager.touchesGameControls;
    var control = controls[event.identifier];
    if (control === undefined || control.type != 'joystick') {
      return;
    }
    control.at = {x: event.x, y: event.y};
    var step = this.app.controlsOptions.touchscreen.joystickStep;
    var axis = {x: false, y: false};
    if (control.control == 'horizontal' || control.control == 'both') {
      if (event.x-control.origin.x < -step) { axis.x = control.actions.left; }
      if (event.x-control.origin.x > step) { axis.x = control.actions.right; }
    }
    if (control.control == 'vertical' || control.control == 'both') {
      if (event.y-control.origin.y < -step) { axis.y = control.actions.up; }
      if (event.y-control.origin.y > step) { axis.y = control.actions.down; }
    }
    var next = [axis.x, axis.y].filter((action) => action !== false);
    var previous = control.action === false ? [] : [].concat(control.action);
    if (previous.length == next.length && previous.every((action) => next.indexOf(action) !== -1)) {
      return;
    }
    control.action = next.length == 0 ? false : (next.length == 1 ? next[0] : next);
    previous.forEach((action) => {
      if (next.indexOf(action) === -1) {
        this.releaseTouchAction(action);
      }
    });
    next.forEach((action) => this.setControl(action, true));
  } // touchMove

  updateFps(timestamp) {
    if (!this.fpsEnabled) {
      return;
    }
    this.fps.loops++;
    if (this.fps.since === false) {
      this.fps.since = timestamp;
      return;
    }
    var elapsed = timestamp-this.fps.since;
    if (elapsed >= 1000) {
      this.borderEntity.setFps(Math.round(this.fps.loops*1000/elapsed)+'/'+Math.round(this.fps.ticks*1000/elapsed)+'/'+Math.round(this.fps.messageDraws*1000/elapsed)+'/'+Math.round(this.fps.loopDraws*1000/elapsed)+' FPS');
      this.fps.loops = 0;
      this.fps.ticks = 0;
      this.fps.messageDraws = 0;
      this.fps.loopDraws = 0;
      this.fps.since = timestamp;
    }
  } // updateFps

  loopModel(timestamp) {
    super.loopModel(timestamp);

    if (this.desktopEntity.modalEntity) {
      this.desktopEntity.modalEntity.loopEntity(timestamp);
    }

    // R-045: counted before the needDraw branch; R-037: the loop draws only
    // when no worker message has drawn since its last pass
    this.updateFps(timestamp);
    // the smooth scroll: between two frames of the worker the landscape
    // moves on by a pixel when its time has come (GameAreaEntity)
    if (this.gameAreaEntity && this.gameAreaEntity.step(performance.now())) {
      this.needDraw = true;
    }
    if (this.needDraw) {
      this.fps.loopDraws++;
      this.drawModel();
    }
    this.needDraw = true;
  } // loopModel

} // GameModel
