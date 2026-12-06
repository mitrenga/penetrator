const { AbstractAudioManager } = await import('./svision/js/audio/abstractAudioManager.js?ver='+window.srcVersion);
const { AudioWorkletHandler } = await import('./svision/js/audio/audioWorkletHandler.js?ver='+window.srcVersion);
const { AudioScriptProcessorHandler } = await import('./svision/js/audio/audioScriptProcessorHandler.js?ver='+window.srcVersion);
const { AudioSilentHandler } = await import('./svision/js/audio/audioSilentHandler.js?ver='+window.srcVersion);
const { AudioChipHandler } = await import('./svision/js/audio/audioChipHandler.js?ver='+window.srcVersion);
const { Tool } = await import('./svision/js/tool.js?ver='+window.srcVersion);
const { ZXMachineSounds } = await import('./svision/js/platform/canvas2D/zx/zxMachineSounds.js?ver='+window.srcVersion);
const { TapeSounds } = await import('./tapeSounds.js?ver='+window.srcVersion);
const { BeeperSound } = await import('./beeperSound.js?ver='+window.srcVersion);
// begin code

/**
 * Audio manager. ★ The original has a one-bit beeper on bit 4 of port `$FE`
 * and nothing else, so there is one slider (R-024) — and two buses, by how
 * the sound comes about:
 *
 * **`game`** (M6) is the game's own sound. ★ The original makes it in loops
 * inside its main loop — four calls of `$A499` a pass, a tune in every
 * interlude — so there is no list of sounds to prepare: the worker says,
 * frame by frame, which sounds the pass made, {@link AudioManager#hearFrame}
 * turns them into the original's writes to port `$FE` (beeperSound.js,
 * held write by write against the original by tools/matchsound.mjs) and
 * hands them, placed in T states on the game's clock, to svision's beeper
 * in an AudioWorklet (`AudioChipHandler`, `ChipStream`, `audio/chip/
 * beeper.js`). The audio thread keeps the spacing of the writes whatever
 * the worker's timer does.
 *
 * **`sounds`** is svision's pulse handlers: prepared lists of pulses. It
 * plays the tape (SHOW TAPE LOADING), the ROM's key click and the sample
 * of the SOUNDS dialog — the start of the tune of `P L A Y E R  n`.
 *
 * The tape is the six blocks as data/tape.json times them (tools/mktape.py) —
 *
 * - `tapeBlock<n>`: a block **with its bytes** (tapeSounds.js) — the three
 *   headers and the picture's block `s`, whose `tapeByte` events put the
 *   picture into the video memory (tapeLoadingModel.js)
 * - `tapePilot<n>` and `tapeNoise<n>`: the pilot tone and data of no
 *   content for the BASIC and the program `p`, which the remake does not
 *   carry
 *
 * ? The siren of the original's menu (`$A518`) is not converted: the
 * remake's menu is silent (R-024) and the original's title and menu are
 * not shown.
 */
export class AudioManager extends AbstractAudioManager {

  /**
   * ★ The bus of the game's sound: the beeper, and the unit a write is
   * placed by is a **T state** of the 48K's Z80 — the stream's "frame" is a
   * millisecond of the game's clock (3 500 T), so a pass may be of any
   * length. The writes are placed 70 ms ahead of the audio thread; a pass
   * that comes more than half a second early or at all late re-anchors
   * the stream (svision `ChipStream`).
   */
  static get GAME_OPTIONS() {
    return {chip: 'Beeper', chipSource: 'audio/chip/beeper.js', clock: BeeperSound.CLOCK,
            rate: 1000, lines: BeeperSound.CLOCK/1000, latency: 0.07, maxLead: 0.5, gain: 1};
  } // GAME_OPTIONS

  /** how many notes of the tune of `P L A Y E R  n` the SOUNDS dialog plays */
  static get SAMPLE_NOTES() { return 12; }

  constructor(app) {
    super(app);
    this.id = 'AudioManager';
    // the one slider, out of its cookie (the volume dialog writes it); 5 the
    // first time
    this.volume = {};
    this.volume.sounds = Math.min(10, Math.max(0, Math.round(Number(Tool.readCookie('audioBusSoundsLevel', 5)))));
    // data/tape.json and the bytes of the block `s`, handed over by the tape
    // loading (they may have come from the server rather than from
    // localStorage)
    this.tapeData = null;
    this.tapeScreen = null;
    // the game's sound (beeperSound.js), built when data/sound.json is there
    this.beeper = null;
    // the tunes as they sound, by name: each is made once
    this.tunes = {};
    // until when, on the game's clock in ms, the sound laid so far runs
    this.busy = 0;
  } // constructor

