// Gameplay tuning in one place. Change a number here and reload; nothing else needs editing.
// Distances are world units: a lane is 60 wide and a row 50 tall (1 metre = 100 units).
const CONFIG = {
  // Notes
  noteSize: 55,             // edge length of a note cube
  hitboxScale: 1.3,         // a note's hitbox is the cube grown by this much (1.2 = 20% bigger)
  bombHitboxScale: 1,       // the same for bombs (1 = exactly the bomb)
  cutAngleDegrees: 60,      // a cut counts within this many degrees either side of the arrow

  // Points for a cut, 115 at most. Swings are measured along the cut, in cube sizes from the note's middle.
  preSwingPoints: 70,       // for the swing before the note
  preSwingLength: 2,        // how far out it has to start for all of them (Beat Saber: a 100 degree swing)
  preSwingSeconds: 0.4,     // only movement this recent counts
  followPoints: 30,         // for the swing after the note
  followLength: 1.2,        // how far it has to carry on for all of them (Beat Saber: 60 degrees)
  followSeconds: 0.3,       // how long it has to get there
  edgeMargin: 0.35,         // near a screen edge a swing only has to reach this close to it, in cube sizes
  centerPoints: 15,         // for cutting through the middle
  linkPoints: 20,           // the flat score of a chain link

  // Timing: how long before and after its beat a note can be cut, in seconds
  hitEarlySeconds: 0.15,
  hitLateSeconds: 0.25,
  bluetoothSeconds: -0.2,   // what Bluetooth mode adds to the sound delay; below 0 the notes come earlier

  // Track
  beatZ: 600,               // where a note sits exactly on its beat (the glowing beat line)
  noteAhead: 3600,          // how far down the track notes appear
  unitsPerMetre: 100,       // turns a map's note speed (NJS, metres a second) into world units

  // Walls: one over the middle lanes ends 55 from the middle
  sideStep: 90,             // how far the joystick and the keys move the player to each side (90 = the outer lane)
  wallMargin: 15,           // how far past a wall's side the player can be before it counts

  // Energy (0 to 100): the song is failed when it runs out
  energyStart: 50,
  energyPerCut: 3,          // gained by a cut that scores
  energyPerMiss: 6,         // lost by a missed note, a bomb or a wall

  // Gameplay modifiers (Settings > Gameplay)
  scoreMultipliers: {       // what each one multiplies the score by; active ones multiply together
    dots: 0.7, slow: 0.7, bigHitbox: 0.8, noBombs: 0.9, noWalls: 0.95,
    vanish: 1.1, ghost: 1.15, fast: 1.15, strict: 1.15, late: 1.1, oneLife: 1.1, mirror: 1, noFail: 0.7,
    smallNotes: 1.1, faster: 1.3,
  },
  slowSpeed: 0.85,          // song speed for Slower song
  fastSpeed: 1.2,           // song speed for Faster song
  fasterSpeed: 1.5,         // song speed for Much faster song
  smallNoteSize: 40,        // noteSize for Small notes (bombs keep theirs)
  bigHitboxScale: 1.6,      // hitboxScale for Bigger hitboxes
  strictHitboxScale: 1.05,  // hitboxScale and cutAngleDegrees for Strict cuts
  strictCutAngleDegrees: 40,
  lateNoteAhead: 1500,      // noteAhead for Late notes
  arrowFadeStart: 1800,     // Disappearing arrows and Ghost notes: arrows start fading this far from the beat line
  arrowFadeEnd: 900,        // and are gone here

  // Camera
  eyeHeight: 25,            // how far the player's eyes sit above the middle note row (a row is 50)
  // Distance behind the beat line = cameraNear + cameraStep * the Settings slider (0-100)
  cameraNear: 305,
  cameraStep: 3,
  joystickSpeed: 360,         // how fast the held joystick and the keys move the player, in units a second (see sideStep)
  joystickReturnSeconds: 0.4, // how long the player takes to ease back after letting go of the joystick or a key, and to tilt with W/S
};

// The server reads this file too, to judge cuts with the real numbers.
if (typeof module != 'undefined') module.exports = { CONFIG };
