const { AbstractModel } = await import('./svision/js/abstractModel.js?ver='+window.srcVersion);
const { BorderEntity } = await import('./borderEntity.js?ver='+window.srcVersion);
const { ZXVideoRAMEntity } = await import('./svision/js/platform/canvas2D/zx/zxVideoRAMEntity.js?ver='+window.srcVersion);
const { TextEntity } = await import('./svision/js/platform/canvas2D/textEntity.js?ver='+window.srcVersion);
const { ZXColor } = await import('./svision/js/platform/canvas2D/zx/zxColor.js?ver='+window.srcVersion);
const { RomLoader } = await import('./romLoader.js?ver='+window.srcVersion);
const { TapeSounds } = await import('./tapeSounds.js?ver='+window.srcVersion);
// begin code

/**
 * Loading from tape, the way the original does it: `LOAD ""` typed on the ZX
 * keyboard, then the six blocks of the Penetrator tape in its own order and
 * timing, and what the ROM and the tape's BASIC put on the screen meanwhile.
 *
 * ★ The tape has **no loader of its own and no protection**
 * (sources/docs/tape_layout.md): a header and eight lines of BASIC, the
 * picture `s` to `$4000` and the program `p`, all at the ROM's speed. What
 * the screen shows is measured on a load simulated pulse by pulse
 * (tools/traceloading.py) and is the work of romLoader.js, checked against
 * it frame by frame (tools/matchtape.mjs):
 *
 * - `Program: penetrator` on row 1, black on white
 * - the BASIC runs: `BORDER 1: PAPER 1: INK 1: CLS` — everything **blue on
 *   blue**, so that the ROM's `Bytes: s` on the bottom row cannot be seen
 * - the picture arrives byte by byte: the three thirds of the bitmap in the
 *   ULA's interleaved order in blue on blue — **invisible** — and only the
 *   attributes at the end bring it out, row by row from the top
 * - `Bytes: p` wipes seventeen cells of the picture's bottom left corner
 *   blue, and the program loads under the picture
 * - the program starts and ★ waits for a key over the picture (`$8005`)
 *
 * The three headers and the picture's block are played **with their bytes**
 * (audioManager.tapeBlockSound): the sound sends an event after every byte
 * and the picture is put into the video memory out of the very bytes that
 * were heard. The BASIC and the program are not in the remake's data — not
 * a byte of the program is in the repository: they are a pilot tone and
 * noise in the block's timing.
 *
 * The remake shortens the waits (as its siblings do): the pilot tones to
 * PILOT_MS, the pauses to PAUSE_MS, the BASIC to BASIC_MS and the program's
 * three minutes to PROGRAM_MS; data/tape.json keeps the tape's own numbers.
 * The picture's block is whole: it takes the time its 6912 bytes take.
 */
export class TapeLoadingModel extends AbstractModel {

  constructor(app) {
    super(app);
    this.id = 'TapeLoadingModel';

    this.inputLineEntity = null;
    this.commandPhase = 0;
    // the K cursor, the keyword, the quotes; the L cursor flashes at the end
    this.command = ['K', 'LOAD L', 'LOAD "L', 'LOAD ""L', ''];
    this.screenEntity = null;
    this.app.stack.flashState = false;
    this.tapeBreak = false;
    // ★ the line BREAK reports while the ROM loads the BASIC: the command
    // typed directly, 0:1
    this.tapeBreakLine = '0:1';
    // whether BREAK gets its report. While the ROM loads the BASIC it does.
    // ? Once the BASIC runs, DF_SZ is 0 (`POKE 23659,0`) and the ROM has no
    // lower screen to print a report into; what the machine does then is not
    // measured, and the remake goes straight back to the menu
    this.breakable = true;
    this.tapePhase = false;
    this.tape = null;
    this.blocks = null;
    this.loading = null;
    this.loader = null;
    // the loop of POKEs in progress: how many are in, when it started
    this.pokes = null;
    // the end of the tape: the original waits for a key over the picture
    this.waitingForKey = false;
  } // constructor

  /**
   * The tape as a script: the blocks in the order of the tape, the pauses
   * between them and what happens on the screen in between.
   * @returns {Object[]} The steps.
   */
  script() {
    var pause = (n, extra) => Object.assign({id: 'pause', duration: TapeLoadingModel.PAUSE_MS[n-1]}, extra || {});
    var pilot = (n) => ({id: 'pilot', block: n, duration: TapeLoadingModel.PILOT_MS[n-1]});
    return [
      {id: 'pause', duration: 1000},
      // the ROM loads the BASIC: header, then the program
      {id: 'block', block: 1, end: {id: 'programName', header: 1}},
      pause(1),
      pilot(2),
      {id: 'noise', block: 2, duration: TapeLoadingModel.BASIC_MS, end: {id: 'runBasic'}},
      pause(2),
      // LOAD "s" CODE 16384: header, then the picture
      {id: 'block', block: 3, end: {id: 'bytesHeader', header: 3}},
      pause(3),
      {id: 'block', block: 4},
      pause(4),
      // LOAD "p" CODE: header, then the program — noise, cut short
      {id: 'block', block: 5, end: {id: 'bytesHeader', header: 5}},
      pause(5),
      pilot(6),
      {id: 'noise', block: 6, duration: TapeLoadingModel.PROGRAM_MS},
      // ★ USR 32768: the wait for a key over the picture
      {id: 'pause', duration: TapeLoadingModel.KEY_MS, start: {id: 'waitForKey'}}
    ];
  } // script

