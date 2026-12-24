import initJolt from "jolt-physics/wasm-compat";
import type JoltApi from "jolt-physics/wasm-compat";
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

type JoltModule = typeof JoltApi;

const LAYER_STATIC = 0;
const LAYER_MOVING = 1;
const STATIC_USER = 0;

interface JoltPassenger {
  id: number;
  mass: number;
  feet: Vec3;
  yaw: number;
  ragdoll: boolean;
  capsuleId: number;
  parts: Map<SegmentName, number>;
  constraints: unknown[];
  gripConstraint: unknown | null;
  gripAnchorId: number | null;
  gripAnchorPos: Vec3 | null;
  holdForce: Vec3;
}

export class JoltAdapter implements PhysicsAdapter {
  readonly name = "jolt" as const;
  private Jolt: JoltModule | null = null;
  private jolt: InstanceType<JoltModule["JoltInterface"]> | null = null;
  private keepAlive: unknown[] = [];
  private passengers = new Map<number, JoltPassenger>();
  private bodyOwner = new Map<number, { passengerId: number; part: string }>();
  private contacts: ContactEvent[] = [];
  private pendingContacts: ContactEvent[] = [];
  private broken: BrokenGripEvent[] = [];
  private groupFilter: unknown = null;

  async init(): Promise<void> {
    const Jolt = (await initJolt()) as JoltModule;
    this.Jolt = Jolt;
    const settings = new Jolt.JoltSettings();
    settings.mMaxWorkerThreads = 0;
    settings.mMaxBodies = 4096;
    settings.mMaxBodyPairs = 8192;
    settings.mMaxContactConstraints = 4096;
    const pairFilter = new Jolt.ObjectLayerPairFilterTable(2);
    pairFilter.EnableCollision(LAYER_STATIC, LAYER_MOVING);
    pairFilter.EnableCollision(LAYER_MOVING, LAYER_MOVING);
    const bpTable = new Jolt.BroadPhaseLayerInterfaceTable(2, 2);
    bpTable.MapObjectToBroadPhaseLayer(LAYER_STATIC, new Jolt.BroadPhaseLayer(LAYER_STATIC));
    bpTable.MapObjectToBroadPhaseLayer(LAYER_MOVING, new Jolt.BroadPhaseLayer(LAYER_MOVING));
    const ovb = new Jolt.ObjectVsBroadPhaseLayerFilterTable(bpTable, 2, pairFilter, 2);
    settings.mObjectLayerPairFilter = pairFilter;
    settings.mBroadPhaseLayerInterface = bpTable;
    settings.mObjectVsBroadPhaseLayerFilter = ovb;
    this.keepAlive.push(settings, pairFilter, bpTable, ovb);
    this.jolt = new Jolt.JoltInterface(settings);
    const ps = this.jolt.GetPhysicsSystem();
    ps.SetGravity(new Jolt.Vec3(0, CONFIG.gravityY, 0));
    const groupFilter = new Jolt.GroupFilterTable(SEGMENTS.length);
    for (let i = 0; i < SEGMENTS.length; i++) {
      for (let j = 0; j < SEGMENTS.length; j++) {
        groupFilter.DisableCollision(i, j);
      }
    }
    this.groupFilter = groupFilter;
    this.keepAlive.push(groupFilter);
    const listener = new Jolt.ContactListenerJS();
    listener.OnContactValidate = () => 0;
    listener.OnContactAdded = (body1Ptr: number, body2Ptr: number) => {
      this.recordContact(body1Ptr, body2Ptr);
    };
    listener.OnContactPersisted = (body1Ptr: number, body2Ptr: number) => {
      this.recordContact(body1Ptr, body2Ptr);
    };
    listener.OnContactRemoved = () => {};
    ps.SetContactListener(listener);
    this.keepAlive.push(listener);
  }

