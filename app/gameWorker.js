// classic worker script (importScripts): no import, no export — R-001
// begin code

/**
 * The game worker: keeps the game and ticks. A classic script — the tools
 * load it the same way the browser does (tools/runworker.mjs).
 *
 * **The game is a free rewrite** (the operator, 2026-12-06):
 * landscapeRenderer.js draws, penetratorLogic.js keeps the state and the
 * rules, both built out of data/landscape.json, data/sprites.json and
 * data/panel.json and the ROM's font from the model. The screen goes out as
 * a ZX Spectrum video memory, 6912 bytes a pass — ★ the original's
 * collisions read the bitmap, so the game keeps one anyway.
 *
 * **M4: a whole game.** A tick is one whole pass of the original's main
 * loop (PenetratorLogic.pass) with the keys held at that moment: the ship
 * flies, shoots and bombs, whatever lies across it blows it up, the
 * rockets fly, the depot of stage 5 turns the ship round, the last ship
 * ends the game (`gameOver`).
 *
 * ★ **Between two ships the original leaves its main loop** and the game
 * stands for as long as its tune plays: `P L A Y E R  n` before every ship
 * of a game, the blinking and `BONUS POINTS` after the depot, the game
 * screen after a mission, `GAME  OVER` after the last ship; and half a
 * second after every start of a ship. The worker waits the same times
 * (`WAITS`, measured by tools/tracerules.py) and shows the screens of
 * PenetratorLogic.showInterlude. ? The fireworks after the depot (30.5 s
 * in the original) are left out.
 *
 * **M6: the sound.** ★ The original's sound is the beeper in loops inside
 * its main loop: four calls a pass (`$A499`) and a tune in every
 * interlude. The worker makes no pulses — a frame says **which sounds the
 * pass made** (`sounds`, PenetratorLogic.soundStep) or **which tune the
 * interlude starts** (`tune`), and where on the game's clock it is
 * (`clock`, in ms); the model turns that into the writes to the speaker
 * (beeperSound.js, checked write by write by tools/matchsound.mjs) and the
 * audio thread keeps their spacing, whatever the timers do.
 *
 * ★ The original's main loop runs with the interrupts off and waits for
 * nothing: a pass takes 46-99 ms by what there is to draw, 71.7 ms on
 * average (sources/docs/hw_notes.md). ? The remake ticks every `PASS_MS`,
 * by a recursive `setTimeout`, **one pass a call and nothing is caught
 * up** (R-046; the operator, 2026-12-06): a timer that comes late makes the
 * pass that much longer, it never makes two passes at once — a double step
 * of the landscape is what the eye sees, a pass 2 ms longer it does not.
 * The operator decides between that and a model of the pass's length
 * (ZADANI chap. 10). ★ The original's delay — `$0400` at the start, `$0100`
 * less after every mission, 26 T a count (`$8228`) — makes its pass 1.9 ms
 * shorter after each of the first four missions. ? The remake speeds up at
 * the same place and as many times, in steps of 2 ms (the operator,
 * 2026-12-06): 70, 68, 66, 64 and 62 ms from the fifth mission on
 * (`MISSION_MS`, `MISSION_STEPS`). The delay itself stays in the logic as
 * the original has it (after the fourth mission the danger grows faster).
 *
 * Chance is the game's own seeded generator (penetratorLogic.js);
 * `Math.random()` is not used. The tools hand over the numbers the
 * original drew (`initData.randomFeed`).
 *
 * The protocol is in WORKER-PROTOCOL.md.
 */

var query = (typeof self !== 'undefined' && self.location) ? self.location.search : '';
if (typeof importScripts === 'function') {
  importScripts('landscapeRenderer.js'+query, 'penetratorLogic.js'+query);
}

