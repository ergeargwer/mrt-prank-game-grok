import * as THREE from "three";
import { CONFIG, ringAnchors, stanceDelayRange, stanceThreshold } from "../config";
import type { PhysicsAdapter } from "../physics/PhysicsAdapter";
import { SEGMENTS } from "../physics/ragdollSpec";
import type { PassengerHandle, PassengerState, Stance, Vec3 } from "../types";
import { clamp, distVec3, lerp, mulberry32, yawQuat } from "../types";

export interface PassengerSpawn {
  id: number;
  stance: Stance;
  feet: Vec3;
  yaw: number;
  mass: number;
  height: number;
  girth: number;
  shirt: number;
  pants: number;
  skin: number;
  delay: number;
  anchor: Vec3 | null;
}

export interface PassengerRuntime {
  spawn: PassengerSpawn;
  handle: PassengerHandle;
  state: PassengerState;
  stance: Stance;
  imbalanceTimer: number;
  downTime: number;
  slowTime: number;
  getUpT: number;
  ragdollOriginX: number;
  scored: boolean;
  wobble: number;
  view: THREE.Group;
  segments: Map<string, THREE.Object3D>;
}

const SHIRTS = [0xc94c4c, 0x3d6cb3, 0x3f8f5a, 0xd4a017, 0x6b4c9a, 0xcf6d2f, 0x2f2f2f, 0xe8e8e8];
const PANTS = [0x2b3340, 0x3d4a3a, 0x4a3b32, 0x1f2a44, 0x555555];
const SKINS = [0xf1c7a8, 0xd9a07a, 0xb97a56, 0x8d5a3c, 0xf6d7c3];

export function generateSpawns(count: number, seed: number): PassengerSpawn[] {
  const rng = mulberry32(seed);
  const anchors = ringAnchors();
  const spawns: PassengerSpawn[] = [];
  const usedX: number[] = [];
  for (let i = 0; i < count; i++) {
    const roll = rng();
    let stance: Stance = "IDLE";
    if (roll < CONFIG.passenger.stanceGrip) stance = "GRIP";
    else if (roll < CONFIG.passenger.stanceGrip + CONFIG.passenger.stancePhone) stance = "PHONE";
    let x = CONFIG.carriage.minX + 1.1 + rng() * (CONFIG.carriage.length - 2.2);
    for (let tries = 0; tries < 12; tries++) {
      if (usedX.every((ux) => Math.abs(ux - x) > 0.42)) break;
      x = CONFIG.carriage.minX + 1.1 + rng() * (CONFIG.carriage.length - 2.2);
    }
    usedX.push(x);
    const z = -0.35 + rng() * 0.7;
    const yaw = (rng() - 0.5) * 0.8;
    const delayRange = stanceDelayRange(stance);
    const delay = delayRange.min + rng() * (delayRange.max - delayRange.min);
    let anchor: Vec3 | null = null;
    if (stance === "GRIP") {
      let best = anchors[0] ?? { x, y: CONFIG.carriage.topBarY, z: CONFIG.carriage.topBarZ };
      let bestD = Number.POSITIVE_INFINITY;
      for (const a of anchors) {
        const d = Math.hypot(a.x - x, a.z - z);
        if (d < bestD) {
          bestD = d;
          best = a;
        }
      }
      if (bestD <= CONFIG.passenger.gripAnchorRadius + 0.4) {
        x = best.x + (rng() - 0.5) * 0.2;
        anchor = { x: best.x, y: best.y - 0.18, z: best.z };
      } else {
        stance = "IDLE";
      }
    }
    spawns.push({
      id: i,
      stance,
      feet: { x, y: 0, z },
      yaw,
      mass: CONFIG.passenger.massMin + rng() * (CONFIG.passenger.massMax - CONFIG.passenger.massMin),
      height: CONFIG.passenger.heightMin + rng() * (CONFIG.passenger.heightMax - CONFIG.passenger.heightMin),
      girth: 0.9 + rng() * 0.25,
      shirt: SHIRTS[Math.floor(rng() * SHIRTS.length)] ?? 0x3d6cb3,
      pants: PANTS[Math.floor(rng() * PANTS.length)] ?? 0x2b3340,
      skin: SKINS[Math.floor(rng() * SKINS.length)] ?? 0xf1c7a8,
      delay,
      anchor,
    });
  }
  return spawns;
}