  addStaticBox(center: Vec3, halfExtents: Vec3, friction: number): void {
    const Jolt = this.requireJolt();
    const bi = this.bodyInterface();
    const shape = new Jolt.BoxShapeSettings(
      new Jolt.Vec3(halfExtents.x, halfExtents.y, halfExtents.z),
    )
      .Create()
      .Get();
    const settings = new Jolt.BodyCreationSettings(
      shape,
      new Jolt.RVec3(center.x, center.y, center.z),
      new Jolt.Quat(0, 0, 0, 1),
      Jolt.EMotionType_Static,
      LAYER_STATIC,
    );
    settings.mFriction = friction;
    settings.mRestitution = 0.01;
    settings.mUserData = STATIC_USER;
    const body = bi.CreateBody(settings);
    bi.AddBody(body.GetID(), Jolt.EActivation_DontActivate);
    Jolt.destroy(settings);
  }

  createPassenger(id: number, position: Vec3, mass: number): PassengerHandle {
    const capsuleId = this.createCapsule(id, position, 0);
    this.passengers.set(id, {
      id,
      mass,
      feet: { ...position },
      yaw: 0,
      ragdoll: false,
      capsuleId,
      parts: new Map(),
      constraints: [],
      gripConstraint: null,
      gripAnchorId: null,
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
    const Jolt = this.requireJolt();
    const bi = this.bodyInterface();
    const id = this.bodyId(p.capsuleId);
    if (!bi.IsAdded(id)) bi.AddBody(id, Jolt.EActivation_DontActivate);
    const pos = new Jolt.RVec3(
      transform.position.x,
      transform.position.y + capsuleCenterY(),
      transform.position.z,
    );
    const rot = new Jolt.Quat(
      transform.rotation.x,
      transform.rotation.y,
      transform.rotation.z,
      transform.rotation.w,
    );
    bi.SetPositionAndRotation(id, pos, rot, Jolt.EActivation_DontActivate);
    Jolt.destroy(pos);
    Jolt.destroy(rot);
  }

  activateRagdoll(handle: PassengerHandle, impulse: Vec3): void {
    const p = this.requirePassenger(handle);
    if (p.ragdoll) {
      this.applyImpulse(handle, impulse);
      return;
    }
    const Jolt = this.requireJolt();
    const bi = this.bodyInterface();
    bi.RemoveBody(this.bodyId(p.capsuleId));
    p.ragdoll = true;
    const pose = standingTransforms(p.feet, p.yaw);
    SEGMENTS.forEach((seg, index) => {
      const t = pose[seg.name];
      const bodyId = this.createRagdollPart(p, seg, index, t.position, t.rotation);
      p.parts.set(seg.name, bodyId);
    });
    const ps = this.physics();
    for (const joint of JOINTS) {
      const aId = p.parts.get(joint.parent);
      const bId = p.parts.get(joint.child);
      if (aId === undefined || bId === undefined) continue;
      const aPos = this.readPos(aId);
      const bPos = this.readPos(bId);
      const settings = new Jolt.SwingTwistConstraintSettings();
      settings.mSpace = Jolt.EConstraintSpace_WorldSpace;
      const pivot = {
        x: (aPos.x + joint.parentLocal.x + bPos.x + joint.childLocal.x) * 0.5,
        y: (aPos.y + joint.parentLocal.y + bPos.y + joint.childLocal.y) * 0.5,
        z: (aPos.z + joint.parentLocal.z + bPos.z + joint.childLocal.z) * 0.5,
      };
      settings.mPosition1 = new Jolt.RVec3(pivot.x, pivot.y, pivot.z);
      settings.mPosition2 = new Jolt.RVec3(pivot.x, pivot.y, pivot.z);
      settings.mTwistAxis1 = new Jolt.Vec3(0, 1, 0);
      settings.mTwistAxis2 = new Jolt.Vec3(0, 1, 0);
      settings.mPlaneAxis1 = new Jolt.Vec3(1, 0, 0);
      settings.mPlaneAxis2 = new Jolt.Vec3(1, 0, 0);
      settings.mNormalHalfConeAngle = 0.7;
      settings.mPlaneHalfConeAngle = 0.7;
      settings.mTwistMinAngle = -0.5;
      settings.mTwistMaxAngle = 0.5;
      settings.mMaxFrictionTorque = 2.5;
      const constraint = bi.CreateConstraint(settings, this.bodyId(aId), this.bodyId(bId));
      ps.AddConstraint(constraint);
      p.constraints.push(constraint);
      Jolt.destroy(settings);
    }
    this.applyImpulse(handle, impulse);
  }

  attachGrip(handle: PassengerHandle, anchor: Vec3): void {
    const p = this.requirePassenger(handle);
    if (!p.ragdoll) this.activateRagdoll(handle, { x: 0, y: 0, z: 0 });
    this.breakGrip(handle);
    const Jolt = this.requireJolt();
    const bi = this.bodyInterface();
    const shape = new Jolt.SphereShapeSettings(0.03).Create().Get();
    const settings = new Jolt.BodyCreationSettings(
      shape,
      new Jolt.RVec3(anchor.x, anchor.y, anchor.z),
      new Jolt.Quat(0, 0, 0, 1),
      Jolt.EMotionType_Kinematic,
      LAYER_MOVING,
    );
    settings.mUserData = STATIC_USER;
    settings.mIsSensor = true;
    const body = bi.CreateBody(settings);
    bi.AddBody(body.GetID(), Jolt.EActivation_DontActivate);
    const anchorId = body.GetID().GetIndexAndSequenceNumber();
    Jolt.destroy(settings);
    const handId = p.parts.get(GRIP_SEGMENT);
    if (handId === undefined) return;
    const handPos = this.readPos(handId);
    const rest = Math.max(CONFIG.grip.restLength, distVec3(handPos, anchor));
    const cset = new Jolt.DistanceConstraintSettings();
    cset.mSpace = Jolt.EConstraintSpace_WorldSpace;
    cset.mPoint1 = new Jolt.RVec3(handPos.x, handPos.y + 0.12, handPos.z);
    cset.mPoint2 = new Jolt.RVec3(anchor.x, anchor.y, anchor.z);
    cset.mMinDistance = rest;
    cset.mMaxDistance = rest;
    const constraint = bi.CreateConstraint(cset, this.bodyId(handId), this.bodyId(anchorId));
    this.physics().AddConstraint(constraint);
    Jolt.destroy(cset);
    p.gripConstraint = constraint;
    p.gripAnchorId = anchorId;
    p.gripAnchorPos = { ...anchor };
  }

  breakGrip(handle: PassengerHandle): void {
    const p = this.passengers.get(handle.id);
    if (!p) return;
    if (p.gripConstraint) {
      this.physics().RemoveConstraint(p.gripConstraint as never);
      this.broken.push({ passengerId: p.id });
    }
    if (p.gripAnchorId !== null) {
      const bi = this.bodyInterface();
      const id = this.bodyId(p.gripAnchorId);
      if (bi.IsAdded(id)) bi.RemoveBody(id);
      bi.DestroyBody(id);
    }
    p.gripConstraint = null;
    p.gripAnchorId = null;
    p.gripAnchorPos = null;
  }

  step(dt: number): number {
    const jolt = this.requireInterface();
    const bi = this.bodyInterface();
    const Jolt = this.requireJolt();
    this.pendingContacts = [];
    const t0 = nowMs();
    for (const p of this.passengers.values()) {
      if (!p.ragdoll) continue;
      const pelvisId = p.parts.get("pelvis");
      if (pelvisId === undefined) continue;
      if (p.holdForce.x !== 0 || p.holdForce.y !== 0 || p.holdForce.z !== 0) {
        const f = new Jolt.Vec3(p.holdForce.x, p.holdForce.y, p.holdForce.z);
        bi.AddForce(this.bodyId(pelvisId), f, Jolt.EActivation_Activate);
        Jolt.destroy(f);
      }
      for (const id of p.parts.values()) this.clampBody(id);
    }
    jolt.Step(dt, 1);
    this.contacts = dedupeContacts(this.pendingContacts);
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
      for (const seg of SEGMENTS) out[seg.name] = pose[seg.name];
      return out;
    }
    const out = emptyTransforms();
    for (const seg of SEGMENTS) {
      const id = p.parts.get(seg.name);
      if (id === undefined) continue;
      out[seg.name] = this.readTransform(id);
    }
    return out;
  }

  getContacts(): ContactEvent[] {
    return this.contacts;
  }

  dispose(): void {
    const Jolt = this.Jolt;
    if (Jolt && this.jolt) {
      for (const p of this.passengers.values()) {
        this.destroyRagdoll(p);
        this.breakGrip({ id: p.id });
        const bi = this.bodyInterface();
        const id = this.bodyId(p.capsuleId);
        if (bi.IsAdded(id)) bi.RemoveBody(id);
        bi.DestroyBody(id);
      }
      Jolt.destroy(this.jolt);
    }
    this.jolt = null;
    this.Jolt = null;
    this.passengers.clear();
    this.bodyOwner.clear();
    this.keepAlive = [];
    this.contacts = [];
    this.broken = [];
  }

  applyForce(handle: PassengerHandle, force: Vec3): void {
    const p = this.requirePassenger(handle);
    p.holdForce = {
      x: p.holdForce.x + force.x,
      y: p.holdForce.y + force.y,
      z: p.holdForce.z + force.z,
    };
  }

  applyImpulse(handle: PassengerHandle, impulse: Vec3): void {
    const p = this.requirePassenger(handle);
    if (!p.ragdoll) return;
    const Jolt = this.requireJolt();
    const bi = this.bodyInterface();
    const v = new Jolt.Vec3(impulse.x, impulse.y, impulse.z);
    for (const id of p.parts.values()) {
      bi.AddImpulse(this.bodyId(id), v);
    }
    Jolt.destroy(v);
  }

  getPelvisPosition(handle: PassengerHandle): Vec3 {
    const p = this.requirePassenger(handle);
    if (!p.ragdoll) return { x: p.feet.x, y: p.feet.y + 0.92, z: p.feet.z };
    const id = p.parts.get("pelvis");
    if (id === undefined) return { ...p.feet };
    return this.readPos(id);
  }

  getPelvisSpeed(handle: PassengerHandle): number {
    const p = this.requirePassenger(handle);
    if (!p.ragdoll) return 0;
    const id = p.parts.get("pelvis");
    if (id === undefined) return 0;
    const v = this.bodyInterface().GetLinearVelocity(this.bodyId(id));
    return Math.hypot(v.GetX(), v.GetY(), v.GetZ());
  }

  getGripDistance(handle: PassengerHandle): number {
    const p = this.requirePassenger(handle);
    if (!p.gripAnchorPos) return Number.POSITIVE_INFINITY;
    return distVec3(this.getSegmentPosition(handle, GRIP_SEGMENT), p.gripAnchorPos);
  }

  isGripAttached(handle: PassengerHandle): boolean {
    return this.requirePassenger(handle).gripConstraint !== null;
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
    }
    return false;
  }

