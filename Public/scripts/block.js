class Block {

  // time is in seconds; x and y are lanes and rows (fractions allowed); angle is the map's extra
  // counter-clockwise turn in degrees; a link is one piece of a chain after its head.
  constructor(time, x, y, type, cutDirection, angle = 0, link = false) {
    this.type = type;
    this.link = link;

    this.size = type == 3 ? CONFIG.noteSize : runConfig.noteSize;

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

    this.heading = modifiedHeading(noteHeading(this.cutDirection, angle), runModifiers);
    this.note = { t: time, heading: this.heading, link }; // what scoring.js judges a cut against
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
    if (options.battery_Saver.value && this.type != 3 && pass == 1) return; // the glow, the only see-through layer
    // Notes grow in from nothing where they appear (the map's jump distance) instead of popping into view.
    const grow = Math.min(1, Math.max(0, (noteAhead - (BEAT_Z - this.pos.z)) / Math.min(500, noteAhead * 0.3)));
    // Past the beat line notes fade out before they reach the camera, instead of filling the screen.
    const fade = Math.min(1, Math.max(0, (BEAT_Z + HIT_LATE + 40 - this.pos.z) / 80));
    if (fade <= 0) return;
    const ghost = runModifiers.includes('ghost');
    let mark = 1; // how visible the arrow or dot is
    if (this.type != 3) {
      if (ghost && pass == 0) return;
      if (ghost || runModifiers.includes('vanish')) mark = Math.min(1, (BEAT_Z - this.pos.z - CONFIG.arrowFadeEnd) / (CONFIG.arrowFadeStart - CONFIG.arrowFadeEnd));
      if (pass > 0 && mark <= 0) return;
    }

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
      const dot = this.heading == null;
      if (pass == 0) {
        drawMesh(cubeMesh, this.rgb, { candy: true });
      } else if (pass == 1) {
        // The arrow (or dot) is pure white and unlit, slightly in front of the face, with a soft glow behind it.
        // The glow rings add up, brightest next to the arrow and fading outwards.
        translate(0, 0, 1.01);
        blendMode(ADD);
        const glow = scaled(mixColor(this.rgb, [255, 255, 255], 0.5), 0.17 * mark);
        drawMesh(dot ? dotGlowMesh : arrowGlowMesh, glow, { emissive: 1, fog: 0.7 });
        blendMode(BLEND);
      } else if (pass == 2) {
        translate(0, 0, 1.03);
        drawMesh(dot ? dotOutlineMesh : arrowOutlineMesh, [110, 110, 118], { emissive: 1, alpha: mark, fog: 0.7 });
      } else {
        translate(0, 0, 1.045);
        drawMesh(dot ? dotMesh : arrowMesh, [255, 255, 255], { emissive: 1, alpha: mark, fog: 0.7 });
      }
    }
    pop();
  }

  // The hitbox in screen pixels: the cube grown by scale, measured at the note's depth. x, y is its middle.
  screenBox(scale) {
    const half = (this.size / 2) * scale;
    const middle = screenPosition(this.pos);
    const edge = screenPosition(createVector(this.pos.x + half, this.pos.y + half, this.pos.z));
    const x = middle.x + width / 2, y = middle.y + height / 2;
    const w = Math.abs(edge.x - middle.x), h = Math.abs(edge.y - middle.y);
    return { x, y, left: x - w, right: x + w, top: y - h, bottom: y + h };
  }

  collision() {
    if (!sp || paused) { return; }
    if (!this.hit && !this.missed) {
      if (this.pos.z > BEAT_Z - HIT_EARLY && this.pos.z < BEAT_Z + HIT_LATE) {

        const { x: vx, y: vy, left, right, top, bottom } = this.screenBox(this.type == 3 ? CONFIG.bombHitboxScale : runConfig.hitboxScale);
        const v = { x: vx, y: vy };

        let projectionSizeX = right - v.x;
        let projectionSizeY = bottom - v.y;

        // A fast swipe can jump over the box between two frames, so test the whole segment.
        let swipe = swipePointInBox(blade.px, blade.py, blade.x, blade.y,
          left, right, top, bottom);
        let mx = swipe.x, my = swipe.y;

        if (mx > v.x - projectionSizeX && mx < v.x + projectionSizeX && my > v.y - projectionSizeY && my < v.y + projectionSizeY) {
          if (this.type == 3) {
            this.hit = true;
            playSlice();
            buzz(true);
          } else if (this.link || blade.x != blade.px || blade.y != blade.py) { // a resting blade has no direction to cut in
            // Judged by scoring.js, as the server will judge it from the run log.
            const heading = Math.atan2(blade.y - blade.py, blade.x - blade.px);
            // One cube size in pixels here. Small notes use the normal size, so they need the same swing.
            const unit = projectionSizeX * 2 / runConfig.hitboxScale * CONFIG.noteSize / this.size;
            const swing = { x: v.x, y: v.y, heading, unit };
            swing.stretch = edgeStretch(swing, CONFIG.followLength, 1); // for the follow-through
            const cut = roundCut({ t: songTime(), u: (mx - v.x) / projectionSizeX * runConfig.hitboxScale,
              v: (my - v.y) / projectionSizeY * runConfig.hitboxScale, heading,
              before: swingBefore(swing, blade.path) * edgeStretch(swing, CONFIG.preSwingLength, -1), after: 0 });
            const points = judgeCut(this.note, cut, runConfig);
            if (points != null) {
              this.hit = true;
              this.cut = cut;
              this.swing = swing;
              this.score = points;
              playSlice();
              buzz(false);
            }
          }
        }

        if (this.type != 3 && this.hit && options.score_Popups.value) {
          const [r, g, b] = this.color.levels;
          this.popup = showPopup(this.score, v.x, v.y, `rgb(${r}, ${g}, ${b})`, false);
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