/**
 * Robot arena — physics-lite differential drive.
 *
 * Two driven wheels, a line track and round obstacles. IR line sensors
 * read the track under the chassis; an ultrasonic ranger measures the
 * nearest obstacle ahead. The controller sketch (or the built-in
 * demo driver) sets wheel speeds; pose integrates with simple
 * kinematics and obstacle push-out. Simplified and labelled.
 */

export interface RobotPose { x: number; y: number; theta: number }
export interface Obstacle { x: number; y: number; r: number }

export class RobotArena {
  pose: RobotPose = { x: 60, y: 150, theta: 0 };
  leftSpeed = 0; // px/s at the wheel
  rightSpeed = 0;
  obstacles: Obstacle[] = [
    { x: 300, y: 90, r: 26 },
    { x: 430, y: 210, r: 32 },
    { x: 210, y: 240, r: 20 },
  ];
  readonly width = 560;
  readonly height = 300;
  readonly wheelBase = 34;
  trail: { x: number; y: number }[] = [];

  reset(): void {
    this.pose = { x: 60, y: 150, theta: 0 };
    this.leftSpeed = 0;
    this.rightSpeed = 0;
    this.trail = [];
  }

  /** The line track: a rounded-rectangle loop the robot can follow. */
  lineDistance(x: number, y: number): number {
    // Stadium loop: segment between the two semicircle centres,
    // radius 85. Distance to the drawn centreline.
    const cy = this.height / 2;
    const x1 = this.width / 2 - 105;
    const x2 = this.width / 2 + 105;
    const cx = Math.max(x1, Math.min(x2, x));
    return Math.abs(Math.hypot(x - cx, y - cy) - 85);
  }

  onLine(x: number, y: number): boolean {
    return this.lineDistance(x, y) < 10;
  }

  /** IR sensors: left/right of the nose. 1 = over the dark line. */
  lineSensors(): { left: number; right: number } {
    const { x, y, theta } = this.pose;
    const nose = 20;
    const spread = 9;
    const lx = x + Math.cos(theta) * nose - Math.sin(theta) * spread;
    const ly = y + Math.sin(theta) * nose + Math.cos(theta) * spread;
    const rx = x + Math.cos(theta) * nose + Math.sin(theta) * spread;
    const ry = y + Math.sin(theta) * nose - Math.cos(theta) * spread;
    return { left: this.onLine(lx, ly) ? 1 : 0, right: this.onLine(rx, ry) ? 1 : 0 };
  }

  /** Ultrasonic range ahead, cm (arena px ≈ cm), capped at 200. */
  ultrasonicCm(): number {
    const { x, y, theta } = this.pose;
    let best = 200;
    for (const o of this.obstacles) {
      const dx = o.x - x;
      const dy = o.y - y;
      const dist = Math.hypot(dx, dy);
      const bearing = Math.atan2(dy, dx);
      let diff = Math.abs(bearing - theta) % (Math.PI * 2);
      if (diff > Math.PI) diff = Math.PI * 2 - diff;
      if (diff < 0.35) best = Math.min(best, Math.max(2, dist - o.r));
    }
    return Math.round(best);
  }

  step(dt: number): void {
    const v = (this.leftSpeed + this.rightSpeed) / 2;
    const omega = (this.rightSpeed - this.leftSpeed) / this.wheelBase;
    this.pose.theta += omega * dt;
    this.pose.x += Math.cos(this.pose.theta) * v * dt;
    this.pose.y += Math.sin(this.pose.theta) * v * dt;
    // Walls.
    this.pose.x = Math.max(24, Math.min(this.width - 24, this.pose.x));
    this.pose.y = Math.max(24, Math.min(this.height - 24, this.pose.y));
    // Obstacle push-out (the chassis bumps, it does not tunnel).
    for (const o of this.obstacles) {
      const dx = this.pose.x - o.x;
      const dy = this.pose.y - o.y;
      const d = Math.hypot(dx, dy);
      const min = o.r + 20;
      if (d < min && d > 0.01) {
        this.pose.x = o.x + (dx / d) * min;
        this.pose.y = o.y + (dy / d) * min;
      }
    }
    this.trail.push({ x: this.pose.x, y: this.pose.y });
    if (this.trail.length > 600) this.trail.shift();
  }

  /**
   * Built-in demo driver (used when no sketch is driving): bang-bang
   * line following + obstacle stop. Returns wheel speeds px/s.
   */
  demoDrive(): { left: number; right: number; note: string } {
    const s = this.lineSensors();
    const range = this.ultrasonicCm();
    if (range < 26) return { left: -30, right: 30, note: `obstacle at ${range} cm — turning away` };
    if (s.left && !s.right) return { left: 18, right: 62, note: 'line under left sensor — steer left' };
    if (s.right && !s.left) return { left: 62, right: 18, note: 'line under right sensor — steer right' };
    if (s.left && s.right) return { left: 55, right: 55, note: 'on the line — straight' };
    return { left: 30, right: 58, note: 'searching for the line…' };
  }
}