  setRagdollCollisionEnabled(handle: PassengerHandle, enabled: boolean): void {
    const p = this.requirePassenger(handle);
    if (!p.ragdoll) return;
    const bi = this.bodyInterface();
    const Jolt = this.requireJolt();
    for (const idNum of p.parts.values()) {
      const id = this.bodyId(idNum);
      if (!bi.IsAdded(id)) bi.AddBody(id, Jolt.EActivation_Activate);
      bi.SetIsSensor(id, !enabled);
      if (!enabled) {
        const zero = new Jolt.Vec3(0, 0, 0);
        bi.SetLinearVelocity(id, zero);
        bi.SetAngularVelocity(id, zero);
        Jolt.destroy(zero);
      }
    }
  }

  isRagdollActive(handle: PassengerHandle): boolean {
    return this.requirePassenger(handle).ragdoll;
  }

  getSegmentPosition(handle: PassengerHandle, segment: SegmentName): Vec3 {
    return { ...this.getTransforms(handle)[segment].position };
  }

  private createCapsule(passengerId: number, feet: Vec3, yaw: number): number {
    const Jolt = this.requireJolt();
    const bi = this.bodyInterface();
    const shape = new Jolt.CapsuleShapeSettings(
      capsuleHalfHeight(),
      CONFIG.passenger.capsuleRadius,
    )
      .Create()
      .Get();
    const h = yaw * 0.5;
    const settings = new Jolt.BodyCreationSettings(
      shape,
      new Jolt.RVec3(feet.x, feet.y + capsuleCenterY(), feet.z),
      new Jolt.Quat(0, Math.sin(h), 0, Math.cos(h)),
      Jolt.EMotionType_Kinematic,
      LAYER_MOVING,
    );
    settings.mUserData = passengerId + 1;
    settings.mFriction = CONFIG.passenger.friction;
    const body = bi.CreateBody(settings);
    bi.AddBody(body.GetID(), Jolt.EActivation_DontActivate);
    const id = body.GetID().GetIndexAndSequenceNumber();
    this.bodyOwner.set(id, { passengerId, part: "capsule" });
    Jolt.destroy(settings);
    return id;
  }