export function createPassengerView(spawn: PassengerSpawn): {
  group: THREE.Group;
  segments: Map<string, THREE.Object3D>;
} {
  const group = new THREE.Group();
  const segments = new Map<string, THREE.Object3D>();
  const scale = spawn.height / CONFIG.passenger.capsuleHeight;
  const shirt = new THREE.MeshStandardMaterial({ color: spawn.shirt, roughness: 0.7 });
  const pants = new THREE.MeshStandardMaterial({ color: spawn.pants, roughness: 0.75 });
  const skin = new THREE.MeshStandardMaterial({ color: spawn.skin, roughness: 0.65 });

  const addCapsule = (name: string, radius: number, length: number, mat: THREE.Material) => {
    const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(radius * spawn.girth, length, 4, 8), mat);
    mesh.name = name;
    group.add(mesh);
    segments.set(name, mesh);
  };

  addCapsule("pelvis", 0.11, 0.16, pants);
  addCapsule("torso", 0.13, 0.24, shirt);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.12 * spawn.girth, 12, 10), skin);
  head.name = "head";
  group.add(head);
  segments.set("head", head);
  addCapsule("upperArmL", 0.05, 0.2, shirt);
  addCapsule("lowerArmL", 0.045, 0.2, skin);
  addCapsule("upperArmR", 0.05, 0.2, shirt);
  addCapsule("lowerArmR", 0.045, 0.2, skin);
  addCapsule("thighL", 0.07, 0.28, pants);
  addCapsule("calfL", 0.055, 0.28, pants);
  addCapsule("thighR", 0.07, 0.28, pants);
  addCapsule("calfR", 0.055, 0.28, pants);

  group.scale.setScalar(scale);
  group.userData.passengerId = spawn.id;
  return { group, segments };
}

export function spawnPassenger(
  physics: PhysicsAdapter,
  spawn: PassengerSpawn,
  scene: THREE.Scene,
): PassengerRuntime {
  const handle = physics.createPassenger(spawn.id, spawn.feet, spawn.mass);
  physics.setAnimated(handle, { position: spawn.feet, rotation: yawQuat(spawn.yaw) });
  const view = createPassengerView(spawn);
  scene.add(view.group);
  const runtime: PassengerRuntime = {
    spawn,
    handle,
    state: "ANIMATED",
    stance: spawn.stance,
    imbalanceTimer: 0,
    downTime: 0,
    slowTime: 0,
    getUpT: 0,
    ragdollOriginX: spawn.feet.x,
    scored: false,
    wobble: 0,
    view: view.group,
    segments: view.segments,
  };
  syncPassengerView(runtime, physics, 0);
  return runtime;
}

export function tryEnterRagdoll(
  p: PassengerRuntime,
  physics: PhysicsAdapter,
  impulse: Vec3,
  allowGrip: boolean,
): boolean {
  if (p.state !== "ANIMATED") return false;
  physics.activateRagdoll(p.handle, impulse);
  if (allowGrip && p.stance === "GRIP" && p.spawn.anchor) {
    physics.attachGrip(p.handle, p.spawn.anchor);
  }
  p.state = "RAGDOLL";
  p.downTime = 0;
  p.slowTime = 0;
  p.scored = false;
  p.ragdollOriginX = physics.getPelvisPosition(p.handle).x;
  return true;
}

