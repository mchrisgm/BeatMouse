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
  const most = CONFIG.joystickSpeed * dt;
  const step = (from, to) => from + Math.max(-most, Math.min(most, to - from));
  const inGame = canvasState == GAME;
  const oldX = cam.eyeX, oldY = cam.eyeY + CONFIG.eyeHeight;
  let x, y;
  if (inGame && joystick.held) {
    x = step(oldX, joystick.x * 50);
    y = step(oldY, joystick.y * (joystick.y > 0 ? 50 : 25));
    joystickSpeed.x = (x - oldX) / dt;
    joystickSpeed.y = (y - oldY) / dt;
  } else {
    [x, joystickSpeed.x] = easeHome(oldX, joystickSpeed.x, dt);
    [y, joystickSpeed.y] = easeHome(oldY, joystickSpeed.y, dt);
  }
  cam.setPosition(x, y - CONFIG.eyeHeight, cam.eyeZ);
}

function player_movement() {
  if (isTouch()) return joystick_movement();
  if (!isTyping()) {
    if (keycodeIsDown('ShiftLeft')) { //Shift
    if (cam.eyeY + CONFIG.eyeHeight < 50) {
      cam.setPosition(cam.eyeX, cam.eyeY + 5, cam.eyeZ);
    }
  } else {
    if (cam.eyeY + CONFIG.eyeHeight > 5) {
      cam.setPosition(cam.eyeX, cam.eyeY - 5, cam.eyeZ);
    }
  }
  if (keycodeIsDown('KeyW')) { //W
    if (tiltRotation > -0.4) {
      cam.tilt(-0.02);
      tiltRotation -= 0.02;
    }
  } else if (keycodeIsDown('KeyS')) { //S
    if (tiltRotation < 0.4) {
      cam.tilt(0.02);
      tiltRotation += 0.02;
    }
  } else {
    if (Math.abs(tiltRotation)<0.05) {
      cam._rotateView(-tiltRotation, 1, 0, 0);
      tiltRotation = 0;
    } else {
      if (tiltRotation > 0.02) {
        cam._rotateView(-0.02, 1, 0, 0);
        tiltRotation -= 0.02;
      } else if (tiltRotation < 0.02) {
        cam._rotateView(0.02, 1, 0, 0);
        tiltRotation += 0.02;
      }
    }
  }
  }
  
  if (canvasState == GAME) {
    if (keycodeIsDown('KeyA')) { //A
      if (cam.eyeX > -50) {
        cam.setPosition(cam.eyeX - 5, cam.eyeY, cam.eyeZ);
      }
    } else if (keycodeIsDown('KeyD')) { //D
      if (cam.eyeX < 50) {
        cam.setPosition(cam.eyeX + 5, cam.eyeY, cam.eyeZ);
      }
    } else if (keycodeIsDown('KeyE')) { //E
      if (cam.eyeX < 25) {
        cam.setPosition(cam.eyeX + 5, cam.eyeY, cam.eyeZ);
      }
    } else if (keycodeIsDown('KeyQ')) { //Q
      if (cam.eyeX > -25) {
        cam.setPosition(cam.eyeX - 5, cam.eyeY, cam.eyeZ);
      }
    } else {
      if (cam.eyeX > 5) {
        cam.setPosition(cam.eyeX - 5, cam.eyeY, cam.eyeZ);
      }
      if (cam.eyeX < -5) {
        cam.setPosition(cam.eyeX + 5, cam.eyeY, cam.eyeZ);
      }
    }
  }
}