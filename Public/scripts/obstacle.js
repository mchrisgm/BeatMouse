class Obstacle {
  // time and duration in seconds; x, y, w, h in lanes and rows (row 0 at the bottom), as the map gives them.
  constructor(time, duration, x, y, w, h) {
    this.time = time;
    if (w < 0) { x += w; w = -w; } // a negative width spreads to the left
    // display() draws size * width wide, so size is 1 and width is in world units.
    this.size = 1;
    this.width = Math.max(0, 60 * w - 10);

    let c = levelScheme;
    this.color = color(c['W'][0], c['W'][1], c['W'][2]);

    // Rows are 50 tall; a full-height wall is 5 rows, so cap its top just above the top row to keep the view clear.
    const bottom = laneY(y) + 25;
    const top = Math.max(laneY(y + h) + 25, -95);
    this.h = Math.max(0, bottom - top);

    this.pos = createVector(laneX(x + (w - 1) / 2), (bottom + top) / 2, BEAT_Z - time * noteSpeed);
    this.z0 = this.pos.z;
    this.length = duration * noteSpeed;
    this.playerInside = false;
  }

  move(t) {
    this.pos.z = this.z0 + t * noteSpeed;
  }

  // True on the frame the player, whose head is the camera, ends up inside the wall.
  playerEntered() {
    const inside = this.pos.z >= cam.eyeZ && this.pos.z - this.length <= cam.eyeZ
      && Math.abs(cam.eyeX - this.pos.x) < this.width / 2 - CONFIG.wallMargin
      && Math.abs(cam.eyeY - this.pos.y) < this.h / 2;
    const entered = inside && !this.playerInside;
    this.playerInside = inside;
    return entered;
  }

  // Same view window as notes; the wall spans pos.z - length to pos.z.
  isVisible() {
    return cam.centerZ - this.pos.z < 3000 && cam.centerZ - (this.pos.z - this.length) > -2000;
  }

  // A translucent force field. It writes no depth, so notes behind or inside it stay visible.
  display() {
    const w = this.size * this.width, h = this.h, len = this.length;
    push();
    translate(this.pos.x, this.pos.y, this.pos.z - len / 2);
    scale(w, h, len);
    drawingContext.depthMask(false);
    drawMesh('box', this.color.levels.slice(0, 3), { field: [w, h, len] });
    drawingContext.depthMask(true);
    pop();
  }
}
