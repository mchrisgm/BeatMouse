// Screen headings (y points down) of each cut direction: 0 up, 1 down, 2 left, 3 right, 4 up-left, 5 up-right,
// 6 down-left, 7 down-right. 8 (dot) has none.
const CUT_HEADINGS = [-Math.PI / 2, Math.PI / 2, Math.PI, 0, -3 * Math.PI / 4, -Math.PI / 4, 3 * Math.PI / 4, Math.PI / 4];

class Block {

  // time is in seconds; x and y are lanes and rows (fractions allowed); angle is the map's extra
  // counter-clockwise turn in degrees; a link is one piece of a chain after its head.
  constructor(time, x, y, type, cutDirection, angle = 0, link = false) {
    this.type = type;
    this.link = link;

    this.size = CONFIG.noteSize;

    this.time = time;

    this.lineIndex = x;
    this.lineLayer = y;
    this.cutDirection = cutDirection;

    let c = levelScheme;

    if (this.type == 1) {
      this.color = color(c['R'][0], c['R'][1], c['R'][2]);
    } else if (this.type == 0) {
      this.color = color(c['L'][0], c['L'][1], c['L'][2]);
    } else if (this.type == 3) {
      this.color = color(20, 20, 20);
      this.cutDirection = 8;
    }

    this.rgb = this.type == 3 ? this.color.levels.slice(0, 3) : vivid(this.color.levels.slice(0, 3));

    this.pos = createVector(laneX(x), laneY(y), BEAT_Z - this.time * noteSpeed);
    
    this.z0 = this.pos.z;

    this.hit = false;
    this.missed = false;
    this.score = 0;

    // Counter-clockwise on screen is a smaller heading, since y points down.
    const turn = (angle || 0) * Math.PI / 180;
    this.heading = this.cutDirection in CUT_HEADINGS ? CUT_HEADINGS[this.cutDirection] - turn : null;
    // The arrow mesh points up at rotation 0, and rotateZ turns it clockwise on screen.
    this.rotation = this.heading == null ? 0 : this.heading + Math.PI / 2;
  }

  // t is seconds into the song, so notes stay locked to the music whatever the frame rate.
  move(t) {
    this.pos.z = this.z0 + t * noteSpeed;
  }

  isDone() {
    return this.hit || this.missed || cam.centerZ - this.pos.z <= -2000;
  }

  // Draws one layer of the note: 0 the cube (a bomb's shell), 1 the glow (a bomb's core), 2 the outline,
  // 3 the arrow or dot. displayMap draws each layer for every note in turn, so a layer is one draw call.
  display(pass) {
    if (this.hit || (this.type == 3 && pass > 1)) { return; }
    // Notes grow in from nothing where they appear (the map's jump distance) instead of popping into view.
    const grow = Math.min(1, Math.max(0, (noteAhead - (BEAT_Z - this.pos.z)) / Math.min(500, noteAhead * 0.3)));
    // Past the beat line notes fade out before they reach the camera, instead of filling the screen.
    const fade = Math.min(1, Math.max(0, (BEAT_Z + HIT_LATE + 40 - this.pos.z) / 80));
    if (fade <= 0) return;

    push();
    translate(this.pos.x, this.pos.y, this.pos.z);
    const s = (this.size / 2) * grow * fade;

    if (this.type == 3) {
      rotateY(millis() / 600 + this.time);
      rotateX(millis() / 900);
      scale(s * 1.05);
      if (pass == 0) {
        drawMesh(mineModel, [38, 36, 46], { rim: 2.2, emissive: 0.05 });
      } else {
        // A red core so mines read as danger from far away.
        scale(0.45);
        drawMesh(cubeMesh, [255, 40, 60], { emissive: 1, alpha: 0.9 });
      }
    } else {
      rotateZ(this.rotation);
      // Chain links are flat slivers.
      if (this.link) scale(s, s * 0.4, s); else scale(s);
      const dot = this.cutDirection == 8;
      if (pass == 0) {
        drawMesh(cubeMesh, this.rgb, { candy: true });
      } else if (pass == 1) {
        // The arrow (or dot) is pure white and unlit, slightly in front of the face, with a soft glow behind it.
        // The glow rings add up, brightest next to the arrow and fading outwards.
        translate(0, 0, 1.01);
        blendMode(ADD);
        const glow = scaled(mixColor(this.rgb, [255, 255, 255], 0.5), 0.17);
        drawMesh(dot ? dotGlowMesh : arrowGlowMesh, glow, { emissive: 1, fog: 0.7 });
        blendMode(BLEND);
      } else if (pass == 2) {
        translate(0, 0, 1.03);
        drawMesh(dot ? dotOutlineMesh : arrowOutlineMesh, [110, 110, 118], { emissive: 1, fog: 0.7 });
      } else {
        translate(0, 0, 1.045);
        drawMesh(dot ? dotMesh : arrowMesh, [255, 255, 255], { emissive: 1, fog: 0.7 });
      }
    }
    pop();
  }