  /**
   * The game's sound out of data/sound.json, once the file has arrived.
   * @returns {BeeperSound|null}
   */
  getBeeper() {
    if (this.beeper === null) {
      // not kept while there is none: the next model may have it from the
      // server (R-062)
      var sound = this.loadDataFile('sound');
      this.beeper = sound ? new BeeperSound(sound) : null;
    }
    return this.beeper;
  } // getBeeper

  /** a new game: its clock starts anew */
  resetGame() {
    this.busy = 0;
  } // resetGame

  /**
   * ★ The sound of a frame of the worker (M6): the tune an interlude
   * starts, or the calls of the game's sound a pass made — as the
   * original's writes to port `$FE`, placed in T states from the frame's
   * place on the game's clock (`clock`, in ms). The calls of a pass are
   * laid over it by BeeperSound.layout: each at its place in the pass, or
   * after the one before.
   * @param {Object} data - The `frame` message.
   */
  hearFrame(data) {
    if (!data.tune && !(data.sounds && data.sounds.length)) {
      return;
    }
    var beeper = this.getBeeper();
    if (!beeper) {
      return;
    }
    var perMs = BeeperSound.CLOCK/1000;
    var writes;
    if (data.tune) {
      var tune = this.tunes[data.tune];
      if (!tune) {
        var run = beeper.tune(data.tune);
        tune = {writes: [], length: run.length};
        for (var i = 0; i < run.writes.length; i += 2) {
          tune.writes.push([run.writes[i], 0, run.writes[i+1]]);
        }
        this.tunes[data.tune] = tune;
      }
      writes = tune.writes;
      this.busy = data.clock+tune.length/perMs;
    } else {
      var laid = BeeperSound.layout(data.sounds.map((sound) => beeper.call(sound)),
                                    Math.round(data.passMs*perMs),
                                    Math.round((this.busy-data.clock)*perMs));
      writes = laid.writes.map((write) => [write[0], 0, write[1]]);
      this.busy = data.clock+laid.busy/perMs;
    }
    this.writeChip('game', {frame: data.clock, writes: writes});
  } // hearFrame

  /**
   * Reads a data file delivered with appData; see {@link Tool.loadDataFile}.
   * @param {string} key - The data file name without its extension.
   * @returns {Object|null} The parsed content, or null.
   */
  loadDataFile(key) {
    // through the model: a file its loadDataFiles() had to get from the
    // server is there, not in localStorage (R-062)
    var model = this.app.model;
    return model && model.loadDataFile ? model.loadDataFile(key) : Tool.loadDataFile(key);
  } // loadDataFile

  /**
   * A block of the tape as the tape loading handed it over.
   * @param {number} number - The block, 1-6 in the order of the tape.
   * @returns {Object|null}
   */
  tapeBlock(number) {
    var tape = this.tapeData || this.loadDataFile('tape');
    return tape && tape.blocks && tape.blocks[number-1] ? tape.blocks[number-1] : null;
  } // tapeBlock

  /**
   * The bytes of a block as they go on the tape (flag and checksum
   * included), for the blocks the remake has them of.
   * @param {Object} block - The block of data/tape.json.
   * @returns {Uint8Array|string|null} The bytes, or null.
   */
  tapeBlockBytes(block) {
    if (block.bytes) {
      return block.bytes;                 // a header, in hex
    }
    if (block.block == AudioManager.SCREEN_BLOCK) {
      if (!this.tapeScreen) {
        var loading = this.loadDataFile('loading');
        this.tapeScreen = loading ? TapeSounds.base64(loading.screen) : null;
      }
      return this.tapeScreen;
    }
    return null;
  } // tapeBlockBytes

  /**
   * One block of the tape as it sounds, with its events (TapeSounds.block).
   * @returns {Object|false} svision pulse data, or false without the bytes.
   */
  tapeBlockSound(sampleRate, level, number) {
    var block = this.tapeBlock(number);
    var bytes = block ? this.tapeBlockBytes(block) : null;
    return bytes ? TapeSounds.block(sampleRate, level, block, bytes) : false;
  } // tapeBlockSound

  /** the pilot tone of a block, repeated for as long as the caller lets it play */
  tapePilotSound(sampleRate, level, number) {
    var block = this.tapeBlock(number);
    return block ? TapeSounds.pilot(sampleRate, level, block) : false;
  } // tapePilotSound

  /** data of no content in a block's timing */
  tapeNoiseSound(sampleRate, level, number) {
    var block = this.tapeBlock(number);
    return block ? TapeSounds.noise(sampleRate, level, block) : false;
  } // tapeNoiseSound