// the operator, 2026-12-06 (★ the average pass of the original's
// demonstration game is 251 007 T = 71.7 ms)
var PASS_MS = 70;
// ? a pass is this much shorter after a mission, this many times (the
// operator, 2026-12-06; ★ the original: 256 × 26 T = 1.9 ms, four times)
var MISSION_MS = 2;
var MISSION_STEPS = 4;
// 3500 T a millisecond
var CLOCK_KHZ = 3500;
// ★ How long the original stands between two ships, in T-states
// (tools/tracerules.py `times`; tools/runworker.mjs holds them against the
// records): the tune of `P L A Y E R  n` (`$A37D`), of `BONUS POINTS` and of
// the end of a mission (`$A382`) and of `GAME  OVER` (`$A378`); the delay
// after the start of a ship (`$88FC`) and before a turn (`$8A29`), both
// 65 536 counts of 26 T.
var WAITS = {
  player: 23271450,
  bonus: 40953879,
  mission: 40953879,
  over: 26079946,
  ship: 1703968,
  turn: 1703968
};
// ★ a frame of the original's television: 69 888 T
var FRAME_T = 69888;
// ★ which tune an interlude plays: `$A37D`, `$A382` (twice) and `$A378`
// (BeeperSound.TUNES; tools/runworker.mjs holds the two together)
var TUNES = {player: 'player', bonus: 'mission', mission: 'mission', over: 'over'};

function milliseconds(tStates) {
  return tStates/CLOCK_KHZ;
} // milliseconds

/** how long the game stands: nothing with `interludes` off */
function stand(tStates) {
  return state.interludes ? milliseconds(tStates) : 0;
} // stand

var state = null;
var timer = 0;
// when the last step was made (Date.now()), or false: what the next timer
// is late by goes to the game's clock
var lastTime = false;

function reset() {
  clearTimeout(timer);
  timer = 0;
  lastTime = false;
  state = {
    session: null,
    running: false, paused: false, headless: false,
    pass: 0,
    // the missions done: the pace of the game goes by them (passMs)
    missions: 0,
    // the game's clock in ms: where the step that is being made starts. It
    // goes by the lengths of the passes and of the waits, not by the
    // timers — the sound is placed by it
    clock: 0,
    // when the wait that is running ends (Date.now()), or false; and what
    // was left of it when the game was paused
    waitDue: false,
    waitLeft: 0,
    // the game (PenetratorLogic), or null
    logic: null,
    // what the last pass came to: 'pass', 'stage', 'depot', 'mission',
    // 'lost', 'over'; 'start' when a ship has started after an interlude
    outcome: 'pass',
    // what is on the screen: 'play', or the interlude — 'player', 'blink',
    // 'bonus', 'mission', 'over'
    phase: 'play',
    // the steps of an interlude still to come: `{run, wait}` — what to do
    // and how many ms to stand after it
    queue: [],
    // the border of an interlude — the colour of the blinking, black
    // under a tune —, or null: the stage's
    blinkBorder: null,
    // false: the interludes take no time (`?devInterlude=0`)
    interludes: true,
    // how many ms the game stands after its last step
    wait: 0,
    seed: 0,
    // true: the remake's controls — `right` only moves the ship and `fire`
    // shoots; false: the original's one key for both (the tools)
    separateFire: false,
    controls: {up: false, down: false, left: false, right: false, fire: false, bomb: false},
    // fire and the bomb count once when they go down: a press that also
    // came up before the pass read the keys is kept for that pass
    pressed: {fire: false, bomb: false}
  };
} // reset

/**
 * ★ The keys as `$8BB6` reads them: bit 7 the bomb (any key of the bottom
 * row), 6 right (`P`: thrust, or a shot when let go at once), 5 left (`O`,
 * `I`: the brake), 4 down (`A`), 3 up (`Q`). The game derives bits 2-0 of
 * `($B7A3)` from the passes before (PenetratorLogic.readKeys). With the
 * remake's controls (`separateFire`) `right` is thrust alone and bit 1 is
 * the fire key; without them `fire` does nothing.
 * @param {boolean} [pass] - For a pass: with the presses kept for it.
 * @returns {number} The five bits, and the fire key.
 */
function keyBits(pass) {
  var c = state.controls;
  var fire = c.fire || (pass && state.pressed.fire);
  var bomb = c.bomb || (pass && state.pressed.bomb);
  if (pass) {
    state.pressed.fire = false;
    state.pressed.bomb = false;
  }
  return (bomb ? 0x80 : 0) | (c.right ? 0x40 : 0) | (c.left ? 0x20 : 0)
         | (c.down ? 0x10 : 0) | (c.up ? 0x08 : 0)
         | (state.separateFire && fire ? 0x02 : 0);
} // keyBits

