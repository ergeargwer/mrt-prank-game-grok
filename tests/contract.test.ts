import { describe, expect, it } from "vitest";
import { CONFIG } from "../src/config";
import { createAdapter } from "../src/physics/PhysicsAdapter";
import type { EngineName } from "../src/types";

const ENGINES: EngineName[] = ["rapier", "jolt"];

async function withEngine(engine: EngineName) {
  const adapter = await createAdapter(engine);
  await adapter.init();
  adapter.addStaticBox({ x: 0, y: -0.1, z: 0 }, { x: 8, y: 0.1, z: 4 }, 0.8);
  return adapter;
}

describe("physics contract", () => {
  for (const engine of ENGINES) {
    it(`${engine}: gravity drop and 120 steps stay finite`, async () => {
      const adapter = await withEngine(engine);
      const handle = adapter.createPassenger(1, { x: 0, y: 1.4, z: 0 }, 70);
      adapter.activateRagdoll(handle, { x: 0, y: 0, z: 0 });
      const y0 = adapter.getPelvisPosition(handle).y;
      for (let i = 0; i < 30; i++) adapter.step(CONFIG.fixedDt);
      const y1 = adapter.getPelvisPosition(handle).y;
      expect(y1).toBeLessThan(y0 - 0.05);
      for (let i = 0; i < 90; i++) adapter.step(CONFIG.fixedDt);
      expect(adapter.scanNonFinite()).toBe(false);
      const p = adapter.getPelvisPosition(handle);
      expect(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)).toBe(true);
      adapter.dispose();
    });

    it(`${engine}: breakable grip holds under low force and breaks under high force`, async () => {
      const adapter = await withEngine(engine);
      const handle = adapter.createPassenger(2, { x: 0, y: 0, z: 0 }, 70);
      adapter.activateRagdoll(handle, { x: 0, y: 0, z: 0 });
      for (let i = 0; i < 10; i++) adapter.step(CONFIG.fixedDt);
      const hand = adapter.getSegmentPosition(handle, "lowerArmR");
      const anchor = { x: hand.x, y: hand.y + 0.05, z: hand.z };
      adapter.attachGrip(handle, anchor);
      const rest = adapter.getGripDistance(handle);
      for (let i = 0; i < 45; i++) {
        adapter.applyForce(handle, { x: 40, y: 0, z: 0 });
        adapter.step(CONFIG.fixedDt);
      }
      expect(adapter.isGripAttached(handle)).toBe(true);
      expect(Math.abs(adapter.getGripDistance(handle) - rest)).toBeLessThan(0.15);
      const origin = adapter.getPelvisPosition(handle);
      for (let i = 0; i < 40; i++) {
        adapter.applyForce(handle, { x: 2400, y: 0, z: 0 });
        adapter.step(CONFIG.fixedDt);
      }
      expect(adapter.isGripAttached(handle)).toBe(false);
      const after = adapter.getPelvisPosition(handle);
      const moved = Math.hypot(after.x - origin.x, after.y - origin.y, after.z - origin.z);
      const gripDist = adapter.getGripDistance(handle);
      expect(moved > 0.8 || gripDist > 0.8).toBe(true);
      expect(adapter.consumeBrokenGrips().length).toBeGreaterThan(0);
      adapter.dispose();
    });
  }
});