  init() {
    super.init();

    this.borderEntity.bkColor = ZXColor.white;
    this.desktopEntity.bkColor = ZXColor.white;

    // the machine's screen, written by the loader (romLoader.js)
    this.screenEntity = new ZXVideoRAMEntity(this.desktopEntity, 0, 0);
    this.screenEntity.clear(0, RomLoader.BASIC_ATTRIBUTE);
    this.desktopEntity.addEntity(this.screenEntity);

    // the bottom line: the command being typed, then the reports
    this.inputLineEntity = new TextEntity(this.desktopEntity, this.app.fonts.zxFonts8x8Mono, 0, 23*8, 32*8, 8, '© 1982 Sinclair Research Ltd', ZXColor.black, false, {align: 'left'});
    this.desktopEntity.addEntity(this.inputLineEntity);

    // the tape and the picture: at once from localStorage, or from the
    // server when they are missing there (R-062)
    this.loadDataFiles(['tape', 'loading'], (files) => this.initData(files));
  } // init

  /**
   * The part of init() that needs the data files.
   * @param {Object|null} files - tape and loading, or null.
   */
  initData(files) {
    if (this.app.model !== this) {
      return;
    }
    files = files || {};
    this.loading = files.loading;
    if (!files.tape || !files.tape.blocks || !this.loading) {
      this.inputLineEntity.setText('TAPE DATA MISSING (tools/mktape.py)');
      this.sendEvent(3000, {id: 'setMenuModel'});
      return;
    }
    // the pilots cut to PILOT_MS for the sound; the tape's own numbers stay
    // in the data
    this.blocks = files.tape.blocks.map((block, i) => Object.assign({}, block,
      {pilotPulses: Math.round(TapeLoadingModel.PILOT_MS[i]*3500/block.pilot)}));
    this.app.audioManager.tapeData = {blocks: this.blocks};
    this.app.audioManager.tapeScreen = TapeSounds.base64(this.loading.screen);
    this.tape = this.script();

    this.loader = new RomLoader(this.loading);
    this.loader.reset();
    this.loader.dirty.length = 0;
    this.screenEntity.restore(this.loader.screen);

    this.sendEvent(0, {id: 'openAudioBus', bus: 'sounds', options: {}});
    this.sendEvent(1000, {id: 'updateCommand'});

    this.app.stack.flashState = false;
    this.sendEvent(330, {id: 'changeFlashState'});
  } // initData

  newBorderEntity() {
    // no X in the border, like the other screens: a click or a touch anywhere
    // in the border is BREAK (handleEvent) while the ROM loads the BASIC, a
    // second one goes back to the menu; from the BASIC on it goes back at
    // once, and Escape or GamepadExit go back straight away always
    return new BorderEntity(false, false);
  } // newBorderEntity

  shutdown() {
    super.shutdown();
    this.sendEvent(0, {id: 'closeAllAudioBuses'});
  } // shutdown

  /**
   * The next step of the tape.
   */
  nextStep() {
    if (this.tapeBreak) {
      return;
    }
    var step = this.tape[this.tapePhase];
    if (step.start) {
      this.handleEvent(step.start);
    }
    switch (step.id) {
      case 'block':
        this.sendEvent(0, {id: 'playSound', bus: 'sounds', sound: 'tapeBlock'+step.block, options: false});
        this.sendEvent(0, {id: 'setBorderAnimation', value: 'pilotTone'});
        // the block ends itself with `tapeBlockEnd`; this only catches a bus
        // that never got to play it. The length is the sound's own
        // (audioManager.tapeBlockMs)
        this.sendEvent(this.app.audioManager.tapeBlockMs(step.block)+2000, {id: 'updateTape'});
        return;
      case 'pilot':
        this.sendEvent(0, {id: 'playSound', bus: 'sounds', sound: 'tapePilot'+step.block, options: {repeat: true}});
        this.sendEvent(0, {id: 'setBorderAnimation', value: 'pilotTone'});
        this.sendEvent(step.duration, {id: 'updateTape'});
        return;
      case 'noise':
        this.sendEvent(0, {id: 'playSound', bus: 'sounds', sound: 'tapeNoise'+step.block, options: false});
        this.sendEvent(0, {id: 'setBorderAnimation', value: 'dataTone'});
        this.sendEvent(step.duration, {id: 'updateTape'});
        return;
      case 'pause':
        this.sendEvent(0, {id: 'stopAudioBus', bus: 'sounds'});
        this.sendEvent(0, {id: 'setBorderAnimation', value: false});
        this.sendEvent(step.duration, {id: 'updateTape'});
        return;
    }
  } // nextStep

