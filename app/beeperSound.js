// begin code

/**
 * The sound of Penetrator: **what the original writes to port `$FE` and
 * when**, in T states of its Z80.
 *
 * ★ The whole of the original's sound is the beeper in loops it times
 * itself (sources/docs/disasm_notes.md §6):
 *
 * - **the game's sound** `$A499`, called four times a pass of the main
 *   loop — one sound at a time, by what the game's state asks for: a bomb
 *   falling (a tone whose half-wave grows as the bomb falls), a blast, a
 *   shot (a tone rising as the shot's counter falls), a rocket going up, the
 *   ship blowing up (noise out of 56 bytes of the ROM a call), and
 *   otherwise two pulses of the engine's hum. The game's state says which
 *   (PenetratorLogic.soundStep), {@link BeeperSound#call} makes the writes.
 * - **the tunes** of the player at `$A385` — `P L A Y E R  n`, `GAME  OVER`
 *   and the end of a mission (and `BONUS POINTS`): four bytes a note (the
 *   width of the pulse, the gap, a shift of the two and how many times) and
 *   five pulses a turn; the shift slides the duty cycle while the period
 *   stays. {@link BeeperSound#tune}.
 *
 * It is a free rewrite of those routines with the T states of their
 * instructions counted, not the original's code: tools/matchsound.mjs
 * holds every write — its time and its byte — and the length of every
 * call against the original's (tools/tracesound.py).
 *
 * ★ **The original's sound holds its main loop** (a call of `$A499` takes
 * 1-27 ms and the pass is that much longer; a tune stops the game
 * altogether). The remake's pass has a steady length, so the four calls of
 * a pass are **laid over it** ({@link BeeperSound.layout}) at the places
 * they have in an average pass of the original, one after another when
 * they would overlap (ZADANI chap. 10).
 *
 * The time of a write is the T state its `OUT ($FE),A` starts at. Free of
 * the DOM (R-001): the tools run this very file.
 */

/** T states of `DJNZ` with B = n; 0 is 256, as on the Z80 */
function djnz(n) {
  return ((n || 256)-1)*13+8;
} // djnz

/** the writes of one routine: `[t, value, t, value, …]` and the clock */
class Run {

  constructor() {
    this.t = 0;
    this.writes = [];
  } // constructor

  /** `OUT ($FE),A` */
  out(value) {
    this.writes.push(this.t, value);
    this.t += 11;
  } // out

} // Run

export class BeeperSound {

  /** 3.5 MHz, the clock of the 48K's Z80 */
  static get CLOCK() { return 3500000; }

  /** the speaker and the MIC output together, as the original writes them */
  static get ON() { return 0x18; }

  /**
   * ★ Where in a pass the original's four calls of `$A499` start, as parts
   * of the pass's length: the means over the passes of the records in
   * which the game's sound is the engine alone (4 053 of them;
   * tools/matchsound.mjs prints the means and holds these against them).
   * The first three come close together — before the row of the danger,
   * after the ship's first half-step and after the keys — and the fourth
   * after the landscape has moved.
   */
  static get SLOTS() { return [0.0004, 0.0944, 0.1813, 0.6924]; }

  /** which tune an interlude of the game plays (PenetratorLogic.interlude) */
  static get TUNES() { return {player: 'player', bonus: 'mission', mission: 'mission', over: 'over'}; }

  /**
   * @param {Object} data - The parsed data/sound.json (tools/dumpsound.py).
   */
  constructor(data) {
    this.data = data;
    this.tunes = data.tunes;
    this.pairs = data.noise.pairs;
    // the tunes on their addresses, and the part of the ROM the noise reads
    this.memory = BeeperSound.segments(data.segments);
    this.rom = BeeperSound.segments(data.rom.segments);
  } // constructor

