import type {
  BrokenGripEvent,
  ContactEvent,
  EngineName,
  PassengerHandle,
  SegmentName,
  SegmentTransforms,
  Transform,
  Vec3,
} from "../types";

export interface PhysicsAdapter {
  readonly name: EngineName;
  init(): Promise<void>;
  addStaticBox(center: Vec3, halfExtents: Vec3, friction: number): void;
  createPassenger(id: number, position: Vec3, mass: number): PassengerHandle;
  setAnimated(handle: PassengerHandle, transform: Transform): void;
  activateRagdoll(handle: PassengerHandle, impulse: Vec3): void;
  attachGrip(handle: PassengerHandle, anchor: Vec3): void;
  breakGrip(handle: PassengerHandle): void;
  step(dt: number): number;
  getTransforms(handle: PassengerHandle): SegmentTransforms;
  getContacts(): ContactEvent[];
  dispose(): void;

  applyForce(handle: PassengerHandle, force: Vec3): void;
  applyImpulse(handle: PassengerHandle, impulse: Vec3): void;
  getPelvisPosition(handle: PassengerHandle): Vec3;
  getPelvisSpeed(handle: PassengerHandle): number;
  getGripDistance(handle: PassengerHandle): number;
  isGripAttached(handle: PassengerHandle): boolean;
  consumeBrokenGrips(): BrokenGripEvent[];
  scanNonFinite(): boolean;
  setRagdollCollisionEnabled(handle: PassengerHandle, enabled: boolean): void;
  isRagdollActive(handle: PassengerHandle): boolean;
  getSegmentPosition(handle: PassengerHandle, segment: SegmentName): Vec3;
}

export async function createAdapter(engine: EngineName): Promise<PhysicsAdapter> {
  if (engine === "jolt") {
    const { JoltAdapter } = await import("./JoltAdapter");
    return new JoltAdapter();
  }
  const { RapierAdapter } = await import("./RapierAdapter");
  return new RapierAdapter();
}

export function emptyTransforms(): SegmentTransforms {
  const identity = {
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
  };
  return {
    pelvis: { ...identity, position: { ...identity.position }, rotation: { ...identity.rotation } },
    torso: { ...identity, position: { ...identity.position }, rotation: { ...identity.rotation } },
    head: { ...identity, position: { ...identity.position }, rotation: { ...identity.rotation } },
    upperArmL: { ...identity, position: { ...identity.position }, rotation: { ...identity.rotation } },
    lowerArmL: { ...identity, position: { ...identity.position }, rotation: { ...identity.rotation } },
    upperArmR: { ...identity, position: { ...identity.position }, rotation: { ...identity.rotation } },
    lowerArmR: { ...identity, position: { ...identity.position }, rotation: { ...identity.rotation } },
    thighL: { ...identity, position: { ...identity.position }, rotation: { ...identity.rotation } },
    calfL: { ...identity, position: { ...identity.position }, rotation: { ...identity.rotation } },
    thighR: { ...identity, position: { ...identity.position }, rotation: { ...identity.rotation } },
    calfR: { ...identity, position: { ...identity.position }, rotation: { ...identity.rotation } },
  };
}
