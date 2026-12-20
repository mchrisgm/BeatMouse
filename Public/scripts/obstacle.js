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
    this.bladeInside = false;
  }

  move(t) {
    this.pos.z = this.z0 + t * noteSpeed;
  }

  // True on the frame the blade moves into the wall while the wall is passing the beat line.
  bladeEntered() {
    let inside = false;
    if (this.pos.z >= BEAT_Z && this.pos.z - this.length <= BEAT_Z) {
      const a = screenPosition(createVector(this.pos.x - this.width / 2, this.pos.y - this.h / 2, BEAT_Z));
      const b = screenPosition(createVector(this.pos.x + this.width / 2, this.pos.y + this.h / 2, BEAT_Z));
      const x = blade.x - width / 2, y = blade.y - height / 2;
      inside = x > Math.min(a.x, b.x) && x < Math.max(a.x, b.x) && y > Math.min(a.y, b.y) && y < Math.max(a.y, b.y);
    }
    const entered = inside && !this.bladeInside;
    this.bladeInside = inside;
    return entered;
  }

  // Same view window as notes; the wall spans pos.z - length to pos.z.
  isVisible() {
    return cam.centerZ - this.pos.z < 3000 && cam.centerZ - (this.pos.z - this.length) > -2000;
  }

  // A see-through energy wall with bright edges.
  display() {
    const w = this.size * this.width, h = this.h, len = this.length;
    const rgb = this.color.levels.slice(0, 3);
    push();
    translate(this.pos.x, this.pos.y, this.pos.z - len / 2);
    push();
    scale(w, h, len);
    drawMesh('box', rgb, { emissive: 0.5, rim: 1.5, alpha: 0.28 });
    pop();
    for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      push();
      translate(x * w / 2, y * h / 2, 0);
      scale(2.5, 2.5, len);
      drawMesh('box', scaled(rgb, 1.3), { emissive: 1 });
      pop();
    }
    pop();
  }
}
