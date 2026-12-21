// Moves the camera toward where the joystick points: left/right like A/D, down crouches like Shift, up rises.
function joystick_movement() {
  const step = (from, to) => from + Math.max(-5, Math.min(5, to - from));
  const inGame = canvasState == GAME;
  const x = inGame ? joystick.x * 50 : 0;
  const y = inGame ? joystick.y * (joystick.y > 0 ? 50 : 25) : 0;
  cam.setPosition(step(cam.eyeX, x), step(cam.eyeY, y - CONFIG.eyeHeight), cam.eyeZ);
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