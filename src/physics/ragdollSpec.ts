import { CONFIG } from "../config";
import type { SegmentName, Vec3 } from "../types";

export interface SegmentDef {
  name: SegmentName;
  kind: "capsule" | "sphere";
  radius: number;
  halfHeight: number;
  localPos: Vec3;
  massFrac: number;
}

export interface JointDef {
  parent: SegmentName;
  child: SegmentName;
  parentLocal: Vec3;
  childLocal: Vec3;
}

export const SEGMENT_NAMES: SegmentName[] = [
  "pelvis",
  "torso",
  "head",
  "upperArmL",
  "lowerArmL",
  "upperArmR",
  "lowerArmR",
  "thighL",
  "calfL",
  "thighR",
  "calfR",
];

export const SEGMENTS: SegmentDef[] = [
  { name: "pelvis", kind: "capsule", radius: 0.11, halfHeight: 0.08, localPos: { x: 0, y: 0.92, z: 0 }, massFrac: 0.18 },
  { name: "torso", kind: "capsule", radius: 0.13, halfHeight: 0.12, localPos: { x: 0, y: 1.22, z: 0 }, massFrac: 0.28 },
  { name: "head", kind: "sphere", radius: 0.12, halfHeight: 0, localPos: { x: 0, y: 1.58, z: 0 }, massFrac: 0.08 },
  { name: "upperArmL", kind: "capsule", radius: 0.05, halfHeight: 0.1, localPos: { x: -0.24, y: 1.3, z: 0 }, massFrac: 0.04 },
  { name: "lowerArmL", kind: "capsule", radius: 0.045, halfHeight: 0.1, localPos: { x: -0.28, y: 1.04, z: 0 }, massFrac: 0.03 },
  { name: "upperArmR", kind: "capsule", radius: 0.05, halfHeight: 0.1, localPos: { x: 0.24, y: 1.3, z: 0 }, massFrac: 0.04 },
  { name: "lowerArmR", kind: "capsule", radius: 0.045, halfHeight: 0.1, localPos: { x: 0.28, y: 1.04, z: 0 }, massFrac: 0.03 },
  { name: "thighL", kind: "capsule", radius: 0.07, halfHeight: 0.14, localPos: { x: -0.1, y: 0.58, z: 0 }, massFrac: 0.1 },
  { name: "calfL", kind: "capsule", radius: 0.055, halfHeight: 0.14, localPos: { x: -0.1, y: 0.24, z: 0 }, massFrac: 0.06 },
  { name: "thighR", kind: "capsule", radius: 0.07, halfHeight: 0.14, localPos: { x: 0.1, y: 0.58, z: 0 }, massFrac: 0.1 },
  { name: "calfR", kind: "capsule", radius: 0.055, halfHeight: 0.14, localPos: { x: 0.1, y: 0.24, z: 0 }, massFrac: 0.06 },
];

export const JOINTS: JointDef[] = [
  { parent: "pelvis", child: "torso", parentLocal: { x: 0, y: 0.12, z: 0 }, childLocal: { x: 0, y: -0.16, z: 0 } },
  { parent: "torso", child: "head", parentLocal: { x: 0, y: 0.2, z: 0 }, childLocal: { x: 0, y: -0.12, z: 0 } },
  { parent: "torso", child: "upperArmL", parentLocal: { x: -0.16, y: 0.14, z: 0 }, childLocal: { x: 0.08, y: 0.1, z: 0 } },
  { parent: "upperArmL", child: "lowerArmL", parentLocal: { x: 0, y: -0.14, z: 0 }, childLocal: { x: 0, y: 0.14, z: 0 } },
  { parent: "torso", child: "upperArmR", parentLocal: { x: 0.16, y: 0.14, z: 0 }, childLocal: { x: -0.08, y: 0.1, z: 0 } },
  { parent: "upperArmR", child: "lowerArmR", parentLocal: { x: 0, y: -0.14, z: 0 }, childLocal: { x: 0, y: 0.14, z: 0 } },
  { parent: "pelvis", child: "thighL", parentLocal: { x: -0.1, y: -0.1, z: 0 }, childLocal: { x: 0, y: 0.18, z: 0 } },
  { parent: "thighL", child: "calfL", parentLocal: { x: 0, y: -0.18, z: 0 }, childLocal: { x: 0, y: 0.18, z: 0 } },
  { parent: "pelvis", child: "thighR", parentLocal: { x: 0.1, y: -0.1, z: 0 }, childLocal: { x: 0, y: 0.18, z: 0 } },
  { parent: "thighR", child: "calfR", parentLocal: { x: 0, y: -0.18, z: 0 }, childLocal: { x: 0, y: 0.18, z: 0 } },
];

export const GRIP_SEGMENT: SegmentName = "lowerArmR";

export function capsuleHalfHeight(): number {
  const { capsuleHeight, capsuleRadius } = CONFIG.passenger;
  return Math.max(0.05, capsuleHeight * 0.5 - capsuleRadius);
}

export function capsuleCenterY(): number {
  return CONFIG.passenger.capsuleHeight * 0.5;
}

export function standingTransforms(feet: Vec3, yaw: number): Record<SegmentName, { position: Vec3; rotation: { x: number; y: number; z: number; w: number } }> {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const h = yaw * 0.5;
  const rot = { x: 0, y: Math.sin(h), z: 0, w: Math.cos(h) };
  const out = {} as Record<SegmentName, { position: Vec3; rotation: { x: number; y: number; z: number; w: number } }>;
  for (const seg of SEGMENTS) {
    const lp = seg.localPos;
    out[seg.name] = {
      position: {
        x: feet.x + lp.x * c + lp.z * s,
        y: feet.y + lp.y,
        z: feet.z - lp.x * s + lp.z * c,
      },
      rotation: rot,
    };
  }
  return out;
}