  private createRagdollPart(
    p: JoltPassenger,
    seg: SegmentDef,
    index: number,
    position: Vec3,
    rotation: Quat,
  ): number {
    const Jolt = this.requireJolt();
    const bi = this.bodyInterface();
    const shape =
      seg.kind === "sphere"
        ? new Jolt.SphereShapeSettings(seg.radius).Create().Get()
        : new Jolt.CapsuleShapeSettings(seg.halfHeight, seg.radius).Create().Get();
    const settings = new Jolt.BodyCreationSettings(
      shape,
      new Jolt.RVec3(position.x, position.y, position.z),
      new Jolt.Quat(rotation.x, rotation.y, rotation.z, rotation.w),
      Jolt.EMotionType_Dynamic,
      LAYER_MOVING,
    );
    settings.mFriction = CONFIG.passenger.friction;
    settings.mRestitution = CONFIG.passenger.restitution;
    settings.mLinearDamping = CONFIG.passenger.linearDamping;
    settings.mAngularDamping = CONFIG.passenger.angularDamping;
    settings.mAllowSleeping = false;
    settings.mMaxLinearVelocity = CONFIG.passenger.maxLinearVelocity;
    settings.mMaxAngularVelocity = CONFIG.passenger.maxAngularVelocity;
    settings.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia;
    settings.mMassPropertiesOverride.mMass = Math.max(0.4, p.mass * seg.massFrac);
    settings.mUserData = p.id + 1;
    const group = new Jolt.CollisionGroup(
      this.groupFilter as never,
      p.id + 1,
      index,
    );
    settings.mCollisionGroup = group;
    const body = bi.CreateBody(settings);
    bi.AddBody(body.GetID(), Jolt.EActivation_Activate);
    const id = body.GetID().GetIndexAndSequenceNumber();
    this.bodyOwner.set(id, { passengerId: p.id, part: seg.name });
    Jolt.destroy(settings);
    return id;
  }

