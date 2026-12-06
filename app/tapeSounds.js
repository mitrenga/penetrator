const { ZXMachineSounds } = await import('./svision/js/platform/canvas2D/zx/zxMachineSounds.js?ver='+window.srcVersion);
// begin code

/**
 * The tape as it sounds: the blocks of data/tape.json (tools/mktape.py) as
 * svision pulse data, all in the ROM's timing (pilot 2168 T, sync 667 /
 * 735 T, bits 855 / 1710 T).
 *
 * - {@link TapeSounds.block}: a block **with its bytes** — the three headers
 *   (data/tape.json) and the picture's block `s` (data/loading.json). The
 *   sound says when its pilot is over (`tapePilotEnd`), sends `tapeByte`
 *   after every byte of the block's **content** (`at` counted from the first
 *   byte after the flag — for the picture that is its offset from `$4000`)
 *   and `tapeBlockEnd` when it is over.
 * - {@link TapeSounds.pilot} and {@link TapeSounds.noise}: the pilot tone and
 *   data of no content for the two blocks the remake does not carry — the
 *   BASIC and the program `p`. Not a byte of the program is in the
 *   repository.
 *
 * Free of the audio manager so that tools/matchtape.mjs can check the pulses
 * against the tape under Node (R-001).
 */
export class TapeSounds {

  /**
   * @param {number} sampleRate
   * @param {number} level - Bus volume.
   * @param {Object} block - The block of data/tape.json.
   * @param {Uint8Array|string} bytes - Its bytes as they go on the tape
   *        (flag and checksum included), or a hexadecimal string.
   * @returns {Object} svision pulse data.
   */
  static block(sampleRate, level, block, bytes) {
    var length = typeof bytes === 'string' ? bytes.length/2 : bytes.length;
    return ZXMachineSounds.tapeBlock(sampleRate, level, block, bytes,
      {pilotEndEvent: 'tapePilotEnd', byteEvent: 'tapeByte', endEvent: 'tapeBlockEnd',
       firstEventByte: 1, lastEventByte: length-2, eventData: {block: block.block}});
  } // block

  /**
   * The pilot tone of a block on its own, to be repeated.
   * @returns {Object} svision pulse data.
   */
  static pilot(sampleRate, level, block) {
    return {fragments: [ZXMachineSounds.pulse(sampleRate, block.pilot)], pulses: [0], volume: level};
  } // pilot

  /**
   * Data of no content in a block's timing: the two sync pulses and endless
   * random bits, until the caller stops them.
   * @returns {Object} svision pulse data.
   */
  static noise(sampleRate, level, block) {
    var fragments = [block.sync[0], block.sync[1], block.zero, block.one].map(
      (tStates) => ZXMachineSounds.pulse(sampleRate, tStates));
    return {fragments: fragments, pulses: [0, 1], volume: level,
            infinityRndPulses: {fragments: [2, 3], quantity: 2}};
  } // noise

  /**
   * How long pulse data play, in ms, **as they sound**: the pulse lengths
   * rounded to whole samples play longer than the tape's own time.
   * @param {Object} audioData - svision pulse data.
   * @param {number} sampleRate
   * @returns {number} Milliseconds.
   */
  static duration(audioData, sampleRate) {
    var samples = 0;
    for (var i = 0; i < audioData.pulses.length; i++) {
      samples += audioData.fragments[audioData.pulses[i]];
    }
    return Math.round(samples*1000/sampleRate);
  } // duration

  /**
   * Bytes out of base64.
   * @param {string} text
   * @returns {Uint8Array}
   */
  static base64(text) {
    var binary = atob(text);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } // base64

} // TapeSounds