export function updatePassengerLogic(
  p: PassengerRuntime,
  physics: PhysicsAdapter,
  dt: number,
  aEff: number,
  time: number,
): { enteredRagdoll: boolean; startedGetUp: boolean; finishedGetUp: boolean } {
  const result = { enteredRagdoll: false, startedGetUp: false, finishedGetUp: false };
  if (p.state === "ANIMATED") {
    const threshold = stanceThreshold(p.stance);
    if (Math.abs(aEff) >= threshold) {
      p.imbalanceTimer += dt;
      p.wobble = Math.min(1, p.imbalanceTimer / Math.max(0.05, p.spawn.delay));
      if (p.imbalanceTimer >= p.spawn.delay) {
        result.enteredRagdoll = true;
      }
    } else {
      p.imbalanceTimer = Math.max(0, p.imbalanceTimer - dt * 1.5);
      p.wobble = Math.max(0, p.wobble - dt * 2);
    }
    physics.setAnimated(p.handle, {
      position: p.spawn.feet,
      rotation: yawQuat(p.spawn.yaw),
    });
  } else if (p.state === "RAGDOLL") {
    p.downTime += dt;
    const speed = physics.getPelvisSpeed(p.handle);
    if (speed < CONFIG.imbalance.getUpSpeed) p.slowTime += dt;
    else p.slowTime = 0;
    if (p.slowTime >= CONFIG.imbalance.getUpHold) {
      p.state = "GETTING_UP";
      p.getUpT = 0;
      physics.setRagdollCollisionEnabled(p.handle, false);
      result.startedGetUp = true;
    }
    if (p.stance === "GRIP" && physics.isGripAttached(p.handle) && Math.abs(aEff) >= CONFIG.imbalance.gripBreakThreshold) {
      physics.breakGrip(p.handle);
    }
  } else if (p.state === "GETTING_UP") {
    p.getUpT += dt / CONFIG.imbalance.getUpDuration;
    if (p.getUpT >= 1) {
      const pelvis = physics.getPelvisPosition(p.handle);
      p.spawn.feet = {
        x: clamp(pelvis.x, CONFIG.carriage.minX + 0.4, CONFIG.carriage.maxX - 0.4),
        y: 0,
        z: clamp(pelvis.z, CONFIG.carriage.minZ + 0.35, CONFIG.carriage.maxZ - 0.35),
      };
      if (p.stance === "GRIP" && p.spawn.anchor) {
        if (distVec3(p.spawn.feet, { x: p.spawn.anchor.x, y: 0, z: p.spawn.anchor.z }) > CONFIG.passenger.gripDemoteDistance) {
          p.stance = "IDLE";
        }
      }
      physics.setRagdollCollisionEnabled(p.handle, true);
      physics.setAnimated(p.handle, { position: p.spawn.feet, rotation: yawQuat(p.spawn.yaw) });
      p.state = "ANIMATED";
      p.imbalanceTimer = 0;
      p.wobble = 0;
      result.finishedGetUp = true;
    }
  }
  syncPassengerView(p, physics, time);
  return result;
}

export function forceGetUp(p: PassengerRuntime, physics: PhysicsAdapter): void {
  if (p.state !== "RAGDOLL") return;
  p.state = "GETTING_UP";
  p.getUpT = 0;
  physics.setRagdollCollisionEnabled(p.handle, false);
}

