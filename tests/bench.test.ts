import { describe, expect, it } from "vitest";
import { CONFIG } from "../src/config";
import { createHeadlessGame } from "../src/game/game";
import { createAdapter } from "../src/physics/PhysicsAdapter";
import type { EngineName } from "../src/types";

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[idx] ?? 0;
}

describe("bench", () => {
  for (const engine of ["rapier", "jolt"] as EngineName[]) {
    it(`${engine}: 20 ragdolls 600 steps records avg/p95`, async () => {
      const adapter = await createAdapter(engine);
      await adapter.init();
      adapter.addStaticBox({ x: 0, y: -0.1, z: 0 }, { x: 8, y: 0.1, z: 3 }, 0.8);
      adapter.addStaticBox({ x: 0, y: 1.15, z: -1.58 }, { x: 7.2, y: 1.15, z: 0.08 }, 0.4);
      adapter.addStaticBox({ x: 0, y: 1.15, z: 1.58 }, { x: 7.2, y: 1.15, z: 0.08 }, 0.4);
      const handles = [];
      for (let i = 0; i < CONFIG.bench.ragdollCount; i++) {
        const x = -6 + (i % 10) * 1.2;
        const z = i < 10 ? -0.4 : 0.4;
        const h = adapter.createPassenger(i, { x, y: 0, z }, 68);
        adapter.activateRagdoll(h, { x: (i % 2 === 0 ? 1 : -1) * 2.2, y: 0.6, z: 0 });
        handles.push(h);
      }
      for (let i = 0; i < 30; i++) adapter.step(CONFIG.fixedDt);
      const samples: number[] = [];
      for (let i = 0; i < CONFIG.bench.steps; i++) {
        samples.push(adapter.step(CONFIG.fixedDt));
      }
      const avg = samples.reduce((a, b) => a + b, 0) / samples.length;
      const p95 = percentile(samples, 0.95);
      const max = Math.max(...samples);
      console.log(
        JSON.stringify({
          engine,
          steps: CONFIG.bench.steps,
          ragdolls: CONFIG.bench.ragdollCount,
          avgPhysicsMs: Number(avg.toFixed(3)),
          p95PhysicsMs: Number(p95.toFixed(3)),
          maxPhysicsMs: Number(max.toFixed(3)),
          nanDetected: adapter.scanNonFinite(),
        }),
      );
      expect(samples).toHaveLength(CONFIG.bench.steps);
      expect(avg).toBeGreaterThan(0);
      expect(p95).toBeGreaterThan(0);
      expect(adapter.scanNonFinite()).toBe(false);
      for (const h of handles) {
        const p = adapter.getPelvisPosition(h);
        expect(Number.isFinite(p.x + p.y + p.z)).toBe(true);
      }
      adapter.dispose();
    });
  }

  for (const engine of ["rapier", "jolt"] as EngineName[]) {
    it(`${engine}: T2 5s benchmark script stays finite`, async () => {
      const spec = CONFIG.tiers[2];
      const game = await createHeadlessGame({
        engine,
        passengers: spec.passengers,
        maxRagdoll: spec.maxRagdoll,
        seed: CONFIG.bench.seed,
        benchmark: true,
        tier: 2,
        debug: false,
      });
      const samples: number[] = [];
      const steps = Math.round(CONFIG.bench.duration / CONFIG.fixedDt);
      for (let i = 0; i < steps; i++) {
        game.fixedUpdate(CONFIG.fixedDt);
        samples.push(game.snapshot().physicsMs);
      }
      const avg = samples.reduce((a, b) => a + b, 0) / samples.length;
      const p95 = percentile(samples, 0.95);
      console.log(
        JSON.stringify({
          engine,
          userAgent: "node-headless",
          tier: 2,
          totalPassengers: spec.passengers,
          maxRagdollCap: spec.maxRagdoll,
          avgFps: 0,
          p1LowFps: 0,
          avgPhysicsMs: Number(avg.toFixed(3)),
          p95PhysicsMs: Number(p95.toFixed(3)),
          maxPhysicsMs: Number(Math.max(...samples).toFixed(3)),
          nanDetected: game.physics?.scanNonFinite() ?? true,
          brokenGrips: game.brokenGrips,
        }),
      );
      expect(game.physics?.scanNonFinite()).toBe(false);
      expect(game.lastBenchmark?.nanDetected ?? false).toBe(false);
      expect(game.lastBenchmark?.engine).toBe(engine);
      game.dispose();
    });
  }
});