/** the score */
function score() {
  return state.logic.score;
} // score

/**
 * The length of a pass: `PASS_MS`, `MISSION_MS` less after each of the
 * first `MISSION_STEPS` missions.
 */
function passMs() {
  return PASS_MS-MISSION_MS*Math.min(state.missions, MISSION_STEPS);
} // passMs

/**
 * The frame the model draws.
 * @param {Object} [sound] - `{sounds}` of a pass or `{tune}` of an interlude.
 * @returns {Object} The 'frame' message.
 */
function frame(sound) {
  var logic = state.logic;
  return {
    id: 'frame',
    session: state.session,
    pass: state.pass,
    // where on the game's clock the step starts, in ms, and what sounds
    // from there: the calls of the game's sound in the pass (`$A499`, up to
    // four), or the tune of the interlude
    clock: state.clock,
    sounds: sound && sound.sounds ? sound.sounds : null,
    tune: sound && sound.tune && state.interludes ? sound.tune : null,
    // the ships; nought is the training
    lives: logic.lives,
    score: score(),
    stage: logic.stage,
    wayBack: logic.wayBack,
    // 0-100
    danger: logic.danger,
    outcome: state.outcome,
    phase: state.phase,
    controls: state.controls,
    keys: keyBits(),
    seed: state.seed,
    // ★ the border is the paper of the stage (`$8A7B`); the blinking
    // after the depot runs it through the eight colours
    border: state.blinkBorder === null ? logic.border : state.blinkBorder,
    screen: logic.screen.slice(),
    // for the smooth scroll of the display: the landscape's part of the
    // bitmap, which way the pass moved it (-1 left, 1 right, 0 not) and
    // how long a pass takes
    landscape: logic.landscape.slice(),
    moved: logic.moved,
    passMs: passMs()
  };
} // frame

function post(sound) {
  var message = frame(sound);
  postMessage(message, [message.screen.buffer, message.landscape.buffer]);
} // post

/**
 * ★ A ship starts (`$8886`): the game screen is drawn and — with
 * `initData.driveIn` — the landscape **slides in from the right** as the
 * original's does (`$9DE0`): 64 drawings, each half a cell further left,
 * and the last one. The logic draws them all at once and tells what each
 * took (PenetratorLogic's `firstCosts`, a model of the original's time);
 * here every drawing becomes a frame of `phase: 'driveIn'` that stands as
 * long as the original shows it — its delay, the erasing and the next
 * drawing. The frame of the start itself, with the ship, comes after them.
 * @param {function()} run - Starts the ship in the logic.
 * @param {number} tail - How many ms the game stands after the start.
 * @returns {number} How many ms it stands after the frame posted here.
 */
function begin(run, tail) {
  var logic = state.logic;
  var started = function() {
    state.phase = 'play';
    state.outcome = 'start';
    post();
  };
  if (!state.driveIn || !state.interludes) {
    run();
    started();
    return tail;
  }
  var shots = [];
  logic.driveIn = function() {
    shots.push(logic.screen.slice());
  };
  run();
  logic.driveIn = null;
  var costs = logic.firstCosts;
  var model = PenetratorLogic.FIRST_DRAW;
  // the last of the drawings is the start's own frame
  var count = shots.length-1;
  var show = function(index) {
    return function() {
      var message = frame();
      message.phase = 'driveIn';
      message.outcome = null;
      message.moved = 0;
      message.screen = shots[index];
      postMessage(message, [message.screen.buffer, message.landscape.buffer]);
    };
  };
  var stands = function(index) {
    return milliseconds((index === 0 ? model.lead : 0)+model.wait+costs[index]+model.turn+costs[index+1]);
  };
  var steps = [];
  for (var index = 1; index < count; index++) {
    steps.push({run: show(index), wait: stands(index)});
  }
  steps.push({run: started, wait: tail});
  state.queue = steps.concat(state.queue);
  show(0)();
  return stands(0);
} // begin

/**
 * One pass of the main loop.
 * @returns {number} How many ms the game stands after it (0: the next pass
 *          comes in its time).
 */
