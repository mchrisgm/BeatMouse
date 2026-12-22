// Camera speed in units a second, so letting go carries on from the current motion.
const joystickSpeed = { x: 0, y: 0 };

// One frame of easing an offset back to 0 (a critically damped spring): starts gently, slows into place, same at any fps.
function easeHome(offset, speed, dt) {
  const rate = 4.75 / CONFIG.joystickReturnSeconds; // 95% of the way back after that long
  // Only speed toward the middle counts, and never enough to swing past it.
  const v = -Math.sign(offset) * Math.max(0, Math.min(rate * Math.abs(offset), -Math.sign(offset) * speed));
  const pull = v + rate * offset, fade = Math.exp(-rate * dt);
  return [(offset + pull * dt) * fade, (v - rate * pull * dt) * fade]; // new offset and speed
}

// Moves the camera toward where the joystick points: left/right like A/D, down crouches like Shift, up rises.
// Letting go eases it back to the middle.
function joystick_movement() {
  const dt = Math.min(deltaTime, 50) / 1000;
  if (!dt) return;
  const inGame = canvasState == GAME;
  const oldX = cam.eyeX, oldY = cam.eyeY + CONFIG.eyeHeight;
  let x, y;
  if (inGame && joystick.held) {
    x = stepToward(oldX, joystick.x * 50, CONFIG.joystickSpeed, dt);
    y = stepToward(oldY, joystick.y * (joystick.y > 0 ? 50 : 25), CONFIG.joystickSpeed, dt);
    joystickSpeed.x = (x - oldX) / dt;
    joystickSpeed.y = (y - oldY) / dt;
  } else {
    [x, joystickSpeed.x] = easeHome(oldX, joystickSpeed.x, dt);
    [y, joystickSpeed.y] = easeHome(oldY, joystickSpeed.y, dt);
  }
  cam.setPosition(x, y - CONFIG.eyeHeight, cam.eyeZ);
}

// Moves value toward target for one frame, at rate per second, so it is the same at any fps.
const stepToward = (value, target, rate, dt) => value + Math.max(-rate * dt, Math.min(rate * dt, target - value));

// Keys: A/D step aside, Q/E half as far, Shift crouches, W/S look up and down. Letting go moves back at the same speed.
function keyboard_movement() {
  const dt = Math.min(deltaTime, 50) / 1000;
  const speed = CONFIG.joystickSpeed;
  let x = cam.eyeX, y = cam.eyeY + CONFIG.eyeHeight;
  if (!isTyping()) {
    y = stepToward(y, keycodeIsDown('ShiftLeft') ? 50 : 0, speed, dt);
    const tilt = stepToward(tiltRotation, keycodeIsDown('KeyW') ? -0.4 : keycodeIsDown('KeyS') ? 0.4 : 0, 1.2, dt);
    cam.tilt(tilt - tiltRotation);
    tiltRotation = tilt;
  }
  if (canvasState == GAME) {
    const side = keycodeIsDown('KeyA') ? -50 : keycodeIsDown('KeyD') ? 50 : keycodeIsDown('KeyE') ? 25 : keycodeIsDown('KeyQ') ? -25 : 0;
    x = stepToward(x, side, speed, dt);
  }
  cam.setPosition(x, y - CONFIG.eyeHeight, cam.eyeZ);
}

function player_movement() {
  if (isTouch()) joystick_movement();
  else keyboard_movement();
}
