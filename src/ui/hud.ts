import { CONFIG } from "../config";
import type { Game, HudSnapshot } from "../game/game";
import type { EngineName } from "../types";

export interface HudHandles {
  root: HTMLElement;
  sync(game: Game): void;
}

export function mountHud(
  root: HTMLElement,
  game: Game,
  onEngine: (engine: EngineName) => void,
  onPassengers: (count: number) => void,
  onReset: () => void,
): HudHandles {
  root.innerHTML = `
    <div class="topbar">
      <div class="stat">車速 <b id="hud-speed">0</b> km/h</div>
      <div class="stat">分數 <b id="hud-score">0</b></div>
      <div class="stat">連段 <b id="hud-combo">1.00x</b></div>
      <div class="anger-wrap">
        <span>怒氣</span>
        <div class="anger-bar"><div id="hud-anger" class="anger-fill"></div></div>
      </div>
    </div>
    <div class="toolbar">
      <label>引擎
        <select id="hud-engine">
          <option value="rapier">Rapier</option>
          <option value="jolt">Jolt</option>
        </select>
      </label>
      <label>乘客
        <select id="hud-passengers">
          <option value="12">12</option>
          <option value="18">18</option>
          <option value="24">24</option>
        </select>
      </label>
      <button id="hud-reset" type="button">重置</button>
      <button id="hud-telem-toggle" type="button">遙測</button>
      <button id="hud-copy" type="button">複製 JSON</button>
      <button id="hud-download" type="button">下載 JSON</button>
    </div>
    <div id="hud-telem" class="telem hidden">
      <pre id="hud-telem-body"></pre>
    </div>
    <div class="controls">
      <button id="btn-accel" class="ctrl" type="button">加速</button>
      <button id="btn-brake" class="ctrl" type="button">減速</button>
      <button id="btn-estop" class="ctrl danger" type="button">緊急停止</button>
    </div>
    <div id="hud-floats" class="floats"></div>
    <div id="hud-over" class="overlay hidden">
      <div class="panel">
        <h2>怒氣爆表</h2>
        <p>總分 <b id="over-score">0</b></p>
        <p>最高倍率 <b id="over-combo">1.00x</b></p>
        <p>擊倒人次 <b id="over-kd">0</b></p>
        <p>存活秒數 <b id="over-time">0</b></p>
        <button id="over-again" type="button">再玩一次</button>
      </div>
    </div>
  `;

  const engineSel = root.querySelector("#hud-engine") as HTMLSelectElement;
  const passSel = root.querySelector("#hud-passengers") as HTMLSelectElement;
  engineSel.value = game.options.engine;
  passSel.value = String(game.options.passengers);

  engineSel.addEventListener("change", () => onEngine(engineSel.value as EngineName));
  passSel.addEventListener("change", () => onPassengers(Number(passSel.value)));
  root.querySelector("#hud-reset")?.addEventListener("click", onReset);
  root.querySelector("#over-again")?.addEventListener("click", onReset);
  root.querySelector("#hud-telem-toggle")?.addEventListener("click", () => {
    root.querySelector("#hud-telem")?.classList.toggle("hidden");
  });
  root.querySelector("#hud-copy")?.addEventListener("click", async () => {
    const json = JSON.stringify(game.lastBenchmark ?? snapshotBench(game), null, 2);
    await navigator.clipboard.writeText(json);
  });
  root.querySelector("#hud-download")?.addEventListener("click", () => {
    const json = JSON.stringify(game.lastBenchmark ?? snapshotBench(game), null, 2);
    const blob = new Blob([json], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `p0-benchmark-${game.options.engine}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  });

  bindHold(root.querySelector("#btn-accel") as HTMLButtonElement, (held) => game.setAccel(held));
  bindHold(root.querySelector("#btn-brake") as HTMLButtonElement, (held) => game.setBrake(held));
  root.querySelector("#btn-estop")?.addEventListener("pointerdown", (ev) => {
    ev.preventDefault();
    game.triggerEmergency();
  });

  window.addEventListener("keydown", (ev) => {
    if (ev.repeat) return;
    if (ev.code === "KeyD" || ev.code === "ArrowRight") game.setAccel(true);
    if (ev.code === "KeyA" || ev.code === "ArrowLeft") game.setBrake(true);
    if (ev.code === "Space") {
      ev.preventDefault();
      game.triggerEmergency();
    }
  });
  window.addEventListener("keyup", (ev) => {
    if (ev.code === "KeyD" || ev.code === "ArrowRight") game.setAccel(false);
    if (ev.code === "KeyA" || ev.code === "ArrowLeft") game.setBrake(false);
  });

  return {
    root,
    sync(g: Game) {
      renderHud(root, g.snapshot(), g);
    },
  };
}

function bindHold(btn: HTMLButtonElement, setHeld: (held: boolean) => void): void {
  const down = (ev: PointerEvent) => {
    ev.preventDefault();
    btn.setPointerCapture(ev.pointerId);
    setHeld(true);
  };
  const up = () => setHeld(false);
  btn.addEventListener("pointerdown", down);
  btn.addEventListener("pointerup", up);
  btn.addEventListener("pointercancel", up);
  btn.addEventListener("pointerleave", up);
}

function renderHud(root: HTMLElement, snap: HudSnapshot, game: Game): void {
  setText(root, "#hud-speed", snap.speedKmh.toFixed(0));
  setText(root, "#hud-score", String(snap.score));
  setText(root, "#hud-combo", `${snap.combo.toFixed(2)}x`);
  const anger = root.querySelector("#hud-anger") as HTMLElement | null;
  if (anger) {
    anger.style.width = `${snap.anger}%`;
    anger.classList.toggle("flash", snap.anger > CONFIG.anger.flashThreshold);
  }
  const accel = root.querySelector("#btn-accel") as HTMLButtonElement | null;
  const brake = root.querySelector("#btn-brake") as HTMLButtonElement | null;
  const estop = root.querySelector("#btn-estop") as HTMLButtonElement | null;
  if (accel) accel.textContent = snap.accelCooldown > 0 ? `加速 ${snap.accelCooldown.toFixed(1)}s` : "加速";
  if (brake) brake.textContent = snap.brakeCooldown > 0 ? `減速 ${snap.brakeCooldown.toFixed(1)}s` : "減速";
  if (estop) {
    estop.textContent = snap.emergencyCooldown > 0 ? `緊急停止 ${snap.emergencyCooldown.toFixed(1)}s` : "緊急停止";
    estop.disabled = snap.gameOver || snap.emergencyCooldown > 0 || snap.speedKmh / 3.6 < CONFIG.train.emergencyMinSpeed;
  }
  const telem = root.querySelector("#hud-telem-body");
  if (telem) {
    telem.textContent = [
      `engine: ${snap.engine}`,
      `FPS: ${snap.fps.toFixed(1)}  1%low: ${snap.p1LowFps.toFixed(1)}`,
      `Physics Step: ${snap.physicsMs.toFixed(2)} ms`,
      `Render: ${snap.renderMs.toFixed(2)} ms`,
      `ANIMATED ${snap.animated}  RAGDOLL ${snap.ragdoll}  GETTING_UP ${snap.gettingUp}`,
      `Broken Grips: ${snap.brokenGrips}`,
      `maxRagdoll: ${snap.maxRagdoll}  passengers: ${snap.passengers}`,
    ].join("\n");
  }
  const floats = root.querySelector("#hud-floats");
  if (floats) {
    floats.innerHTML = snap.floats.map((f) => `<div class="float">${f.text}</div>`).join("");
  }
  const over = root.querySelector("#hud-over");
  if (over) {
    over.classList.toggle("hidden", !snap.gameOver);
    setText(root, "#over-score", String(snap.score));
    setText(root, "#over-combo", `${snap.maxCombo.toFixed(2)}x`);
    setText(root, "#over-kd", String(snap.knockdowns));
    setText(root, "#over-time", snap.surviveSec.toFixed(1));
  }
  void game;
}

function setText(root: HTMLElement, sel: string, value: string): void {
  const el = root.querySelector(sel);
  if (el) el.textContent = value;
}

function snapshotBench(game: Game) {
  const snap = game.snapshot();
  return {
    engine: snap.engine,
    userAgent: navigator.userAgent,
    tier: game.options.tier,
    totalPassengers: snap.passengers,
    maxRagdollCap: snap.maxRagdoll,
    avgFps: snap.fps,
    p1LowFps: snap.p1LowFps,
    avgPhysicsMs: snap.physicsMs,
    p95PhysicsMs: snap.physicsMs,
    maxPhysicsMs: snap.physicsMs,
    nanDetected: game.physics?.scanNonFinite() ?? false,
    brokenGrips: snap.brokenGrips,
  };
}