function pass() {
  state.pass++;
  var logic = state.logic;
  var length = passMs();
  if (!logic.wayBack && logic.position >= logic.endColumn && logic.explosion === 0) {
    // ? past the end of the landscape the original reads on through its
    // memory. The cave of stage 5 closes before that, so no ship gets here;
    // if one does, it is lost.
    logic.explosion = 0x1F;
  }
  state.phase = 'play';
  state.outcome = logic.pass(keyBits(true));
  post({sounds: logic.sounds});
  if (state.outcome === 'mission') {
    // the next round is faster
    state.missions++;
  }
  var wait = 0;
  if (logic.interlude !== null) {
    state.queue = interlude(logic.interlude);
  } else if (state.outcome === 'lost') {
    // ★ a ship of the training that starts anew waits like any other (`$88FC`)
    wait = stand(WAITS.ship);
  }
  state.clock += length+wait;
  return wait;
} // pass

/**
 * The steps of an interlude: what the worker shows, and for how long,
 * between the pass that left the main loop and the first pass of the next
 * ship.
 * @param {string} kind - PenetratorLogic's `interlude`.
 * @returns {Object[]} `{run, wait}`.
 */
function interlude(kind) {
  var logic = state.logic;
  // ★ the screen of the interlude, and its tune from that moment
  var show = function(phase) {
    return function() {
      state.phase = phase;
      // ★ the tune's writes to port `$FE` carry no bits of the border: it
      // is black while the tune plays (`$A3F3`, `$A402`)
      state.blinkBorder = 0;
      logic.showInterlude();
      post({tune: TUNES[phase]});
    };
  };
  var start = function(tail) {
    state.blinkBorder = null;
    return begin(function() { logic.resume(); }, tail);
  };
  var steps = [];
  if (kind === 'player') {
    steps.push({run: show('player'), wait: milliseconds(WAITS.player)});
    steps.push({run: start, wait: milliseconds(WAITS.ship)});
  } else if (kind === 'bonus') {
    // ★ `$A107`: the colours of the whole screen blink 400 times; a frame
    // of the television at a time
    var total = PenetratorLogic.BLINK.turns*PenetratorLogic.BLINK.turn;
    var blink = function(time) {
      return function() {
        state.phase = 'blink';
        state.blinkBorder = logic.blinkFrame(time);
        post();
      };
    };
    for (var time = 0; time < total; time += FRAME_T) {
      steps.push({run: blink(time), wait: milliseconds(FRAME_T)});
    }
    // ? the fireworks (`$A550`) are left out
    steps.push({run: show('bonus'), wait: milliseconds(WAITS.bonus)});
    steps.push({run: start, wait: milliseconds(WAITS.turn+WAITS.ship)});
  } else if (kind === 'mission') {
    // ★ the game screen stands while the tune plays
    steps.push({run: function() {
      state.phase = 'mission';
      state.blinkBorder = 0;
      logic.moved = 0;
      post({tune: TUNES.mission});
    }, wait: milliseconds(WAITS.mission)});
    steps.push({run: start, wait: milliseconds(WAITS.turn+WAITS.ship)});
  } else if (kind === 'over') {
    steps.push({run: show('over'), wait: milliseconds(WAITS.over)});
    steps.push({run: function() {
      // ★ the last ship is gone. ? The original's table of the five best is
      // the remake's hall of fame.
      state.running = false;
      clearTimeout(timer);
      postMessage({id: 'gameOver', session: state.session, score: score(), lives: 0});
    }, wait: 0});
  }
  return steps;
} // interlude

/**
 * The next thing the game does: the next step of an interlude, or a pass.
 * @returns {number} How many ms the game stands after it.
 */
function step() {
  var wait;
  if (state.queue.length === 0) {
    wait = pass();
  } else {
    var next = state.queue.shift();
    // a step may say itself how long it stands (the drive-in of a start)
    var own = next.run(next.wait);
    wait = state.interludes ? (typeof own === 'number' ? own : next.wait) : 0;
    state.clock += wait;
  }
  state.wait = wait;
  return wait;
} // step

/**
 * A tick of the `headless` mode: one step, and the steps that take no time
 * and show nothing with it (the end of the game after `GAME  OVER`).
 */
function tick() {
  step();
  while (state.running && state.queue.length !== 0 && state.queue[0].wait === 0) {
    step();
  }
} // tick

