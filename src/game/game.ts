import * as THREE from "three";
import { CONFIG } from "../config";
import { createAdapter, type PhysicsAdapter } from "../physics/PhysicsAdapter";
import {
  countStates,
  forceGetUp,
  generateSpawns,
  spawnPassenger,
  tryEnterRagdoll,
  updatePassengerLogic,
  type PassengerRuntime,
} from "../passengers/passenger";
import {
  addCarriageCollision,
  createCamera,
  createCarriageVisual,
  createSceneLights,
  updateTunnelLights,
  type CarriageVisual,
} from "../scene/carriage";
import type { BenchmarkResult, EngineName, Vec3 } from "../types";
import { clamp } from "../types";

export interface GameOptions {
  engine: EngineName;
  passengers: number;
  maxRagdoll: number;
  seed: number;
  benchmark: boolean;
  tier: 1 | 2 | 3;
  debug: boolean;
  canvas: HTMLCanvasElement | null;
  headless?: boolean;
}

export interface HudSnapshot {
  speedKmh: number;
  score: number;
  combo: number;
  anger: number;
  engine: EngineName;
  passengers: number;
  maxRagdoll: number;
  accelCooldown: number;
  brakeCooldown: number;
  emergencyCooldown: number;
  gameOver: boolean;
  surviveSec: number;
  knockdowns: number;
  maxCombo: number;
  fps: number;
  p1LowFps: number;
  physicsMs: number;
  renderMs: number;
  animated: number;
  ragdoll: number;
  gettingUp: number;
  brokenGrips: number;
  floats: { text: string; x: number; y: number; life: number }[];
}

export class Game {
  readonly options: GameOptions;
  physics: PhysicsAdapter | null = null;
  passengers: PassengerRuntime[] = [];
  score = 0;
  combo: number = CONFIG.score.comboStart;
  maxCombo: number = CONFIG.score.comboStart;
  anger = 0;
  knockdowns = 0;
  speed = 0;
  trainAccel = 0;
  gameOver = false;
  surviveSec = 0;
  brokenGrips = 0;
  time = 0;
  floats: { text: string; x: number; y: number; life: number }[] = [];

  accelHeld = false;
  brakeHeld = false;
  accelCooldown = 0;
  brakeCooldown = 0;
  emergencyCooldown = 0;
  emergencyPulseLeft = 0;

  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private carriage: CarriageVisual | null = null;
  private accum = 0;
  private fpsSamples: number[] = [];
  private lastFrame = 0;
  private physicsMs = 0;
  private renderMs = 0;
  private shakeX = 0;
  private benchElapsed = 0;
  private benchPulse = 0;
  private benchPhysics: number[] = [];
  private benchFps: number[] = [];
  private benchDone = false;
  lastBenchmark: BenchmarkResult | null = null;

  constructor(options: GameOptions) {
    this.options = options;
  }

  async init(): Promise<void> {
    this.physics = await createAdapter(this.options.engine);
    await this.physics.init();
    addCarriageCollision(this.physics);
    if (!this.options.headless && this.options.canvas) {
      this.scene = new THREE.Scene();
      this.scene.background = new THREE.Color(0x10151b);
      this.camera = createCamera(this.options.canvas.clientWidth / Math.max(1, this.options.canvas.clientHeight));
      this.renderer = new THREE.WebGLRenderer({ canvas: this.options.canvas, antialias: true });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      this.resize();
      createSceneLights(this.scene);
      this.carriage = createCarriageVisual();
      this.scene.add(this.carriage.group);
    }
    this.spawnPassengers(this.options.seed);
    if (this.options.benchmark) {
      this.speed = CONFIG.bench.startSpeed;
    }
  }

  spawnPassengers(seed: number): void {
    if (!this.physics) return;
    const scene = this.scene ?? new THREE.Scene();
    const spawns = generateSpawns(this.options.passengers, seed);
    this.passengers = spawns.map((s) => spawnPassenger(this.physics!, s, scene));
    this.score = 0;
    this.combo = CONFIG.score.comboStart;
    this.maxCombo = CONFIG.score.comboStart;
    this.anger = 0;
    this.knockdowns = 0;
    this.speed = this.options.benchmark ? CONFIG.bench.startSpeed : 0;
    this.trainAccel = 0;
    this.gameOver = false;
    this.surviveSec = 0;
    this.brokenGrips = 0;
    this.time = 0;
    this.floats = [];
    this.accelHeld = false;
    this.brakeHeld = false;
    this.accelCooldown = 0;
    this.brakeCooldown = 0;
    this.emergencyCooldown = 0;
    this.emergencyPulseLeft = 0;
    this.benchElapsed = 0;
    this.benchPulse = 0;
    this.benchPhysics = [];
    this.benchFps = [];
    this.benchDone = false;
    this.lastBenchmark = null;
  }

