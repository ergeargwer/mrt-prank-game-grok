import { describe, expect, it } from "vitest";
import { CONFIG } from "../src/config";
import { createHeadlessGame } from "../src/game/game";
import type { EngineName } from "../src/types";

const ENGINES: EngineName[] = ["rapier", "jolt"];

describe("game rules", () => {
  for (const engine of ENGINES) {
    it(`${engine}: caps simultaneous ragdolls and keeps bodies in bounds`, async () => {
      const game = await createHeadlessGame({
        engine,
        passengers: 18,
        maxRagdoll: 8,
        seed: 42,
        benchmark: false,
        tier: 2,
        debug: false,
      });
      game.forceAllRagdoll();
      for (let i = 0; i < 30; i++) game.fixedUpdate(CONFIG.fixedDt);
      expect(game.activeRagdollCount()).toBeLessThanOrEqual(8);
      expect(game.activeRagdollCount()).toBeGreaterThan(0);
      for (const p of game.passengers) {
        const pos = game.physics!.getPelvisPosition(p.handle);
        expect(Math.abs(pos.x)).toBeLessThanOrEqual(7.5);
        expect(pos.y).toBeGreaterThanOrEqual(-0.5);
        expect(pos.y).toBeLessThanOrEqual(3);
        expect(Math.abs(pos.z)).toBeLessThanOrEqual(2);
      }
      game.dispose();
    });

    it(`${engine}: runs the full passenger state cycle`, async () => {
      const game = await createHeadlessGame({
        engine,
        passengers: 12,
        maxRagdoll: 16,
        seed: 7,
        benchmark: false,
        tier: 1,
        debug: false,
      });
      const p = game.passengers[0];
      if (!p || !game.physics) throw new Error("missing passenger");
      expect(p.state).toBe("ANIMATED");
      game.physics.activateRagdoll(p.handle, { x: 1.5, y: 0.5, z: 0 });
      p.state = "RAGDOLL";
      p.ragdollOriginX = game.physics.getPelvisPosition(p.handle).x;
      let sawGetUp = false;
      let sawAnimated = false;
      for (let i = 0; i < 60 * 8; i++) {
        game.fixedUpdate(CONFIG.fixedDt);
        const state = game.passengers[0]?.state;
        if (state === "GETTING_UP") sawGetUp = true;
        if (sawGetUp && state === "ANIMATED") {
          sawAnimated = true;
          break;
        }
      }
      expect(sawGetUp).toBe(true);
      expect(sawAnimated).toBe(true);
      game.dispose();
    });

    it(`${engine}: scores travel distance and ends at anger 100`, async () => {
      const game = await createHeadlessGame({
        engine,
        passengers: 12,
        maxRagdoll: 16,
        seed: 42,
        benchmark: false,
        tier: 1,
        debug: false,
      });
      const p = game.passengers[0];
      if (!p || !game.physics) throw new Error("missing passenger");
      game.physics.activateRagdoll(p.handle, { x: 6, y: 0.4, z: 0 });
      p.state = "RAGDOLL";
      p.ragdollOriginX = game.physics.getPelvisPosition(p.handle).x;
      p.scored = false;
      for (let i = 0; i < 120; i++) {
        game.physics.applyForce(p.handle, { x: 180, y: 0, z: 0 });
        game.fixedUpdate(CONFIG.fixedDt);
      }
      const dx = Math.abs(game.physics.getPelvisPosition(p.handle).x - p.ragdollOriginX);
      expect(dx).toBeGreaterThanOrEqual(CONFIG.score.minDistance);
      p.state = "GETTING_UP";
      p.getUpT = 0.99;
      const scoreBefore = game.score;
      game.fixedUpdate(CONFIG.fixedDt);
      expect(game.score).toBeGreaterThan(scoreBefore);

      game.combo = 1;
      game.forceAllRagdoll();
      expect(game.maxCombo).toBeGreaterThanOrEqual(1);
      expect(game.combo).toBeGreaterThanOrEqual(1);

      game.anger = 100;
      game.fixedUpdate(CONFIG.fixedDt);
      expect(game.gameOver).toBe(true);
      game.setAccel(true);
      expect(game.accelHeld).toBe(false);
      game.dispose();
    });
  }
});
