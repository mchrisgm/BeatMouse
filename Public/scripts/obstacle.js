class Obstacle {
  constructor(time, lineIndex, type, duration, width) {
    this.time = time;
    this.lineIndex = lineIndex;
    this.type = type;
    this.duration = duration;
    this.width = width;
    this.size = 50;


    let c = levelScheme;
    this.color = color(c['W'][0], c['W'][1], c['W'][2]);

    this.crh = 10;
    this.h = 100;
    if (this.type == 1) {
      this.crh = -20;
      this.h = 50;
    } else {
      this.crh = 6;
      this.h = 160;
    }

    this.pos = createVector(
      0,
      this.crh,
      -(this.time * 60 / bpm) * noteSpeed
    );


    switch(this.width){
      case 1:
      this.pos.x = indexs[this.lineIndex];
      break;
      case 2:
      this.pos.x = (indexs[this.lineIndex]+indexs[this.lineIndex+1])/2;
      this.width == 2.5;
      break;
      case 3:
      this.pos.x = indexs[this.lineIndex+1];
      this.width = 3.5;
      break;
      case 4:
      this.pos.x = (indexs[1]+indexs[2])/2;
      this.width = 4.5;
      break;
      default:
      this.pos.x = indexs[this.lineIndex];
      this.width = 1;
      break;

    }
    
    this.pos.z += BEAT_Z;
    this.z0 = this.pos.z;
    this.length = (this.duration * 60 / bpm) * noteSpeed;

  }

  move(t) {
    this.pos.z = this.z0 + t * noteSpeed;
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