  private destroyRagdoll(p: JoltPassenger): void {
    if (!this.jolt) return;
    const ps = this.physics();
    const bi = this.bodyInterface();
    for (const c of p.constraints) {
      ps.RemoveConstraint(c as never);
    }
    p.constraints = [];
    for (const idNum of p.parts.values()) {
      const id = this.bodyId(idNum);
      if (bi.IsAdded(id)) bi.RemoveBody(id);
      bi.DestroyBody(id);
      this.bodyOwner.delete(idNum);
    }
    p.parts.clear();
  }

  private clampBody(idNum: number): void {
    const bi = this.bodyInterface();
    const Jolt = this.requireJolt();
    const id = this.bodyId(idNum);
    const v = bi.GetLinearVelocity(id);
    const speed = Math.hypot(v.GetX(), v.GetY(), v.GetZ());
    if (speed > CONFIG.passenger.maxLinearVelocity) {
      const s = CONFIG.passenger.maxLinearVelocity / speed;
      const nv = new Jolt.Vec3(v.GetX() * s, v.GetY() * s, v.GetZ() * s);
      bi.SetLinearVelocity(id, nv);
      Jolt.destroy(nv);
    }
    const w = bi.GetAngularVelocity(id);
    const aspeed = Math.hypot(w.GetX(), w.GetY(), w.GetZ());
    if (aspeed > CONFIG.passenger.maxAngularVelocity) {
      const s = CONFIG.passenger.maxAngularVelocity / aspeed;
      const nw = new Jolt.Vec3(w.GetX() * s, w.GetY() * s, w.GetZ() * s);
      bi.SetAngularVelocity(id, nw);
      Jolt.destroy(nw);
    }
  }