  /**
   * The step is over: what it leaves behind, and the step after it.
   */
  endStep() {
    this.cancelEvent('updateTape');
    var step = this.tape[this.tapePhase];
    if (step.end) {
      this.handleEvent(step.end);
    }
    this.tapePhase++;
    if (this.tapePhase < this.tape.length) {
      this.nextStep();
    } else {
      this.sendEvent(0, {id: 'setMenuModel'});
    }
  } // endStep

  /**
   * Copies what the loader wrote into its screen to the entity.
   */
  flushLoader() {
    var dirty = this.loader.dirty;
    for (var i = 0; i < dirty.length; i++) {
      this.screenEntity.pokeOffset(dirty[i], this.loader.screen[dirty[i]]);
    }
    dirty.length = 0;
  } // flushLoader

  /**
   * The ten characters of a header's name (data/tape.json: the header's
   * bytes in hex, the flag and the type first).
   * @param {number} number - The block, 1-6.
   * @returns {string}
   */
  headerName(number) {
    var bytes = this.blocks[number-1].bytes;
    var name = '';
    for (var i = 2; i < 12; i++) {
      name += String.fromCharCode(parseInt(bytes.substr(i*2, 2), 16));
    }
    return name;
  } // headerName

  handleEvent(event) {
    if (super.handleEvent(event)) {
      return true;
    }

    switch (event.id) {

      case 'changeFlashState':
        this.app.stack.flashState = !this.app.stack.flashState;
        this.sendEvent(330, {id: 'changeFlashState'});
        return true;

      case 'updateCommand':
        this.inputLineEntity.options.animationMode = 'flashReverseColors';
        this.inputLineEntity.setText(this.command[this.commandPhase]);
        this.inputLineEntity.options.flashMask = '';
        if (this.command[this.commandPhase].length > 0) {
          this.inputLineEntity.options.flashMask = this.inputLineEntity.options.flashMask.padStart(this.command[this.commandPhase].length-1, ' ')+'#';
        }
        this.commandPhase++;
        this.sendEvent(0, {id: 'playSound', bus: 'sounds', sound: 'keyboardSound', options: false});
        if (this.commandPhase < this.command.length) {
          this.sendEvent(TapeLoadingModel.KEY_TYPE_MS, {id: 'updateCommand'});
        } else {
          this.inputLineEntity.hide = true;
          this.inputLineEntity.options.animationMode = false;
          this.inputLineEntity.options.flashMask = '';
          this.tapePhase = 0;
          this.nextStep();
        }
        return true;

      case 'updateTape':
        if (!this.tapeBreak && this.tapePhase !== false) {
          this.endStep();
        }
        return true;

      case 'tapePilotEnd':
        if (!this.tapeBreak) {
          this.sendEvent(0, {id: 'setBorderAnimation', value: 'dataTone'});
        }
        return true;

      case 'tapeByte':
        // ★ a byte of the picture's block has gone down the tape: LD-BYTES
        // puts it where the header said, from `$4000` on
        if (!this.tapeBreak && event.data.block == TapeLoadingModel.SCREEN_BLOCK) {
          this.loader.byte(event.data.at, event.data.value);
          this.flushLoader();
        }
        return true;

      case 'tapeBlockEnd':
        var step = this.tapePhase === false ? null : this.tape[this.tapePhase];
        if (!this.tapeBreak && step && step.id == 'block' && step.block == event.data.block) {
          this.endStep();
        }
        return true;

      case 'programName':
        this.loader.programName(this.headerName(event.header));
        this.flushLoader();
        return true;

      case 'runBasic':
        // ★ lines 5 and 10: CLEAR, then BORDER 1: PAPER 1: INK 1: CLS; the
        // loop of line 25 follows in loopModel
        this.breakable = false;
        this.loader.clear();
        this.loader.colours();
        this.flushLoader();
        this.borderEntity.bkColor = ZXColor.color(this.loader.border);
        this.pokes = {done: 0, start: null};
        return true;

      case 'bytesHeader':
        // ★ the ROM's report of a header found — blue on blue
        this.finishPokes();
        this.loader.bytesHeader(this.headerName(event.header));
        this.flushLoader();
        return true;

      case 'waitForKey':
        this.waitingForKey = true;
        return true;

      case 'setMenuModel':
        this.app.setModel('MenuModel');
        return true;

      case 'keyPress':
        switch (event.key) {
          case 'Escape':
          case 'GamepadExit':
            this.app.setModel('MenuModel');
            return true;
          case ' ':
          case 'Enter':
          case 'GamepadOK':
            if (this.break()) {
              return true;
            }
            break;
          case 'Mouse1':
          case 'Mouse2':
          case 'Mouse4':
            this.app.inputEventsManager.keysMap[event.key] = this.borderEntity;
            return true;
          case 'Touch':
            this.app.inputEventsManager.touchesMap[event.identifier] = this.borderEntity;
            return true;
        }
        break;

      case 'keyRelease':
        switch (event.key) {
          case 'Mouse1':
          case 'Mouse2':
          case 'Mouse4':
            if (this.app.inputEventsManager.keysMap[event.key] === this.borderEntity) {
              this.break();
            }
            return true;
          case 'Touch':
            if (this.app.inputEventsManager.touchesMap[event.identifier] === this.borderEntity) {
              this.break();
            }
            return true;
        }
        break;

      case 'errorAudioBus':
        this.app.showErrorMessage(event.error, 'reopen');
        return true;
    }

    return false;
  } // handleEvent

