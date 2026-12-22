// Camera speed in units a second (tilt in radians), so letting go carries on from the current motion.
const moveSpeed = { x: 0, y: 0, tilt: 0 };

// One frame of easing an offset back to 0 (a critically damped spring): starts gently, slows into place, same at any fps.
function easeHome(offset, speed, dt) {
  const rate = 4.75 / CONFIG.joystickReturnSeconds; // 95% of the way back after that long
  // Only speed toward the middle counts, and never enough to swing past it.
  const v = -Math.sign(offset) * Math.max(0, Math.min(rate * Math.abs(offset), -Math.sign(offset) * speed));
  const pull = v + rate * offset, fade = Math.exp(-rate * dt);
  return [(offset + pull * dt) * fade, (v - rate * pull * dt) * fade]; // new offset and speed
}

// Moves value toward target for one frame, at rate per second, so it is the same at any fps.
const stepToward = (value, target, rate, dt) => value + Math.max(-rate * dt, Math.min(rate * dt, target - value));

// Moves the camera toward x and y, offsets from the middle. null means nothing is held: ease back to the middle.
function movePlayer(targetX, targetY, dt) {
  const move = (axis, from, target) => {
    if (target == null) {
      [from, moveSpeed[axis]] = easeHome(from, moveSpeed[axis], dt);
      return from;
    }
    const to = stepToward(from, target, CONFIG.joystickSpeed * options.move_Speed.value / 100, dt);
    moveSpeed[axis] = (to - from) / dt;
    return to;
  };
  const x = move('x', cam.eyeX, targetX), y = move('y', cam.eyeY + CONFIG.eyeHeight, targetY);
  cam.setPosition(x, y - CONFIG.eyeHeight, cam.eyeZ);
}

// Left/right like A/D, down crouches like Shift, up rises.
function joystick_movement(dt) {
  if (canvasState == GAME && joystick.held) movePlayer(joystick.x * CONFIG.sideStep, joystick.y * (joystick.y > 0 ? 50 : 25), dt);
  else movePlayer(null, null, dt);
}

// The keys in Settings > Controls: step aside, or half as far, crouch, and look up and down.
function keyboard_movement(dt) {
  const held = (action) => !isTyping() && keycodeIsDown(options.keys[action]);
  const side = canvasState != GAME ? null : held('left') ? -CONFIG.sideStep : held('right') ? CONFIG.sideStep : held('halfRight') ? CONFIG.sideStep / 2 : held('halfLeft') ? -CONFIG.sideStep / 2 : null;
  movePlayer(side, held('duck') ? 50 : null, dt);

  // The view eases to its new angle the way the player eases back.
  const target = held('lookUp') ? -0.4 : held('lookDown') ? 0.4 : 0;
  const [offset, speed] = easeHome(tiltRotation - target, moveSpeed.tilt, dt);
  moveSpeed.tilt = speed;
  cam.tilt(target + offset - tiltRotation);
  tiltRotation = target + offset;
}

function player_movement() {
  const dt = Math.min(deltaTime, 50) / 1000;
  if (!dt) return;
  if (isTouch()) joystick_movement(dt);
  else keyboard_movement(dt);
}
