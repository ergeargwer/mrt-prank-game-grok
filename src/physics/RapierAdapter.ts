import RAPIER from "@dimforge/rapier3d-compat";
import { CONFIG } from "../config";
import type {
  BrokenGripEvent,
  ContactEvent,
  PassengerHandle,
  Quat,
  SegmentName,
  SegmentTransforms,
  Transform,
  Vec3,
} from "../types";
import { distVec3, isFiniteQuat, isFiniteVec3, lengthVec3 } from "../types";
import type { PhysicsAdapter } from "./PhysicsAdapter";
import { emptyTransforms } from "./PhysicsAdapter";
import {
  GRIP_SEGMENT,
  JOINTS,
  SEGMENTS,
  capsuleCenterY,
  capsuleHalfHeight,
  standingTransforms,
  type SegmentDef,
} from "./ragdollSpec";

type BodyKind = "static" | "animated" | "ragdoll" | "anchor";

interface BodyTag {
  passengerId: number;
  kind: BodyKind;
  part: string;
}

interface RapierPassenger {
  id: number;
  mass: number;
  feet: Vec3;
  yaw: number;
  ragdoll: boolean;
  collisionEnabled: boolean;
  capsuleBody: RAPIER.RigidBody;
  capsuleCollider: RAPIER.Collider;
  parts: Map<SegmentName, RAPIER.RigidBody>;
  joints: RAPIER.ImpulseJoint[];
  gripJoint: RAPIER.ImpulseJoint | null;
  gripAnchor: RAPIER.RigidBody | null;
  gripAnchorPos: Vec3 | null;
  holdForce: Vec3;
}

function groups(membership: number, filter: number): number {
  return ((membership & 0xffff) << 16) | (filter & 0xffff);
}

const G_STATIC = 0x0001;
const G_ANIM = 0x0002;
const G_RAG = 0x0004;
const G_ALL = 0xffff;

export class RapierAdapter implements PhysicsAdapter {
  readonly name = "rapier" as const;
  private world: RAPIER.World | null = null;
  private passengers = new Map<number, RapierPassenger>();
  private contacts: ContactEvent[] = [];
  private broken: BrokenGripEvent[] = [];
  private ready = false;

  async init(): Promise<void> {
    await RAPIER.init();
    this.world = new RAPIER.World({ x: 0, y: CONFIG.gravityY, z: 0 });
    this.world.timestep = CONFIG.fixedDt;
    this.ready = true;
  }