  private updateGrips(): void {
    for (const p of this.passengers.values()) {
      if (!p.gripConstraint || !p.gripAnchorPos) continue;
      const dist = this.getGripDistance({ id: p.id });
      const forceMag = lengthVec3(p.holdForce);
      if (forceMag >= CONFIG.grip.breakForce || dist > CONFIG.grip.breakDistance) {
        this.breakGrip({ id: p.id });
      }
    }
  }

  private recordContact(body1Ptr: number, body2Ptr: number): void {
    const Jolt = this.Jolt;
    if (!Jolt) return;
    const b1 = Jolt.wrapPointer(body1Ptr, Jolt.Body);
    const b2 = Jolt.wrapPointer(body2Ptr, Jolt.Body);
    const idA = Number(b1.GetUserData()) - 1;
    const idB = Number(b2.GetUserData()) - 1;
    if (idA < 0 || idB < 0 || idA === idB) return;
    const v1 = b1.GetLinearVelocity();
    const v2 = b2.GetLinearVelocity();
    this.pendingContacts.push({
      idA,
      idB,
      relativeSpeed: Math.hypot(v1.GetX() - v2.GetX(), v1.GetY() - v2.GetY(), v1.GetZ() - v2.GetZ()),
    });
  }

  private readPos(idNum: number): Vec3 {
    const p = this.bodyInterface().GetPosition(this.bodyId(idNum));
    return { x: p.GetX(), y: p.GetY(), z: p.GetZ() };
  }

  private readTransform(idNum: number): Transform {
    const bi = this.bodyInterface();
    const id = this.bodyId(idNum);
    const p = bi.GetPosition(id);
    const q = bi.GetRotation(id);
    return {
      position: { x: p.GetX(), y: p.GetY(), z: p.GetZ() },
      rotation: { x: q.GetX(), y: q.GetY(), z: q.GetZ(), w: q.GetW() },
    };
  }

  private bodyId(idNum: number) {
    const Jolt = this.requireJolt();
    return new Jolt.BodyID(idNum);
  }

  private bodyInterface() {
    return this.physics().GetBodyInterface();
  }

  private physics() {
    return this.requireInterface().GetPhysicsSystem();
  }

  private requireJolt(): JoltModule {
    if (!this.Jolt) throw new Error("JoltAdapter not initialized");
    return this.Jolt;
  }

  private requireInterface() {
    if (!this.jolt) throw new Error("JoltAdapter not initialized");
    return this.jolt;
  }

  private requirePassenger(handle: PassengerHandle): JoltPassenger {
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

function dedupeContacts(events: ContactEvent[]): ContactEvent[] {
  const map = new Map<string, ContactEvent>();
  for (const e of events) {
    const key = e.idA < e.idB ? `${e.idA}:${e.idB}` : `${e.idB}:${e.idA}`;
    const prev = map.get(key);
    if (!prev || e.relativeSpeed > prev.relativeSpeed) map.set(key, e);
  }
  return [...map.values()];
}
