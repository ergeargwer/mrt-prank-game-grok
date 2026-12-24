import { CONFIG } from "./config";
import { Game } from "./game/game";
import type { EngineName } from "./types";
import { mountHud } from "./ui/hud";

function parseParams(): {
  engine: EngineName;
  passengers: number;
  maxRagdoll: number;
  benchmark: boolean;
  tier: 1 | 2 | 3;
  debug: boolean;
} {
  const q = new URLSearchParams(window.location.search);
  const engine = q.get("engine") === "jolt" ? "jolt" : "rapier";
  const tierRaw = Number(q.get("tier") ?? "2");
  const tier = (tierRaw === 1 || tierRaw === 3 ? tierRaw : 2) as 1 | 2 | 3;
  const benchmark = q.get("benchmark") === "1";
  const tierSpec = CONFIG.tiers[tier];
  const passengersRaw = Number(q.get("passengers") ?? (benchmark ? tierSpec.passengers : CONFIG.defaults.passengers));
  const passengers = passengersRaw === 12 || passengersRaw === 24 ? passengersRaw : 18;
  const maxRaw = Number(q.get("maxRagdoll") ?? (benchmark ? tierSpec.maxRagdoll : CONFIG.defaults.maxRagdoll));
  const maxRagdoll = Math.max(CONFIG.ragdollCap.min, Math.min(CONFIG.ragdollCap.max, maxRaw || CONFIG.defaults.maxRagdoll));
  return {
    engine,
    passengers: benchmark ? tierSpec.passengers : passengers,
    maxRagdoll: benchmark ? tierSpec.maxRagdoll : maxRagdoll,
    benchmark,
    tier,
    debug: q.get("debug") === "1",
  };
}

async function boot(): Promise<void> {
  const canvas = document.getElementById("view") as HTMLCanvasElement;
  const hudRoot = document.getElementById("hud-root") as HTMLElement;
  const params = parseParams();
  let game = await startGame(canvas, params);
  let hud = mountHud(
    hudRoot,
    game,
    (engine) => {
      void reload({ ...params, engine });
    },
    (count) => {
      void reload({ ...params, passengers: count });
    },
    () => {
      void game.restart();
    },
  );

  async function reload(next: typeof params): Promise<void> {
    game.dispose();
    const url = new URL(window.location.href);
    url.searchParams.set("engine", next.engine);
    url.searchParams.set("passengers", String(next.passengers));
    window.history.replaceState({}, "", url);
    game = await startGame(canvas, next);
    hud = mountHud(
      hudRoot,
      game,
      (engine) => {
        void reload({ ...next, engine });
      },
      (count) => {
        void reload({ ...next, passengers: count });
      },
      () => {
        void game.restart();
      },
    );
  }

  const loop = (now: number) => {
    game.frame(now);
    hud.sync(game);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  window.addEventListener("resize", () => game.resize());
}

async function startGame(
  canvas: HTMLCanvasElement,
  params: ReturnType<typeof parseParams>,
): Promise<Game> {
  const game = new Game({
    engine: params.engine,
    passengers: params.passengers,
    maxRagdoll: params.maxRagdoll,
    seed: params.benchmark ? CONFIG.bench.seed : Date.now() % 100000,
    benchmark: params.benchmark,
    tier: params.tier,
    debug: params.debug,
    canvas,
  });
  await game.init();
  return game;
}

void boot();
