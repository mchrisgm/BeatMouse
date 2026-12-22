// Gameplay tuning in one place. Change a number here and reload; nothing else needs editing.
// Distances are world units: a lane is 60 wide and a row 50 tall (1 metre = 100 units).
const CONFIG = {
  // Notes
  noteSize: 55,             // edge length of a note cube
  hitboxScale: 1.3,         // a note's hitbox is the cube grown by this much (1.2 = 20% bigger)
  bombHitboxScale: 1,       // the same for bombs (1 = exactly the bomb)
  cutAngleDegrees: 60,      // a cut counts within this many degrees either side of the arrow
  fullSwingSpeed: 8000,     // swing speed that earns the full 100 swing points

  // Timing: how long before and after its beat a note can be cut, in seconds
  hitEarlySeconds: 0.15,
  hitLateSeconds: 0.25,
  bluetoothSeconds: 0.2,    // the least sound delay Bluetooth mode assumes

  // Track
  beatZ: 600,               // where a note sits exactly on its beat (the glowing beat line)
  noteAhead: 3600,          // how far down the track notes appear
  unitsPerMetre: 100,       // turns a map's note speed (NJS, metres a second) into world units

  // Camera
  eyeHeight: 25,            // how far the player's eyes sit above the middle note row (a row is 50)
  // Distance behind the beat line = cameraNear + cameraStep * the Settings slider (0-100)
  cameraNear: 305,
  cameraStep: 3,
};

// The server reads this file too, to judge cuts with the real numbers.
if (typeof module != 'undefined') module.exports = { CONFIG };