  /**
   * Stops the load the way BREAK does on the real machine, or leaves when
   * the tape is already stopped. From the BASIC on the remake goes straight
   * back to the menu (`breakable`) — and that is also the key the original
   * waits for at the end of the tape.
   * @returns {boolean} True when the event was consumed.
   */
  break() {
    if (this.tapeBreak) {
      this.app.setModel('MenuModel');
      return true;
    }

    if (this.tapePhase !== false) {
      if (!this.breakable) {
        this.app.setModel('MenuModel');
        return true;
      }
      this.cancelEvent('updateTape');
      this.cancelEvent('setMenuModel');
      this.sendEvent(0, {id: 'stopAudioBus', bus: 'sounds'});
      this.tapeBreak = true;
      this.inputLineEntity.setText('D BREAK - CONT repeats, '+this.tapeBreakLine);
      this.inputLineEntity.hide = false;
      this.sendEvent(0, {id: 'setBorderAnimation', value: false});
      this.sendEvent(5000, {id: 'setMenuModel'});
      return true;
    }
    return false;
  } // break

  /**
   * ★ Line 25, `FOR x=23232 TO 23263: POKE x,9: NEXT x`: row 22 goes blue a
   * cell at a time. BASIC takes some frames over the loop; here the cells
   * are spread evenly over POKES_MS.
   * @param {number} timestamp - The model's clock, ms.
   */
  runPokes(timestamp) {
    var pokes = this.pokes;
    if (!pokes || this.tapeBreak) {
      return;
    }
    if (pokes.start === null) {
      pokes.start = timestamp;
    }
    var total = this.loader.pokes();
    var due = Math.min(total, Math.floor(total*(timestamp-pokes.start)/TapeLoadingModel.POKES_MS));
    while (pokes.done < due) {
      this.loader.poke(pokes.done++);
    }
    this.flushLoader();
    if (pokes.done >= total) {
      this.pokes = null;
    }
  } // runPokes

  /** the loop of POKEs is over by the time the ROM reports a header */
  finishPokes() {
    if (this.pokes) {
      while (this.pokes.done < this.loader.pokes()) {
        this.loader.poke(this.pokes.done++);
      }
      this.pokes = null;
    }
  } // finishPokes

  loopModel(timestamp) {
    super.loopModel(timestamp);
    this.runPokes(timestamp);
    this.drawModel();
  } // loopModel

} // TapeLoadingModel

/** the block of the tape that carries the picture */
TapeLoadingModel.SCREEN_BLOCK = 4;
/** the pilot tones of the six blocks as the remake plays them, in ms (the tape's: 5.0 and 2.0 s) */
TapeLoadingModel.PILOT_MS = [3000, 2000, 3000, 2000, 3000, 2000];
/** the pauses after the six blocks as the remake plays them, in ms (the tape's: about 1 s) */
TapeLoadingModel.PAUSE_MS = [1000, 1000, 1000, 1000, 1000, 0];
/** the noise for the BASIC, in ms (the tape's 257 bytes: 1.3 s) */
TapeLoadingModel.BASIC_MS = 1300;
/** the noise for the program, in ms (the tape's 32 770 bytes: 2 min 50 s) */
TapeLoadingModel.PROGRAM_MS = 6000;
/** how long the loop of 32 POKEs takes, in ms */
TapeLoadingModel.POKES_MS = 300;
/** how long the end of the tape waits for a key before the menu comes back by itself, in ms */
TapeLoadingModel.KEY_MS = 10000;
/** between the keys of the command typed, in ms */
TapeLoadingModel.KEY_TYPE_MS = 800;