function schedule(wait) {
  if (!state.running || state.paused || state.headless) {
    return;
  }
  if (wait > 0 || state.queue.length !== 0) {
    // the game stands: the next step when the wait is over
    state.waitDue = Date.now()+Math.max(0, wait);
    timer = setTimeout(function() {
      // the game's clock follows the real one over a wait: what the timer
      // was late by is added, so that the sound placed by the clock does
      // not fall behind a little with every interlude
      var now = Date.now();
      state.clock += Math.max(0, now-state.waitDue);
      state.waitDue = false;
      // the passes go on from here: the next one a pass's length from now
      lastTime = now;
      schedule(state.running ? step() : 0);
    }, Math.max(0, wait));
    return;
  }
  // one pass a call, nothing is caught up: a late timer makes the pass
  // longer and the game's clock goes on by as much, so that the sound laid
  // by the clock keeps up with the real time
  var length = passMs();
  timer = setTimeout(function() {
    var now = Date.now();
    if (lastTime !== false) {
      state.clock += Math.max(0, now-lastTime-length);
    }
    lastTime = now;
    schedule(state.running ? pass() : 0);
  }, length);
} // schedule

/**
 * A new game out of the data.
 * @param {Object} initData - `init.initData` (WORKER-PROTOCOL.md).
 */
function newGame(initData) {
  var data = initData.data;
  var font = initData.rom[0].bytes;
  if (typeof font === 'string') {
    font = Uint8Array.from(atob(font), function(c) { return c.charCodeAt(0); });
  }
  // the seed spread over the 32 bits of the generator's state
  state.seed = (initData.seed || 0) & 0xFF;
  state.logic = new PenetratorLogic(data, font, {
    lives: initData.lives,
    delay: initData.delay === undefined ? undefined : initData.delay & 0xFFFF,
    seed: Math.imul(state.seed+1, 0x9E3779B1) >>> 0,
    immortal: !!initData.immortal,
    separateFire: !!initData.separateFire
  });
  state.separateFire = !!initData.separateFire;
  state.interludes = initData.interludes !== false;
  // the landscape slides in at a ship's start as the original's does
  state.driveIn = !!initData.driveIn;
  if (initData.randomFeed) {
    state.logic.randomFeed = initData.randomFeed.slice();
  }
  var stage = initData.stage || 1;
  if (initData.training || stage > 1) {
    // ★ the training starts its ship at once (`$8134`)
    state.wait = begin(function() { state.logic.training(stage); }, stand(WAITS.ship));
    state.clock += state.wait;
    return state.wait;
  }
  // ★ a game starts with `P L A Y E R  1` (`$8844`)
  state.logic.newGame();
  state.queue = interlude('player');
  return step();
} // newGame

onmessage = function(event) {
  var message = event.data;
  switch (message.id) {

    case 'init':
      reset();
      var initData = message.initData || {};
      state.session = message.session === undefined ? null : message.session;
      state.headless = !!initData.headless;
      var wait;
      try {
        wait = newGame(initData);
      } catch (error) {
        postMessage({id: 'error', session: state.session, message: 'gameWorker: '+error.message});
        return;
      }
      state.running = true;
      schedule(wait);
      break;

    case 'controls':
      Object.keys(state.controls).forEach(function(key) {
        if (key in message) {
          if (key in state.pressed && message[key] && !state.controls[key]) {
            state.pressed[key] = true;
          }
          state.controls[key] = !!message[key];
        }
      });
      break;

    case 'pause':
      if (!state.paused) {
        state.paused = true;
        clearTimeout(timer);
        lastTime = false;
        // what is left of a wait is waited after `continue` (the tune of
        // the interlude stands with the audio bus and goes on with it)
        state.waitLeft = state.waitDue === false ? 0 : Math.max(0, state.waitDue-Date.now());
        state.waitDue = false;
      }
      break;

    case 'continue':
      if (state.paused) {
        state.paused = false;
        lastTime = false;
        var left = state.waitLeft;
        state.waitLeft = 0;
        schedule(left);
      }
      break;

    case 'tick':
      if (state.headless && state.running) {
        tick();
      }
      break;

    case 'reset':
      reset();
      break;

  } // switch
}; // onmessage

reset();