  async restart(seed = this.options.seed): Promise<void> {
    if (this.physics) {
      this.physics.dispose();
    }
    this.physics = await createAdapter(this.options.engine);
    await this.physics.init();
    addCarriageCollision(this.physics);
    if (this.scene) {
      for (const p of this.passengers) p.view.parent?.remove(p.view);
    }
    this.passengers = [];
    this.spawnPassengers(seed);
  }

  setAccel(held: boolean): void {
    if (this.gameOver) return;
    if (held && this.accelCooldown > 0) return;
    if (!held && this.accelHeld) this.accelCooldown = CONFIG.train.actionCooldown;
    this.accelHeld = held;
  }

  setBrake(held: boolean): void {
    if (this.gameOver) return;
    if (held && this.brakeCooldown > 0) return;
    if (!held && this.brakeHeld) this.brakeCooldown = CONFIG.train.actionCooldown;
    this.brakeHeld = held;
  }

  triggerEmergency(): void {
    if (this.gameOver) return;
    if (this.speed < CONFIG.train.emergencyMinSpeed) return;
    if (this.emergencyCooldown > 0) return;
    this.emergencyPulseLeft = CONFIG.train.emergencyDuration;
    this.emergencyCooldown = CONFIG.train.emergencyCooldown;
    this.anger = Math.min(CONFIG.anger.max, this.anger + CONFIG.anger.perEmergency);
    this.checkGameOver();
  }

  frame(nowMs: number): void {
    const dtRaw = this.lastFrame === 0 ? CONFIG.fixedDt : Math.min(0.05, (nowMs - this.lastFrame) / 1000);
    this.lastFrame = nowMs;
    this.accum += dtRaw;
    let steps = 0;
    while (this.accum >= CONFIG.fixedDt && steps < CONFIG.maxSubSteps) {
      this.fixedUpdate(CONFIG.fixedDt);
      this.accum -= CONFIG.fixedDt;
      steps += 1;
    }
    if (steps === CONFIG.maxSubSteps) this.accum = 0;
    this.render();
    this.sampleFps(dtRaw);
  }

  fixedUpdate(dt: number): void {
    if (!this.physics) return;
    if (!this.gameOver) this.surviveSec += dt;
    this.time += dt;
    this.accelCooldown = Math.max(0, this.accelCooldown - dt);
    this.brakeCooldown = Math.max(0, this.brakeCooldown - dt);
    this.emergencyCooldown = Math.max(0, this.emergencyCooldown - dt);

    if (this.options.benchmark && !this.benchDone) {
      this.runBenchmarkScript(dt);
    } else if (!this.gameOver) {
      this.integrateTrain(dt);
    } else {
      this.trainAccel = 0;
    }

    const aEff = this.passengerInertialAccel();
    this.applyRagdollInertia(aEff, dt);

    const pending: PassengerRuntime[] = [];
    for (const p of this.passengers) {
      const ev = updatePassengerLogic(p, this.physics, dt, aEff, this.time);
      if (ev.enteredRagdoll) pending.push(p);
      if (ev.finishedGetUp) this.settleScore(p);
    }
    this.admitRagdolls(pending, aEff);
    this.physicsMs = this.physics.step(dt);
    this.handleContacts();
    this.brokenGrips += this.physics.consumeBrokenGrips().length;

    const active = this.passengers.filter((p) => p.state === "RAGDOLL").length;
    if (active === 0) {
      this.combo = CONFIG.score.comboStart;
      if (!this.gameOver) this.anger = Math.max(0, this.anger - CONFIG.anger.decayPerSec * dt);
    }
    this.checkGameOver();

    if (this.options.benchmark) {
      this.benchElapsed += dt;
      this.benchPhysics.push(this.physicsMs);
      if (this.benchElapsed + 1e-6 >= CONFIG.bench.duration && !this.benchDone) {
        this.finishBenchmark();
      }
    }
    for (const f of this.floats) f.life -= dt;
    this.floats = this.floats.filter((f) => f.life > 0);
  }

  snapshot(): HudSnapshot {
    const states = countStates(this.passengers);
    return {
      speedKmh: this.speed * 3.6,
      score: this.score,
      combo: this.combo,
      anger: this.anger,
      engine: this.options.engine,
      passengers: this.options.passengers,
      maxRagdoll: this.options.maxRagdoll,
      accelCooldown: this.accelCooldown,
      brakeCooldown: this.brakeCooldown,
      emergencyCooldown: this.emergencyCooldown,
      gameOver: this.gameOver,
      surviveSec: this.surviveSec,
      knockdowns: this.knockdowns,
      maxCombo: this.maxCombo,
      fps: this.averageFps(),
      p1LowFps: this.p1LowFps(),
      physicsMs: this.physicsMs,
      renderMs: this.renderMs,
      animated: states.animated,
      ragdoll: states.ragdoll,
      gettingUp: states.gettingUp,
      brokenGrips: this.brokenGrips,
      floats: this.floats,
    };
  }

