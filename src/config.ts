import type { EngineName, Stance } from "./types";

export const CONFIG = {
  gravityY: -9.81,
  fixedDt: 1 / 60,
  maxSubSteps: 2,

  carriage: {
    length: 14,
    height: 2.3,
    depth: 3,
    minX: -7,
    maxX: 7,
    minZ: -1.5,
    maxZ: 1.5,
    floorColor: 0x3a3d40,
    wallColor: 0xd8dde2,
    seatColor: 0x1b5e91,
    poleColor: 0xc0c6cc,
    seatZ: -1.25,
    seatHeight: 0.45,
    seatDepth: 0.5,
    poleRadius: 0.03,
    poleCount: 5,
    poleSpacing: 2.5,
    topBarY: 1.95,
    topBarZ: 0.55,
    ringSpacing: 0.7,
    wallThickness: 0.08,
    floorFriction: 0.85,
    wallFriction: 0.4,
    seatFriction: 0.7,
    poleFriction: 0.35,
  },

  camera: {
    fov: 42,
    position: { x: 0, y: 1.7, z: 7.8 },
    lookAt: { x: 0, y: 1.1, z: 0 },
    shakeMax: 0.25,
    shakeStiffness: 8,
    emergencyLunge: 0.18,
  },

  passenger: {
    defaultCount: 18,
    counts: [12, 18, 24] as const,
    capsuleHeight: 1.7,
    capsuleRadius: 0.24,
    defaultMass: 68,
    massMin: 52,
    massMax: 92,
    heightMin: 1.52,
    heightMax: 1.86,
    stanceGrip: 0.35,
    stancePhone: 0.35,
    stanceIdle: 0.3,
    gripAnchorRadius: 0.55,
    gripDemoteDistance: 0.65,
    linearDamping: 0.15,
    angularDamping: 0.45,
    maxLinearVelocity: 14,
    maxAngularVelocity: 18,
    friction: 0.55,
    restitution: 0.02,
  },

  imbalance: {
    phoneThreshold: 3.5,
    idleThreshold: 5.2,
    gripRagdollThreshold: 5.5,
    gripBreakThreshold: 9.5,
    phoneDelayMin: 0.1,
    phoneDelayMax: 0.25,
    idleDelayMin: 0.05,
    idleDelayMax: 0.2,
    gripDelayMin: 0.04,
    gripDelayMax: 0.12,
    chainKnockSpeed: 1.8,
    chainGripBreakSpeed: 3.5,
    getUpSpeed: 0.35,
    getUpHold: 1.0,
    getUpDuration: 0.8,
    earlyGetUpDownTime: 1.2,
    wobbleAmp: 0.12,
  },

  ragdollCap: {
    defaultMax: 16,
    min: 8,
    max: 24,
  },

  train: {
    maxSpeed: 22,
    accel: 4.5,
    brake: -4.8,
    coast: -0.4,
    emergencyPulse: 11.5,
    emergencyDuration: 0.65,
    emergencyCooldown: 4.0,
    emergencyMinSpeed: 5,
    actionCooldown: 1.2,
  },

  score: {
    minDistance: 0.6,
    distanceScale: 100,
    comboStep: 0.25,
    comboStart: 1.0,
    comboMax: 5.0,
  },

  anger: {
    perRagdoll: 3,
    perEmergency: 8,
    decayPerSec: 2,
    max: 100,
    flashThreshold: 75,
  },

  grip: {
    restLength: 0.02,
    breakForce: 420,
    holdErrorMax: 0.15,
    breakDistance: 0.8,
    springStiffness: 1800,
    springDamping: 80,
  },

  bench: {
    seed: 42,
    duration: 5.0,
    steps: 600,
    ragdollCount: 20,
    pulseInterval: 0.45,
    startSpeed: 20,
  },

  tiers: {
    1: { passengers: 12, maxRagdoll: 8 },
    2: { passengers: 18, maxRagdoll: 16 },
    3: { passengers: 24, maxRagdoll: 16 },
  } as Record<1 | 2 | 3, { passengers: number; maxRagdoll: number }>,

  hud: {
    buttonMinW: 96,
    buttonMinH: 64,
  },

  defaults: {
    engine: "rapier" as EngineName,
    passengers: 18,
    maxRagdoll: 16,
  },
} as const;

export function stanceThreshold(stance: Stance): number {
  if (stance === "PHONE") return CONFIG.imbalance.phoneThreshold;
  if (stance === "IDLE") return CONFIG.imbalance.idleThreshold;
  return CONFIG.imbalance.gripRagdollThreshold;
}

export function stanceDelayRange(stance: Stance): { min: number; max: number } {
  if (stance === "PHONE") {
    return { min: CONFIG.imbalance.phoneDelayMin, max: CONFIG.imbalance.phoneDelayMax };
  }
  if (stance === "IDLE") {
    return { min: CONFIG.imbalance.idleDelayMin, max: CONFIG.imbalance.idleDelayMax };
  }
  return { min: CONFIG.imbalance.gripDelayMin, max: CONFIG.imbalance.gripDelayMax };
}

export function poleXs(): number[] {
  const xs: number[] = [];
  const start = -((CONFIG.carriage.poleCount - 1) * CONFIG.carriage.poleSpacing) / 2;
  for (let i = 0; i < CONFIG.carriage.poleCount; i++) {
    xs.push(start + i * CONFIG.carriage.poleSpacing);
  }
  return xs;
}

export function ringAnchors(): { x: number; y: number; z: number }[] {
  const anchors: { x: number; y: number; z: number }[] = [];
  const { minX, maxX, ringSpacing, topBarY, topBarZ } = CONFIG.carriage;
  for (const z of [-topBarZ, topBarZ]) {
    for (let x = minX + ringSpacing; x <= maxX - ringSpacing + 1e-6; x += ringSpacing) {
      anchors.push({ x, y: topBarY, z });
    }
  }
  return anchors;
}