  addStaticBox(center: Vec3, halfExtents: Vec3, friction: number): void {
    const world = this.requireWorld();
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(center.x, center.y, center.z),
    );
    body.userData = { passengerId: -1, kind: "static", part: "static" } satisfies BodyTag;
    const collider = world.createCollider(
      RAPIER.ColliderDesc.cuboid(halfExtents.x, halfExtents.y, halfExtents.z)
        .setFriction(friction)
        .setRestitution(0.01)
        .setCollisionGroups(groups(G_STATIC, G_ALL)),
      body,
    );
    collider.setActiveHooks(RAPIER.ActiveHooks.FILTER_CONTACT_PAIRS);
  }

  createPassenger(id: number, position: Vec3, mass: number): PassengerHandle {
    const world = this.requireWorld();
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
        position.x,
        position.y + capsuleCenterY(),
        position.z,
      ),
    );
    body.userData = { passengerId: id, kind: "animated", part: "capsule" } satisfies BodyTag;
    const collider = world.createCollider(
      RAPIER.ColliderDesc.capsule(capsuleHalfHeight(), CONFIG.passenger.capsuleRadius)
        .setFriction(CONFIG.passenger.friction)
        .setCollisionGroups(groups(G_ANIM, G_STATIC | G_ANIM | G_RAG)),
      body,
    );
    collider.setActiveHooks(RAPIER.ActiveHooks.FILTER_CONTACT_PAIRS);
    this.passengers.set(id, {
      id,
      mass,
      feet: { ...position },
      yaw: 0,
      ragdoll: false,
      collisionEnabled: true,
      capsuleBody: body,
      capsuleCollider: collider,
      parts: new Map(),
      joints: [],
      gripJoint: null,
      gripAnchor: null,
      gripAnchorPos: null,
      holdForce: { x: 0, y: 0, z: 0 },
    });
    return { id };
  }

  setAnimated(handle: PassengerHandle, transform: Transform): void {
    const p = this.requirePassenger(handle);
    this.destroyRagdoll(p);
    this.breakGrip(handle);
    p.ragdoll = false;
    p.feet = { ...transform.position };
    p.yaw = yawFromQuat(transform.rotation);
    p.capsuleBody.setEnabled(true);
    p.capsuleBody.setTranslation(
      {
        x: transform.position.x,
        y: transform.position.y + capsuleCenterY(),
        z: transform.position.z,
      },
      true,
    );
    p.capsuleBody.setRotation(transform.rotation, true);
    p.capsuleBody.setNextKinematicTranslation({
      x: transform.position.x,
      y: transform.position.y + capsuleCenterY(),
      z: transform.position.z,
    });
    p.capsuleBody.setNextKinematicRotation(transform.rotation);
  }

  activateRagdoll(handle: PassengerHandle, impulse: Vec3): void {
    const p = this.requirePassenger(handle);
    if (p.ragdoll) {
      this.applyImpulse(handle, impulse);
      return;
    }
    const world = this.requireWorld();
    p.capsuleBody.setEnabled(false);
    p.ragdoll = true;
    const pose = standingTransforms(p.feet, p.yaw);
    for (const seg of SEGMENTS) {
      const t = pose[seg.name];
      const body = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(t.position.x, t.position.y, t.position.z)
          .setRotation(t.rotation)
          .setLinearDamping(CONFIG.passenger.linearDamping)
          .setAngularDamping(CONFIG.passenger.angularDamping)
          .setCanSleep(false),
      );
      body.userData = { passengerId: p.id, kind: "ragdoll", part: seg.name } satisfies BodyTag;
      const collider = world.createCollider(this.colliderFor(seg, p.mass), body);
      collider.setActiveHooks(RAPIER.ActiveHooks.FILTER_CONTACT_PAIRS);
      body.enableCcd(true);
      p.parts.set(seg.name, body);
    }
    for (const joint of JOINTS) {
      const a = p.parts.get(joint.parent);
      const b = p.parts.get(joint.child);
      if (!a || !b) continue;
      const data = RAPIER.JointData.spherical(joint.parentLocal, joint.childLocal);
      const created = world.createImpulseJoint(data, a, b, true);
      created.setContactsEnabled(false);
      p.joints.push(created);
    }
    this.applyImpulse(handle, impulse);
  }

  attachGrip(handle: PassengerHandle, anchor: Vec3): void {
    const p = this.requirePassenger(handle);
    if (!p.ragdoll) {
      this.activateRagdoll(handle, { x: 0, y: 0, z: 0 });
    }
    this.breakGrip(handle);
    const world = this.requireWorld();
    const hand = p.parts.get(GRIP_SEGMENT);
    if (!hand) return;
    const anchorBody = world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(anchor.x, anchor.y, anchor.z),
    );
    anchorBody.userData = { passengerId: p.id, kind: "anchor", part: "anchor" } satisfies BodyTag;
    world.createCollider(
      RAPIER.ColliderDesc.ball(0.03).setCollisionGroups(groups(0, 0)).setSensor(true),
      anchorBody,
    );
    const data = RAPIER.JointData.spherical({ x: 0, y: 0.12, z: 0 }, { x: 0, y: 0, z: 0 });
    p.gripJoint = world.createImpulseJoint(data, hand, anchorBody, true);
    p.gripAnchor = anchorBody;
    p.gripAnchorPos = { ...anchor };
  }

  breakGrip(handle: PassengerHandle): void {
    const p = this.passengers.get(handle.id);
    if (!p) return;
    const world = this.world;
    if (p.gripJoint && world) {
      world.removeImpulseJoint(p.gripJoint, true);
      this.broken.push({ passengerId: p.id });
    }
    if (p.gripAnchor && world) {
      world.removeRigidBody(p.gripAnchor);
    }
    p.gripJoint = null;
    p.gripAnchor = null;
    p.gripAnchorPos = null;
  }

  step(dt: number): number {
    const world = this.requireWorld();
    world.timestep = dt;
    const t0 = nowMs();
    for (const p of this.passengers.values()) {
      if (!p.ragdoll) continue;
      const pelvis = p.parts.get("pelvis");
      if (!pelvis) continue;
      if (p.holdForce.x !== 0 || p.holdForce.y !== 0 || p.holdForce.z !== 0) {
        pelvis.addForce(p.holdForce, true);
      }
      this.clampBody(pelvis);
      for (const body of p.parts.values()) this.clampBody(body);
    }
    world.step(undefined, {
      filterContactPair: (_c1, _c2, b1, b2) => {
        const body1 = world.bodies.get(b1);
        const body2 = world.bodies.get(b2);
        const t1 = body1?.userData as BodyTag | undefined;
        const t2 = body2?.userData as BodyTag | undefined;
        if (
          t1 &&
          t2 &&
          t1.passengerId >= 0 &&
          t1.passengerId === t2.passengerId &&
          t1.kind === "ragdoll" &&
          t2.kind === "ragdoll"
        ) {
          return null;
        }
        return RAPIER.SolverFlags.COMPUTE_IMPULSE;
      },
      filterIntersectionPair: () => true,
    });
    this.collectContacts();
    this.updateGrips();
    for (const p of this.passengers.values()) {
      p.holdForce = { x: 0, y: 0, z: 0 };
    }
    return nowMs() - t0;
  }

  getTransforms(handle: PassengerHandle): SegmentTransforms {
    const p = this.requirePassenger(handle);
    if (!p.ragdoll) {
      const pose = standingTransforms(p.feet, p.yaw);
      const out = emptyTransforms();
      for (const seg of SEGMENTS) {
        out[seg.name] = pose[seg.name];
      }
      return out;
    }
    const out = emptyTransforms();
    for (const seg of SEGMENTS) {
      const body = p.parts.get(seg.name);
      if (!body) continue;
      const pos = body.translation();
      const rot = body.rotation();
      out[seg.name] = {
        position: { x: pos.x, y: pos.y, z: pos.z },
        rotation: { x: rot.x, y: rot.y, z: rot.z, w: rot.w },
      };
    }
    return out;
  }

  getContacts(): ContactEvent[] {
    return this.contacts;
  }

  dispose(): void {
    if (this.world) {
      this.world.free();
    }
    this.world = null;
    this.passengers.clear();
    this.contacts = [];
    this.broken = [];
    this.ready = false;
  }

  applyForce(handle: PassengerHandle, force: Vec3): void {
    const p = this.requirePassenger(handle);
    p.holdForce = { x: p.holdForce.x + force.x, y: p.holdForce.y + force.y, z: p.holdForce.z + force.z };
  }

  applyImpulse(handle: PassengerHandle, impulse: Vec3): void {
    const p = this.requirePassenger(handle);
    if (!p.ragdoll) return;
    for (const body of p.parts.values()) {
      body.applyImpulse(impulse, true);
    }
  }

  getPelvisPosition(handle: PassengerHandle): Vec3 {
    const p = this.requirePassenger(handle);
    if (!p.ragdoll) {
      return { x: p.feet.x, y: p.feet.y + 0.92, z: p.feet.z };
    }
    const pelvis = p.parts.get("pelvis");
    if (!pelvis) return { ...p.feet };
    const t = pelvis.translation();
    return { x: t.x, y: t.y, z: t.z };
  }

  getPelvisSpeed(handle: PassengerHandle): number {
    const p = this.requirePassenger(handle);
    if (!p.ragdoll) return 0;
    const pelvis = p.parts.get("pelvis");
    if (!pelvis) return 0;
    const v = pelvis.linvel();
    return Math.hypot(v.x, v.y, v.z);
  }

  getGripDistance(handle: PassengerHandle): number {
    const p = this.requirePassenger(handle);
    if (!p.gripAnchorPos) return Number.POSITIVE_INFINITY;
    const hand = this.getSegmentPosition(handle, GRIP_SEGMENT);
    return distVec3(hand, p.gripAnchorPos);
  }

  isGripAttached(handle: PassengerHandle): boolean {
    return this.requirePassenger(handle).gripJoint !== null;
  }

  consumeBrokenGrips(): BrokenGripEvent[] {
    const out = this.broken;
    this.broken = [];
    return out;
  }

  scanNonFinite(): boolean {
    for (const p of this.passengers.values()) {
      const transforms = this.getTransforms({ id: p.id });
      for (const seg of SEGMENTS) {
        const t = transforms[seg.name];
        if (!isFiniteVec3(t.position) || !isFiniteQuat(t.rotation)) return true;
      }
      if (p.ragdoll) {
        for (const body of p.parts.values()) {
          const v = body.linvel();
          if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z)) return true;
        }
      }
    }
    return false;
  }

  setRagdollCollisionEnabled(handle: PassengerHandle, enabled: boolean): void {
    const p = this.requirePassenger(handle);
    p.collisionEnabled = enabled;
    if (!p.ragdoll) return;
    for (const body of p.parts.values()) {
      body.setEnabled(enabled);
    }
  }

  isRagdollActive(handle: PassengerHandle): boolean {
    return this.requirePassenger(handle).ragdoll;
  }

  getSegmentPosition(handle: PassengerHandle, segment: SegmentName): Vec3 {
    const t = this.getTransforms(handle)[segment];
    return { ...t.position };
  }

  private colliderFor(seg: SegmentDef, mass: number): RAPIER.ColliderDesc {
    const desc =
      seg.kind === "sphere"
        ? RAPIER.ColliderDesc.ball(seg.radius)
        : RAPIER.ColliderDesc.capsule(seg.halfHeight, seg.radius);
    return desc
      .setMass(Math.max(0.4, mass * seg.massFrac))
      .setFriction(CONFIG.passenger.friction)
      .setRestitution(CONFIG.passenger.restitution)
      .setCollisionGroups(groups(G_RAG, G_STATIC | G_ANIM | G_RAG));
  }

  private destroyRagdoll(p: RapierPassenger): void {
    const world = this.world;
    if (!world) return;
    for (const joint of p.joints) {
      world.removeImpulseJoint(joint, true);
    }
    p.joints = [];
    for (const body of p.parts.values()) {
      world.removeRigidBody(body);
    }
    p.parts.clear();
  }

  private clampBody(body: RAPIER.RigidBody): void {
    const v = body.linvel();
    const speed = Math.hypot(v.x, v.y, v.z);
    if (speed > CONFIG.passenger.maxLinearVelocity) {
      const s = CONFIG.passenger.maxLinearVelocity / speed;
      body.setLinvel({ x: v.x * s, y: v.y * s, z: v.z * s }, true);
    }
    const w = body.angvel();
    const aspeed = Math.hypot(w.x, w.y, w.z);
    if (aspeed > CONFIG.passenger.maxAngularVelocity) {
      const s = CONFIG.passenger.maxAngularVelocity / aspeed;
      body.setAngvel({ x: w.x * s, y: w.y * s, z: w.z * s }, true);
    }
  }

  private collectContacts(): void {
    const world = this.requireWorld();
    const seen = new Set<string>();
    const events: ContactEvent[] = [];
    for (const p of this.passengers.values()) {
      const colliders: RAPIER.Collider[] = [];
      if (!p.ragdoll) colliders.push(p.capsuleCollider);
      else {
        for (const name of ["pelvis", "torso"] as const) {
          const body = p.parts.get(name);
          if (body && body.numColliders() > 0) colliders.push(body.collider(0));
        }
      }
      for (const collider of colliders) {
        world.contactPairsWith(collider, (other) => {
          const parent = other.parent();
          const selfParent = collider.parent();
          if (!parent || !selfParent) return;
          const a = selfParent.userData as BodyTag | undefined;
          const b = parent.userData as BodyTag | undefined;
          if (!a || !b) return;
          if (a.passengerId < 0 || b.passengerId < 0) return;
          if (a.passengerId === b.passengerId) return;
          const key =
            a.passengerId < b.passengerId
              ? `${a.passengerId}:${b.passengerId}`
              : `${b.passengerId}:${a.passengerId}`;
          if (seen.has(key)) return;
          seen.add(key);
          const va = selfParent.linvel();
          const vb = parent.linvel();
          events.push({
            idA: a.passengerId,
            idB: b.passengerId,
            relativeSpeed: Math.hypot(va.x - vb.x, va.y - vb.y, va.z - vb.z),
          });
        });
      }
    }
    this.contacts = events;
  }

  private updateGrips(): void {
    for (const p of this.passengers.values()) {
      if (!p.gripJoint || !p.gripAnchorPos) continue;
      const dist = this.getGripDistance({ id: p.id });
      const forceMag = lengthVec3(p.holdForce);
      if (forceMag >= CONFIG.grip.breakForce || dist > CONFIG.grip.breakDistance) {
        this.breakGrip({ id: p.id });
      }
    }
  }

  private requireWorld(): RAPIER.World {
    if (!this.world || !this.ready) throw new Error("RapierAdapter not initialized");
    return this.world;
  }

  private requirePassenger(handle: PassengerHandle): RapierPassenger {
    const p = this.passengers.get(handle.id);
    if (!p) throw new Error(`Unknown passenger ${handle.id}`);
    return p;
  }
}

function yawFromQuat(q: Quat): number {
  return Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.z * q.z));
}

function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}