export function syncPassengerView(p: PassengerRuntime, physics: PhysicsAdapter, time: number): void {
  const transforms = physics.getTransforms(p.handle);
  const scale = p.spawn.height / CONFIG.passenger.capsuleHeight;
  if (p.state === "ANIMATED") {
    const lean = clamp(p.wobble * CONFIG.imbalance.wobbleAmp * 4, -0.35, 0.35);
    const sway = Math.sin(time * 2.2 + p.spawn.id) * 0.03;
    p.view.position.set(p.spawn.feet.x, p.spawn.feet.y, p.spawn.feet.z);
    p.view.rotation.set(lean, p.spawn.yaw, sway);
    applyStandingPose(p, time);
    p.view.scale.setScalar(scale);
    return;
  }
  p.view.position.set(0, 0, 0);
  p.view.rotation.set(0, 0, 0);
  p.view.scale.setScalar(scale);
  if (p.state === "GETTING_UP") {
    const t = clamp(p.getUpT, 0, 1);
    const stand = physics.getTransforms(p.handle);
    for (const seg of SEGMENTS) {
      const obj = p.segments.get(seg.name);
      const rag = transforms[seg.name];
      const target = stand[seg.name];
      if (!obj) continue;
      obj.position.set(
        lerp(rag.position.x, p.spawn.feet.x + target.position.x - p.spawn.feet.x, t) / scale,
        lerp(rag.position.y, target.position.y, t) / scale,
        lerp(rag.position.z, p.spawn.feet.z + target.position.z - p.spawn.feet.z, t) / scale,
      );
      obj.quaternion.set(rag.rotation.x, rag.rotation.y, rag.rotation.z, rag.rotation.w);
    }
    return;
  }
  for (const seg of SEGMENTS) {
    const obj = p.segments.get(seg.name);
    const tr = transforms[seg.name];
    if (!obj) continue;
    obj.position.set(tr.position.x / scale, tr.position.y / scale, tr.position.z / scale);
    obj.quaternion.set(tr.rotation.x, tr.rotation.y, tr.rotation.z, tr.rotation.w);
  }
}

function applyStandingPose(p: PassengerRuntime, time: number): void {
  const pose = {
    pelvis: { x: 0, y: 0.92, z: 0 },
    torso: { x: 0, y: 1.22, z: 0 },
    head: { x: 0, y: 1.58, z: 0 },
    upperArmL: { x: -0.24, y: 1.3, z: 0 },
    lowerArmL: { x: -0.28, y: 1.04, z: 0 },
    upperArmR: { x: 0.24, y: 1.3, z: 0 },
    lowerArmR: { x: 0.28, y: 1.04, z: 0 },
    thighL: { x: -0.1, y: 0.58, z: 0 },
    calfL: { x: -0.1, y: 0.24, z: 0 },
    thighR: { x: 0.1, y: 0.58, z: 0 },
    calfR: { x: 0.1, y: 0.24, z: 0 },
  };
  if (p.stance === "GRIP") {
    pose.upperArmL = { x: -0.18, y: 1.55, z: 0.04 };
    pose.lowerArmL = { x: -0.12, y: 1.78, z: 0.06 };
    pose.upperArmR = { x: 0.18, y: 1.55, z: 0.04 };
    pose.lowerArmR = { x: 0.12, y: 1.78, z: 0.06 };
  } else if (p.stance === "PHONE") {
    pose.upperArmL = { x: -0.16, y: 1.22, z: 0.16 };
    pose.lowerArmL = { x: -0.1, y: 1.12, z: 0.28 };
    pose.upperArmR = { x: 0.16, y: 1.22, z: 0.16 };
    pose.lowerArmR = { x: 0.1, y: 1.12, z: 0.28 };
    pose.head = { x: 0, y: 1.54, z: 0.04 };
  } else {
    const sway = Math.sin(time * 1.6 + p.spawn.id) * 0.03;
    pose.lowerArmL.z = sway;
    pose.lowerArmR.z = -sway;
  }
  for (const [name, pos] of Object.entries(pose)) {
    const obj = p.segments.get(name);
    if (!obj) continue;
    obj.position.set(pos.x, pos.y, pos.z);
    obj.quaternion.identity();
  }
}

export function countStates(passengers: PassengerRuntime[]): {
  animated: number;
  ragdoll: number;
  gettingUp: number;
} {
  let animated = 0;
  let ragdoll = 0;
  let gettingUp = 0;
  for (const p of passengers) {
    if (p.state === "ANIMATED") animated += 1;
    else if (p.state === "RAGDOLL") ragdoll += 1;
    else gettingUp += 1;
  }
  return { animated, ragdoll, gettingUp };
}