  /**
   * How long a block with bytes plays, in ms, **as it sounds** — a fallback
   * timer has to count with the rounding of the pulses to whole samples
   * (the lesson of Bobby Bearing, 2026-11-02).
   * @param {number} number - The block, 1-6.
   * @returns {number} Milliseconds, 0 without the data.
   */
  tapeBlockMs(number) {
    var sampleRate = this.getSampleRate();
    var audioData = this.tapeBlockSound(sampleRate, 1, number);
    return audioData ? TapeSounds.duration(audioData, sampleRate) : 0;
  } // tapeBlockMs

  createAudioHandler(bus, options) {
    var audioHandler = false;
    var volume = this.volumeLevel(this.volume.sounds);

    if (options.audioSilentHandler != 'disable' && volume == 0.0) {
      return new AudioSilentHandler(this.app);
    }

    if (this.unsupportedAudioBus == false) {
      this.unsupportedAudioBus = Tool.readCookie('unsupportedAudioBus', false);
    }

    if (bus == 'game') {
      // the beeper in a worklet: no fallback, a browser without
      // AudioWorklet plays the game silent (the pulse handlers of the other
      // bus fall back to the ScriptProcessor on their own)
      if (this.unsupportedAudioBus !== false) {
        if (this.unsupportedAudioBus == 'AudioChipHandler') {
          this.unsupportedAudioBus = 'AudioWorkletHandler';
        }
        return new AudioSilentHandler(this.app);
      }
      Object.assign(options, AudioManager.GAME_OPTIONS);
      var chipHandler = new AudioChipHandler(this.app);
      chipHandler.setBusVolume(volume);
      return chipHandler;
    }

    switch (this.unsupportedAudioBus) {
      case false:
        audioHandler = new AudioWorkletHandler(this.app);
        break;
      case 'AudioWorkletHandler':
        Tool.writeCookie('unsupportedAudioBus', 'AudioWorkletHandler');
        audioHandler = new AudioScriptProcessorHandler(this.app);
        break;
      default:
        Tool.writeCookie('unsupportedAudioBus', 'AudioScriptProcessorHandler');
        audioHandler = new AudioSilentHandler(this.app);
        break;
    }

    if (bus in this.restartSounds) {
      this.app.model.sendEvent(1, {id: 'playSound', bus: bus, sound: this.restartSounds[bus].sound, options: this.restartSounds[bus].options});
    }

    return audioHandler;
  } // createAudioHandler

  audioData(bus, sound, options) {
    var data = super.audioData(bus, sound, options);
    if (data !== false) {
      return data;
    }

    var sampleRate = this.getSampleRate();
    var level = this.volumeLevel(this.volume.sounds);
    var tape = /^tape(Block|Pilot|Noise)(\d+)$/.exec(sound);
    if (tape) {
      return this['tape'+tape[1]+'Sound'](sampleRate, level, Number(tape[2]));
    }
    switch (sound) {
      case 'keyboardSound': return ZXMachineSounds.keyClick(sampleRate, level);
      case 'volumeSample': return this.volumeSample(sampleRate, level);
    }
    return false;
  } // audioData

  /**
   * The sample of the SOUNDS dialog: ★ the start of the tune of
   * `P L A Y E R  n` (`$A37D`), the first thing a game plays — its first
   * `SAMPLE_NOTES` notes, by the original's player (beeperSound.js).
   * Without data/sound.json the machine's: the rising scale the ROM beeps.
   * @returns {Object} svision pulse data.
   */
  volumeSample(sampleRate, level) {
    var beeper = this.getBeeper();
    var sample = beeper ? BeeperSound.audioData(beeper.tune('player', AudioManager.SAMPLE_NOTES), sampleRate, level) : false;
    return sample || ZXMachineSounds.basicBeeps(sampleRate, level);
  } // volumeSample

  /**
   * A slider moved while its bus is open (the volume dialog): the game's
   * bus gets the level again.
   * @param {string} bus - The bus whose level may have changed.
   */
  refreshVolume(bus) {
    var handler = this.buses[bus];
    if (handler && typeof handler.setBusVolume === 'function') {
      handler.setBusVolume(this.volumeLevel(this.volume.sounds));
    }
  } // refreshVolume

  volumeLevel(volume) {
    var levels = [0, 0.005, 0.01, 0.02, 0.04, 0.07, 0.1, 0.14, 0.18, 0.23, 0.29];
    return levels[volume];
  } // volumeLevel

} // AudioManager

/** the block of the tape that carries the loading picture */
AudioManager.SCREEN_BLOCK = 4;
