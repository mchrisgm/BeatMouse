class Block {

  constructor(time, lineIndex, lineLayer, type, cutDirection) {
    this.type = type;

    this.size = 35;

    this.time = time;

    this.lineIndex = lineIndex;
    this.lineLayer = lineLayer;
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
    this.rotation = 0;

    if(this.cutDirection == 8 ){
      this.model = blockModelCen;
    }else{
      this.model = blockModelDir;
    }

    this.pos = createVector(
      indexs[this.lineIndex], 
      layers[this.lineLayer], 
      300 - (this.time * 60 / bpm) * noteSpeed
    );
    
    this.z0 = this.pos.z;

    this.hit = false;
    this.missed = false;
    this.score = 0;

    switch (this.cutDirection) {
      case 0:
        this.rotation = 0;
        break;
      case 1:
        this.rotation = PI;
        break;
      case 2:
        this.rotation = PI + PI / 2;
        break;
      case 3:
        this.rotation = PI / 2;
        break;
      case 4:
        this.rotation = 2 * PI - PI / 4
        break;
      case 5:
        this.rotation = PI / 4;
        break;
      case 6:
        this.rotation = PI + PI / 4;
        break;
      case 7:
        this.rotation = PI - PI / 4;
        break;
      default:
        this.rotation = 0;
        break;
    }

  }

  // t is seconds into the song, so notes stay locked to the music whatever the frame rate.
  move(t) {
    this.pos.z = this.z0 + t * noteSpeed;
  }

  isDone() {
    return this.hit || this.missed || cam.centerZ - this.pos.z <= -2000;
  }

  display() { //Display block
    if (this.hit) { return; }

    let cameraZdistance = cam.centerZ - this.pos.z;

    smooth();

    stroke(60);

    let r = map(cameraZdistance, 500, 2500, this.color.levels[0], 0);
    let g = map(cameraZdistance, 500, 2500, this.color.levels[1], 0);
    let b = map(cameraZdistance, 500, 2500, this.color.levels[2], 0);

    emissiveMaterial(r, g, b);
    strokeWeight(1);
    shininess(5);

    if (this.type == 3) {
      specularMaterial(this.color);
      shininess(10);
      stroke(180);
    }

    push();
    translate(this.pos.x, this.pos.y, this.pos.z);
    smooth();
    noStroke();

    if (this.type == 1 || this.type == 0) {
      rotateZ(this.rotation);
      push();
      scale(23);
      model(this.model);
      pop();
      translate(0, 0, (this.size / 2) - 10);
      if (cam.centerZ - this.pos.z < -100) {
        fill(255, 119, 41);
      } else {
        fill(255);
      }
      rectMode(CENTER);
      rect(0,0,25,25);
    } else if (this.type == 3) {
      push();
      scale(23);
      fill(90);
      model(mineModel);
      pop();
    }
    pop();
  }

  collision() {
    if (!sp || paused) { return; }
    if (!this.hit && !this.missed) {
      if (cam.centerZ - this.pos.z < -200  && cam.centerZ - this.pos.z > -1000 ) {

        let v = screenPosition(this.pos);
        v.x = v.x + width / 2;
        v.y = v.y + height / 2;

        let edge = screenPosition(createVector(this.pos.x + this.size / 2,

          this.pos.y + this.size / 2, this.pos.z));
        edge.x = edge.x + width / 2;
        edge.y = edge.y + height / 2;

        // Movement per frame shrinks as the frame rate rises, so scale it to a 60 fps frame, and to a
        // 1080 px tall screen, so the same swing scores the same on a phone and a monitor.
        let h = createVector(100 * (blade.x - blade.px), 100 * (blade.y - blade.py)).mult((1000 / 60 / Math.max(deltaTime, 1)) * (1080 / height));

        let hitboxOffsetB;
        if (this.type == 3) {
          hitboxOffsetB = 0;
        } else {
          hitboxOffsetB = 1.8 * hitboxOffset;
        }

        let projectionSizeX = edge.x - v.x;
        let projectionSizeY = edge.y - v.y;

        let rightX = v.x + projectionSizeX + hitboxOffsetB;
        let leftX = v.x - projectionSizeX - hitboxOffsetB;
        let centerX = (leftX + rightX) / 2;

        let upY = v.y + projectionSizeY + hitboxOffsetB;
        let downY = v.y - projectionSizeY - hitboxOffsetB;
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
        let maxSOffset = 8000;

        if (mx > leftX && mx < rightX) {
          if (my > downY && my < upY) {
            if (this.cutDirection == 0) {
              if (h.heading() > -PI / 2 - PI / 4 && h.heading() < -PI / 4) {
                this.hit = true;
                let s = map(h.mag(), minSOffset, maxSOffset, 0, 100);
                if (s > 100) { s = 100; }
                this.score = s + slicePoint(this.cutDirection);
                playSlice();
              }
            }
            else if (this.cutDirection == 1) {
              if (h.heading() > PI / 4 && h.heading() < PI / 2 + PI / 4) {
                this.hit = true;
                let s = map(h.mag(), minSOffset, maxSOffset, 0, 100);
                if (s > 100) { s = 100; }
                this.score = s + slicePoint(this.cutDirection);
                playSlice();
              }
            }
            else if (this.cutDirection == 2) {
              if (h.heading() > PI / 2 + PI / 4 && h.heading() < PI || h.heading() > -PI && h.heading() < -PI - PI / 4) {
                this.hit = true;
                let s = map(h.mag(), minSOffset, maxSOffset, 0, 100);
                if (s > 100) { s = 100; }
                this.score = s + slicePoint(this.cutDirection);
                playSlice();
              }
            }
            else if (this.cutDirection == 3) {
              if (h.heading() > -PI / 4 && h.heading() < PI / 4) {
                this.hit = true;
                let s = map(h.mag(), minSOffset, maxSOffset, 0, 100);
                if (s > 100) { s = 100; }
                this.score = s + slicePoint(this.cutDirection);
                playSlice();
              }
            }
            else if (this.cutDirection == 4) {
              if (h.heading() > -PI && h.heading() < -PI / 2) {
                this.hit = true;
                let s = map(h.mag(), minSOffset, maxSOffset, 0, 100);
                if (s > 100) { s = 100; }
                this.score = s + slicePoint(this.cutDirection);
                playSlice();
              }
            }
            else if (this.cutDirection == 5) {
              if (h.heading() > -PI / 2 && h.heading() < 0) {
                this.hit = true;
                let s = map(h.mag(), minSOffset, maxSOffset, 0, 100);
                if (s > 100) { s = 100; }
                this.score = s + slicePoint(this.cutDirection);
                playSlice();
              }
            }
            else if (this.cutDirection == 6) {
              if (h.heading() > PI / 2 && h.heading() < PI) {
                this.hit = true;
                let s = map(h.mag(), minSOffset, maxSOffset, 0, 100);
                if (s > 100) { s = 100; }
                this.score = s + slicePoint(this.cutDirection);
                playSlice();
              }
            }
            else if (this.cutDirection == 7) {
              if (h.heading() > 0 && h.heading() < PI / 2) {
                this.hit = true;
                let s = map(h.mag(), minSOffset, maxSOffset, 0, 100);
                if (s > 100) { s = 100; }
                this.score = s + slicePoint(this.cutDirection);
                playSlice();
              }
            }
            else if (this.cutDirection == 8) {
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
          this.score = Math.floor(this.score);

          const [r, g, b] = this.color.levels;
          showPopup(this.score, centerX, this.color.toString(), `rgb(${r + 30}, ${g + 30}, ${b + 30})`);
        }

      }

      if (this.type != 3 && cam.centerZ - this.pos.z < -1000) {
          this.missed = true;
            this.score = 0;

          showPopup("Miss", width / 2, "pink", "red");

        }



      if (this.hit && this.type == 3) {
        this.missed = true;
        this.score = 0;
      }

    }

  }


}