  /**
   * Segments of memory out of a data file.
   * @param {Object[]} segments - `{address, bytes}` in base64.
   * @returns {Object[]} `{address, bytes}` as Uint8Array.
   */
  static segments(segments) {
    return segments.map((segment) => {
      var binary = atob(segment.bytes);
      var bytes = new Uint8Array(binary.length);
      for (var i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      return {address: segment.address, bytes: bytes};
    });
  } // segments

  /** a byte of what the data carry; nought elsewhere */
  static peek(segments, address) {
    for (var i = 0; i < segments.length; i++) {
      var at = address-segments[i].address;
      if (at >= 0 && at < segments[i].bytes.length) {
        return segments[i].bytes[at];
      }
    }
    return 0;
  } // peek

  /**
   * ★ `$A499`: one call of the game's sound.
   * @param {Object} sound - What PenetratorLogic.soundStep noted: `kind`
   *        ('bomb', 'blast', 'shot', 'launch', 'noise', 'engine'), `border`
   *        (`($B7A6)`, the bits of the border that go out with the
   *        speaker's), and what the kind needs as it stood **before** the
   *        call — `first` and `second` (the bombs' bytes), `fired`,
   *        `pointer` (of the noise).
   * @returns {Object} `{writes: [t, value, …], length}` in T states from
   *          the call's first instruction to its return.
   */
  call(sound) {
    var run = new Run();
    var border = sound.border & 0xFF;
    // $A499 LD A,($B7CA) / AND A / JR NZ,$A44C
    run.t += 13+4;
    if (sound.kind === 'bomb' && sound.first !== 0) {
      run.t += 12;
      return this.bombs(run, border, sound);
    }
    // $A49F LD A,($B7D1) / AND A / JR NZ,$A44C
    run.t += 7+13+4;
    if (sound.kind === 'bomb') {
      run.t += 12;
      return this.bombs(run, border, sound);
    }
    // $A4A5 LD A,($B979) / AND A / JP NZ,$A4FC
    run.t += 7+13+4+10;
    if (sound.kind === 'blast') {
      // $A4FC DEC A / LD ($B979),A / LD A,$FF / LD ($A448),A / LD C,$01 / JP $A4E1
      run.t += 4+13+7+13+7+10;
      return this.tone(run, border, 0xFF, 1);
    }
    // $A4AC LD A,($B977) / AND A / JR NZ,$A490
    run.t += 13+4;
    if (sound.kind === 'shot') {
      // $A490 SUB $10 / LD ($B977),A / ADD A,$10 / JR $A46B
      run.t += 12+7+13+7+12;
      return this.stepped(run, border, sound.fired & 0xFF);
    }
    // $A4B2 LD A,($B978) / AND A / JR NZ,$A4EF
    run.t += 7+13+4;
    if (sound.kind === 'launch') {
      // $A4EF DEC A / LD ($B978),A / LD A,$60 / LD ($A448),A / LD C,$04 / JR $A4E1
      run.t += 12+4+13+7+13+7+12;
      return this.tone(run, border, 0x60, 4);
    }
    // $A4B8 LD A,($B7A5) / AND A / JP NZ,$A41F
    run.t += 7+13+4+10;
    if (sound.kind === 'noise') {
      return this.noise(run, border, sound.pointer);
    }
    // ★ the engine: $A4BF LD A,$C0 / LD ($A448),A / LD C,$02
    run.t += 7+13+7;
    for (var c = 2; c > 0; c--) {
      run.t += 13+7;                        // $A4C6 LD A,($B7A6) / OR $18
      run.out(border | BeeperSound.ON);     // $A4CB
      run.t += 7+djnz(0x30)+13;             // LD B,$30 / DJNZ / LD A,($B7A6)
      run.out(border);                      // $A4D4
      run.t += 7+djnz(0x90);                // LD B,$90 / DJNZ
      run.t += 17;                          // $A4DA CALL $A440
      this.half(run, border, 0, 0xC0);
      run.t += 4+(c > 1 ? 12 : 7);          // DEC C / JR NZ,$A4C6
    }
    run.t += 10;                            // $A4E0 RET
    return {writes: run.writes, length: run.t};
  } // call

  /**
   * ★ `$A440`: a write and a wait — LD B,A / LD A,($B7A6) / OR B / OUT /
   * LD B,n / DJNZ / RET. The count `n` is the operand at `$A448`, which the
   * callers write themselves.
   */
  half(run, border, level, count) {
    run.t += 4+13+4;
    run.out(border | level);
    run.t += 7+djnz(count)+10;
  } // half

  /** ★ `$A4E1`: `turns` square waves of the half-wave `count` */
  tone(run, border, count, turns) {
    for (var c = turns; c > 0; c--) {
      run.t += 7+17;                        // $A4E1 LD A,$18 / CALL $A440
      this.half(run, border, BeeperSound.ON, count);
      run.t += 7+17;                        // LD A,$00 / CALL $A440
      this.half(run, border, 0, count);
      run.t += 4+(c > 1 ? 12 : 7);          // DEC C / JR NZ,$A4E1
    }
    run.t += 10;                            // $A4EE RET
    return {writes: run.writes, length: run.t};
  } // tone

  /**
   * ★ `$A46B`: a tone whose half-wave is `count` and whose number of waves
   * falls as the half-wave grows — 20 under 9, then 10, 8, 4, 2 and 1 from
   * `$81` on — so the sound of a call takes about as long whatever its
   * pitch.
   */
  stepped(run, border, count) {
    // LD ($A448),A / LD C,$14 / CP $09 / JR C,$A48E …
    var steps = [[0x09, 0x14], [0x11, 0x0A], [0x21, 0x08], [0x41, 0x04], [0x81, 0x02]];
    var turns = 1;
    run.t += 13;
    for (var i = 0; i < steps.length; i++) {
      run.t += 7+7;                         // LD C,n / CP limit
      if (count < steps[i][0]) {
        turns = steps[i][1];
        run.t += 12;                        // JR C,$A48E
        break;
      }
      run.t += 7;
    }
    if (i === steps.length) {
      run.t += 7;                           // $A48C LD C,$01
    }
    run.t += 12;                            // $A48E JR $A4E1
    return this.tone(run, border, count, turns);
  } // stepped

  /**
   * ★ `$A44C`: the bombs. Each bomb's byte goes ten down (`$F0` when the
   * bomb is dropped), the greater of the two is the sound, and the
   * half-wave is `$F0` less it: the whistle falls as the bomb does.
   */
  bombs(run, border, sound) {
    var first = sound.first & 0xFF, second = sound.second & 0xFF;
    // $A44C LD A,($B7CA) / AND A / JR Z,$A457 / SUB $0A / LD ($B7CA),A
    run.t += 13+4;
    if (first !== 0) {
      first = (first-10) & 0xFF;
      run.t += 7+7+13;
    } else {
      run.t += 12;
    }
    // $A457 LD C,A / LD A,($B7D1) / AND A / JR Z,$A463 / SUB $0A / LD ($B7D1),A
    run.t += 4+13+4;
    if (second !== 0) {
      second = (second-10) & 0xFF;
      run.t += 7+7+13;
    } else {
      run.t += 12;
    }
    // $A463 CP C / JR NC,$A467 / LD A,C / SUB $F0 / NEG
    run.t += 4;
    var greater = second;
    if (second >= first) {
      run.t += 12;
    } else {
      greater = first;
      run.t += 7+4;
    }
    run.t += 7+8;
    return this.stepped(run, border, (0xF0-greater) & 0xFF);
  } // bombs

  /**
   * ★ `$A41F`: the noise of the ship blowing up — 28 pairs of bytes read
   * on from the pointer: bit 3 of the first is the speaker, the second is
   * how long it stays (`DJNZ`, 0 is 256). ★ The original reads its **ROM**
   * (the pointer starts at `$0400` with every ship); the data carry that
   * part of it.
   */
  noise(run, border, pointer) {
    run.t += 16+7;                          // $A41F LD HL,($B97A) / LD C,$1C
    for (var c = this.pairs; c > 0; c--) {
      pointer = (pointer+1) & 0xFFFF;
      var level = BeeperSound.peek(this.rom, pointer) & 0x08;
      // INC HL / LD A,(HL) / AND $08 / CP $08 / JR NZ,$A42E / LD A,$18
      run.t += 6+7+7+7+(level ? 7+7 : 12);
      run.t += 4+13+4;                      // $A42E LD B,A / LD A,($B7A6) / OR B
      run.out(border | (level ? BeeperSound.ON : 0));
      pointer = (pointer+1) & 0xFFFF;
      // INC HL / LD B,(HL) / DJNZ / DEC C / JR NZ,$A424
      run.t += 6+7+djnz(BeeperSound.peek(this.rom, pointer))+4+(c > 1 ? 12 : 7);
    }
    run.t += 16+10;                         // $A43C LD ($B97A),HL / RET
    return {writes: run.writes, length: run.t};
  } // noise

  /**
   * ★ `$A3E7`: one pulse of a tune — the speaker on for `d` turns of a
   * wait (off as well with bit 7 of `d`: a rest), then off for `e` turns.
   * A turn is DEC / CALL `$A40C` (121 T of padding) / JR NZ; a count of 0
   * is 256.
   */
  pulse(run, d, e) {
    var turn = 4+17+121;
    run.t += 8+10+7+10;                     // BIT 7,D / JP Z / LD A,n / JP NZ
    run.out((d & 0x80) ? 0 : BeeperSound.ON);
    run.t += 11+4+7+4;                      // PUSH DE / LD A,D / AND $7F / LD D,A
    var on = (d & 0x7F) || 256;
    run.t += on*(turn+12)-5;
    run.t += 7;                             // LD A,$00
    run.out(0);
    var off = e || 256;
    run.t += off*(turn+12)-5;
    run.t += 10+10;                         // POP DE / RET
  } // pulse

  /**
   * ★ `$A385`: a tune. A note is four bytes — `d` (the pulse; nought ends
   * the tune), `e` (the gap), `c` (the shift) and `b` (how many turns; 0 is
   * 256). A turn plays five pulses and then moves `c` from the gap to the
   * pulse; when that carries (or, with a negative shift, does not), the
   * note starts over from its own `d` and `e`.
   * @param {string} name - 'player', 'over' or 'mission'.
   * @param {number} [notes] - Only that many notes from the start (the
   *        sample of the SOUNDS dialog).
   * @returns {Object} `{writes: [t, value, …], length}` in T states from
   *          the entry (`$A37D`, `$A378`, `$A382`) to the return.
   */
  tune(name, notes) {
    var run = new Run();
    var tune = this.tunes[name];
    var address = tune.address;
    // LD HL,nn — and a JR $A385 from the first two entries
    run.t += 10+(tune.entry === 0xA382 ? 0 : 12);
    for (var note = 0; ; note++) {
      var d = BeeperSound.peek(this.memory, address);
      run.t += 7+4+4+10;                    // $A385 LD D,(HL) / XOR A / CP D / JP Z,$A3E6
      if (d === 0 || (notes !== undefined && note >= notes)) {
        run.t += 10;                        // $A3E6 RET
        break;
      }
      var e = BeeperSound.peek(this.memory, address+1);
      var c = BeeperSound.peek(this.memory, address+2);
      var turns = BeeperSound.peek(this.memory, address+3) || 256;
      address += 4;
      // INC HL / LD E,(HL) / INC HL / LD C,(HL) / INC HL / LD B,(HL) / INC HL / PUSH DE / JP $A3A1
      run.t += 6+7+6+7+6+7+6+11+10;
      var d0 = d, e0 = e;
      for (var turn = 0; turn < turns; turn++) {
        if (turn > 0) {
          // $A396 PUSH BC / LD B,$05 / DJNZ / JP $A39E / NOP / NOP / POP BC
          run.t += 11+7+djnz(5)+10+4+4+10;
        }
        run.t += 17;                        // $A3A1 CALL $A3E7
        this.pulse(run, d, e);
        run.t += 11+7+4+4+4;                // PUSH BC / LD B,$04 / NOP / NOP / NOP
        for (var k = 0; k < 4; k++) {
          // $A3AA CALL $A3D9: PUSH BC / LD B,(IY+0) / LD B,$0C / DJNZ / POP BC / CALL $A3E7
          run.t += 17+11+19+7+djnz(12)+10+17;
          this.pulse(run, d, e);
          run.t += 10+7+(k < 3 ? 13 : 8);   // RET / LD A,$00 / DJNZ $A3AA
        }
        // POP BC / LD A,C / ADD A,D / LD D,A / PUSH AF / BIT 7,C / JP Z / POP AF / JP cc
        run.t += 10+4+4+4+11+8+10+10+10;
        var sum = c+d;
        var carry = sum > 0xFF;
        d = sum & 0xFF;
        if ((c & 0x80) ? !carry : carry) {
          // $A3D4 POP DE / PUSH DE / JP $A3CE
          d = d0;
          e = e0;
          run.t += 10+11+10;
        } else {
          // JP $A3C9: LD A,E / SUB C / LD E,A / LD A,R
          e = (e-c) & 0xFF;
          run.t += 10+4+4+4+9;
        }
        run.t += (turn < turns-1) ? 13 : 8; // $A3CE DJNZ $A396
      }
      run.t += 10+10;                       // $A3D0 POP DE / JP $A385
    }
    return {writes: run.writes, length: run.t};
  } // tune

  /**
   * ★ The calls of one pass laid over the remake's pass: call `i` starts
   * at `SLOTS[i]` of the pass, or when the call before it has ended if
   * that is later (the noise of the ship's blast takes up to 27 ms a
   * call, more than the slot). What does not fit runs over into the next
   * pass, which is laid after it the same way.
   * @param {Object[]} runs - `{writes, length}` of the pass's calls, in order.
   * @param {number} passT - The pass's length in T states.
   * @param {number} busy - T states from the pass's start until which the
   *        sound of the passes before runs (0 or less: none).
   * @returns {Object} `{writes: [[t, value], …], busy}` — the writes in T
   *          states from the pass's start, and where the last call ends.
   */
  static layout(runs, passT, busy) {
    var slots = BeeperSound.SLOTS;
    var writes = [];
    runs.forEach((run, index) => {
      var start = Math.max(Math.round(slots[Math.min(index, slots.length-1)]*passT), busy);
      for (var i = 0; i < run.writes.length; i += 2) {
        writes.push([start+run.writes[i], run.writes[i+1]]);
      }
      busy = start+run.length;
    });
    return {writes: writes, busy: busy};
  } // layout

  /**
   * The writes of a routine as svision's pulse handlers play them:
   * `{fragments, pulses, volume}` — the lengths between the changes of the
   * speaker in samples, converted cumulatively so that the rounding does
   * not drift. The handlers start with the speaker on, so the sound starts
   * at the first write that turns it on.
   * @param {Object} run - `{writes, length}`.
   * @param {number} sampleRate - The audio context's rate.
   * @param {number} volume - 0 to 1.
   * @returns {Object|boolean} The pulse data, or false with nothing to play.
   */
  static audioData(run, sampleRate, volume) {
    var edges = [];
    var level = 0;
    for (var i = 0; i < run.writes.length; i += 2) {
      var next = run.writes[i+1] & 0x10;
      if (next !== level) {
        if (edges.length === 0 && next === 0) {
          continue;
        }
        edges.push(run.writes[i]);
        level = next;
      }
    }
    if (edges.length < 2) {
      return false;
    }
    if (level !== 0) {
      edges.push(run.length);
    }
    var fragments = [], index = new Map(), pulses = [];
    var written = 0;
    for (var edge = 1; edge < edges.length; edge++) {
      var target = Math.round((edges[edge]-edges[0])*sampleRate/BeeperSound.CLOCK);
      var samples = Math.max(1, target-written);
      written += samples;
      if (!index.has(samples)) {
        index.set(samples, fragments.length);
        fragments.push(samples);
      }
      pulses.push(index.get(samples));
    }
    return {fragments: fragments, pulses: pulses, volume: volume};
  } // audioData

} // BeeperSound

export default BeeperSound;