  resize(): void {
    if (!this.renderer || !this.camera || !this.options.canvas) return;
    const w = this.options.canvas.clientWidth || window.innerWidth;
    const h = this.options.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  dispose(): void {
    this.physics?.dispose();
    this.renderer?.dispose();
  }

  activeRagdollCount(): number {
    return this.passengers.filter((p) => p.state === "RAGDOLL").length;
  }

  forceAllRagdoll(): void {
    if (!this.physics) return;
    for (const p of this.passengers) {
      if (p.state === "ANIMATED") {
        this.tryAdmit(p, { x: 2.5, y: 1.2, z: 0 }, false);
      }
    }
  }

  private integrateTrain(dt: number): void {
    let a: number = CONFIG.train.coast;
    if (this.emergencyPulseLeft > 0) {
      a = -Math.abs(CONFIG.train.brake) * 1.6;
      this.emergencyPulseLeft -= dt;
    } else if (this.brakeHeld && this.speed > 0) {
      a = CONFIG.train.brake;
    } else if (this.accelHeld) {
      a = CONFIG.train.accel;
    }
    if (this.speed <= 0 && a < 0) a = 0;
    this.speed = clamp(this.speed + a * dt, 0, CONFIG.train.maxSpeed);
    this.trainAccel = a;
  }

  private passengerInertialAccel(): number {
    if (this.emergencyPulseLeft > 0) return CONFIG.train.emergencyPulse;
    if (this.brakeHeld && this.speed > 0) return -CONFIG.train.brake;
    if (this.accelHeld) return -CONFIG.train.accel;
    if (this.speed > 0) return -CONFIG.train.coast;
    return 0;
  }

  private applyRagdollInertia(aEff: number, dt: number): void {
    if (!this.physics) return;
    for (const p of this.passengers) {
      if (p.state !== "RAGDOLL") continue;
      this.physics.applyForce(p.handle, { x: p.spawn.mass * aEff, y: 0, z: 0 });
      void dt;
    }
  }

  private admitRagdolls(pending: PassengerRuntime[], aEff: number): void {
    for (const p of pending) {
      const impulse = { x: aEff * 0.12 * (p.spawn.mass / CONFIG.passenger.defaultMass), y: 0.4, z: 0 };
      this.tryAdmit(p, impulse, true);
    }
  }

  private tryAdmit(p: PassengerRuntime, impulse: Vec3, fromImbalance: boolean): void {
    if (!this.physics) return;
    if (this.activeRagdollCount() >= this.options.maxRagdoll) {
      const victim = this.passengers
        .filter((o) => o.state === "RAGDOLL" && o.downTime > CONFIG.imbalance.earlyGetUpDownTime)
        .sort((a, b) => this.physics!.getPelvisSpeed(a.handle) - this.physics!.getPelvisSpeed(b.handle))[0];
      if (victim) forceGetUp(victim, this.physics);
    }
    if (this.activeRagdollCount() >= this.options.maxRagdoll) {
      p.wobble = 1;
      return;
    }
    const allowGrip = p.stance === "GRIP" && Math.abs(this.passengerInertialAccel()) < CONFIG.imbalance.gripBreakThreshold;
    if (tryEnterRagdoll(p, this.physics, impulse, allowGrip || p.stance === "GRIP")) {
      this.knockdowns += 1;
      this.anger = Math.min(CONFIG.anger.max, this.anger + CONFIG.anger.perRagdoll);
      if (!fromImbalance) {
        this.combo = Math.min(CONFIG.score.comboMax, this.combo + CONFIG.score.comboStep);
        this.maxCombo = Math.max(this.maxCombo, this.combo);
      }
    }
  }

  private handleContacts(): void {
    if (!this.physics) return;
    const contacts = this.physics.getContacts();
    for (const c of contacts) {
      const a = this.passengers.find((p) => p.spawn.id === c.idA);
      const b = this.passengers.find((p) => p.spawn.id === c.idB);
      if (!a || !b) continue;
      this.maybeChain(a, b, c.relativeSpeed);
      this.maybeChain(b, a, c.relativeSpeed);
    }
  }

  private maybeChain(src: PassengerRuntime, dst: PassengerRuntime, rel: number): void {
    if (src.state !== "RAGDOLL") return;
    if (dst.state !== "ANIMATED") return;
    if (dst.stance === "GRIP" && rel >= CONFIG.imbalance.chainGripBreakSpeed) {
      dst.stance = "IDLE";
    }
    if (rel >= CONFIG.imbalance.chainKnockSpeed) {
      this.tryAdmit(dst, { x: Math.sign(this.passengerInertialAccel() || 1) * 1.6, y: 0.8, z: 0 }, false);
    }
  }

  private settleScore(p: PassengerRuntime): void {
    if (!this.physics || p.scored) return;
    const x = this.physics.getPelvisPosition(p.handle).x;
    const dd = Math.abs(x - p.ragdollOriginX);
    p.scored = true;
    if (dd >= CONFIG.score.minDistance) {
      const gained = Math.round(dd * CONFIG.score.distanceScale * this.combo);
      this.score += gained;
      this.floats.push({ text: `+${gained}`, x: 0.5, y: 0.42, life: 0.9 });
    }
  }

  private checkGameOver(): void {
    if (this.anger < CONFIG.anger.max || this.gameOver) return;
    this.gameOver = true;
    this.accelHeld = false;
    this.brakeHeld = false;
    for (const p of this.passengers) this.settleScore(p);
  }

  private runBenchmarkScript(dt: number): void {
    this.speed = CONFIG.bench.startSpeed;
    this.benchPulse += dt;
    if (this.benchPulse >= CONFIG.bench.pulseInterval) {
      this.benchPulse = 0;
      this.emergencyPulseLeft = CONFIG.train.emergencyDuration;
      this.forceAllRagdoll();
    }
    if (this.emergencyPulseLeft > 0) {
      this.emergencyPulseLeft -= dt;
      this.trainAccel = CONFIG.train.brake;
    } else {
      this.trainAccel = 0;
    }
    void dt;
  }

  private finishBenchmark(): void {
    this.benchDone = true;
    const physics = this.benchPhysics;
    const fps = this.benchFps.length ? this.benchFps : this.fpsSamples;
    const result: BenchmarkResult = {
      engine: this.options.engine,
      userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "node",
      tier: this.options.tier,
      totalPassengers: this.options.passengers,
      maxRagdollCap: this.options.maxRagdoll,
      avgFps: average(fps),
      p1LowFps: percentileLow(fps, 0.01),
      avgPhysicsMs: average(physics),
      p95PhysicsMs: percentile(physics, 0.95),
      maxPhysicsMs: physics.length ? Math.max(...physics) : 0,
      nanDetected: this.physics?.scanNonFinite() ?? true,
      brokenGrips: this.brokenGrips,
    };
    this.lastBenchmark = result;
    if (typeof window !== "undefined") {
      (window as unknown as { __P0_BENCHMARK_RESULT__: BenchmarkResult }).__P0_BENCHMARK_RESULT__ = result;
    }
  }

  private render(): void {
    if (!this.renderer || !this.scene || !this.camera) return;
    const t0 = performance.now();
    const targetShake = clamp(-this.trainAccel * 0.03, -CONFIG.camera.shakeMax, CONFIG.camera.shakeMax);
    this.shakeX += (targetShake - this.shakeX) * 0.15;
    if (this.emergencyPulseLeft > 0) this.shakeX = clamp(this.shakeX + CONFIG.camera.emergencyLunge, -CONFIG.camera.shakeMax, CONFIG.camera.shakeMax);
    this.camera.position.set(
      CONFIG.camera.position.x + this.shakeX,
      CONFIG.camera.position.y,
      CONFIG.camera.position.z,
    );
    this.camera.lookAt(CONFIG.camera.lookAt.x, CONFIG.camera.lookAt.y, CONFIG.camera.lookAt.z);
    if (this.carriage) updateTunnelLights(this.carriage.tunnelLights, this.speed, this.time);
    this.renderer.render(this.scene, this.camera);
    this.renderMs = performance.now() - t0;
  }

  private sampleFps(dt: number): void {
    if (dt <= 0) return;
    const fps = 1 / dt;
    this.fpsSamples.push(fps);
    if (this.fpsSamples.length > 300) this.fpsSamples.shift();
    if (this.options.benchmark) this.benchFps.push(fps);
  }

  private averageFps(): number {
    const recent = this.fpsSamples.slice(-60);
    return average(recent);
  }

  private p1LowFps(): number {
    const recent = this.fpsSamples.slice(-300);
    return percentileLow(recent, 0.01);
  }
}

export async function createHeadlessGame(options: Omit<GameOptions, "canvas">): Promise<Game> {
  const game = new Game({ ...options, canvas: null, headless: true });
  game.physics = await createAdapter(options.engine);
  await game.physics.init();
  addCarriageCollision(game.physics);
  game.spawnPassengers(options.seed);
  return game;
}

function average(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[idx] ?? 0;
}

function percentileLow(values: number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(p * sorted.length)));
  return sorted[idx] ?? 0;
}