  collision() {
    if (!sp || paused) { return; }
    if (!this.hit && !this.missed) {
      if (this.pos.z > BEAT_Z - HIT_EARLY && this.pos.z < BEAT_Z + HIT_LATE) {

        let v = screenPosition(this.pos);
        v.x = v.x + width / 2;
        v.y = v.y + height / 2;

        // The hitbox is the cube grown by CONFIG.hitboxScale, measured on screen at the note's depth.
        const half = (this.size / 2) * (this.type == 3 ? CONFIG.bombHitboxScale : CONFIG.hitboxScale);
        let edge = screenPosition(createVector(this.pos.x + half, this.pos.y + half, this.pos.z));
        edge.x = edge.x + width / 2;
        edge.y = edge.y + height / 2;

        // Movement per frame shrinks as the frame rate rises, so scale it to a 60 fps frame, and to a
        // 1080 px tall screen, so the same swing scores the same on a phone and a monitor.
        let h = createVector(100 * (blade.x - blade.px), 100 * (blade.y - blade.py)).mult((1000 / 60 / Math.max(deltaTime, 1)) * (1080 / height));

        let projectionSizeX = edge.x - v.x;
        let projectionSizeY = edge.y - v.y;

        let rightX = v.x + projectionSizeX;
        let leftX = v.x - projectionSizeX;
        let centerX = (leftX + rightX) / 2;

        let upY = v.y + projectionSizeY;
        let downY = v.y - projectionSizeY;
        let centerY = (downY + upY) / 2;

        // A fast swipe can jump over the box between two frames, so test the whole segment.
        let swipe = swipePointInBox(blade.px, blade.py, blade.x, blade.y,
          Math.min(leftX, rightX), Math.max(leftX, rightX), Math.min(downY, upY), Math.max(downY, upY));
        let mx = swipe.x, my = swipe.y;

        function slicePoint(cut) {
          let point = 0;
          switch (cut) {
            case 0:
              if (mx > centerX) {
                point = map(mx, centerX, rightX, 30, 0);
              } else {
                point = map(mx, centerX, leftX, 30, 0);
              }
              break;
            case 1:
              if (mx > centerX) {
                point = map(mx, centerX, rightX, 30, 0);
              } else {
                point = map(mx, centerX, leftX, 30, 0);
              }
              break;
            case 2:
              if (my > centerY) {
                point = map(my, centerY, upY, 30, 0);
              } else {
                point = map(my, centerY, downY, 30, 0);
              }
              break;
            case 3:
              if (my > centerY) {
                point = map(my, centerY, upY, 30, 0);
              } else {
                point = map(my, centerY, downY, 30, 0);
              }
              break;
            case 4:
              if (mx < rightX && my > (centerY + downY) / 2) {
                point = map(mx, rightX, centerX, 30, 0);
              } else {
                point = map(my, downY, centerY, 30, 0);
              }
              break;
            case 5:
              if (mx > leftX / 2 && my > (centerY + downY) / 2) {
                point = map(mx, leftX, centerX, 30, 0);
              } else {
                point = map(my, downY, centerY, 30, 0);
              }
              break;
            case 6:
              if (mx < rightX / 2 && my < (centerY + upY) / 2) {
                point = map(mx, rightX, centerX, 30, 0);
              } else {
                point = map(my, upY, centerY, 30, 0);
              }
              break;
            case 7:
              if (mx > leftX && my < (centerY + upY) / 2) {
                point = map(mx, leftX, centerX, 30, 0);
              } else {
                point = map(my, upY, centerY, 30, 0);
              }
              break;
          }

          point = Math.abs(point);
          if (point > 30) { point = 30; }
          return point;
        }

        let minSOffset = 0;
        let maxSOffset = CONFIG.fullSwingSpeed;

        if (mx > leftX && mx < rightX) {
          if (my > downY && my < upY) {
            // A cut counts within 45 degrees either side of the arrow (any way for dots, bombs and chain links).
            const off = this.heading == null ? 0 : Math.abs(((h.heading() - this.heading) % TWO_PI + 3 * PI) % TWO_PI - PI);
            if (off < CONFIG.cutAngleDegrees * Math.PI / 180) {
              this.hit = true;
              let s = map(h.mag(), minSOffset, maxSOffset, 0, 100);
              if (s > 100) { s = 100; }
              this.score = s + slicePoint(this.cutDirection);
              playSlice();
            }
          }
        }

        if (this.type != 3 && this.hit) {
          if (this.score > 130) {
            this.score = 130;
          }
          if (this.link) this.score = 20; // links score a flat amount, as in the original game
          this.score = Math.floor(this.score);

          const [r, g, b] = this.color.levels;
          showPopup(this.score, centerX, centerY, `rgb(${r}, ${g}, ${b})`, false);
        }

      }

      if (this.type != 3 && this.pos.z >= BEAT_Z + HIT_LATE) {
          this.missed = true;
            this.score = 0;

          showPopup("Miss", width / 2, height * 0.7, "rgb(255, 60, 90)", true);

        }



      if (this.hit && this.type == 3) {
        this.missed = true;
        this.score = 0;
      }

    }

  }


}