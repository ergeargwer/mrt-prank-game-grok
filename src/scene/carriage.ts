import * as THREE from "three";
import { CONFIG, poleXs, ringAnchors } from "../config";
import type { PhysicsAdapter } from "../physics/PhysicsAdapter";

export interface CarriageVisual {
  group: THREE.Group;
  tunnelLights: THREE.Mesh[];
  adLights: THREE.Mesh[];
}

export function addCarriageCollision(physics: PhysicsAdapter): void {
  const c = CONFIG.carriage;
  const hx = c.length * 0.5;
  const hz = c.depth * 0.5;
  const hy = c.height * 0.5;
  const t = c.wallThickness;

  physics.addStaticBox({ x: 0, y: -t, z: 0 }, { x: hx + t, y: t, z: hz + t }, c.floorFriction);
  physics.addStaticBox({ x: 0, y: c.height + t, z: 0 }, { x: hx + t, y: t, z: hz + t }, c.wallFriction);
  physics.addStaticBox({ x: 0, y: hy, z: c.minZ - t }, { x: hx + t, y: hy, z: t }, c.wallFriction);
  physics.addStaticBox({ x: 0, y: hy, z: c.maxZ + t }, { x: hx + t, y: hy, z: t }, c.wallFriction);
  physics.addStaticBox({ x: c.minX - t, y: hy, z: 0 }, { x: t, y: hy, z: hz + t }, c.wallFriction);
  physics.addStaticBox({ x: c.maxX + t, y: hy, z: 0 }, { x: t, y: hy, z: hz + t }, c.wallFriction);

  physics.addStaticBox(
    { x: 0, y: c.seatHeight * 0.5, z: c.seatZ },
    { x: hx - 0.4, y: c.seatHeight * 0.5, z: c.seatDepth * 0.5 },
    c.seatFriction,
  );

  for (const x of poleXs()) {
    physics.addStaticBox(
      { x, y: hy, z: 0 },
      { x: c.poleRadius, y: hy, z: c.poleRadius },
      c.poleFriction,
    );
  }
}

export function createCarriageVisual(): CarriageVisual {
  const c = CONFIG.carriage;
  const group = new THREE.Group();
  const hx = c.length * 0.5;
  const hz = c.depth * 0.5;

  const floor = new THREE.Mesh(
    new THREE.BoxGeometry(c.length, 0.06, c.depth),
    new THREE.MeshStandardMaterial({ color: c.floorColor, roughness: 0.9 }),
  );
  floor.position.set(0, -0.03, 0);
  group.add(floor);

  const wallMat = new THREE.MeshStandardMaterial({ color: c.wallColor, roughness: 0.7 });
  const back = new THREE.Mesh(new THREE.BoxGeometry(c.length, c.height, 0.06), wallMat);
  back.position.set(0, c.height * 0.5, c.minZ);
  group.add(back);

  const front = new THREE.Mesh(
    new THREE.BoxGeometry(c.length, c.height, 0.04),
    new THREE.MeshStandardMaterial({
      color: 0xb9d4ea,
      transparent: true,
      opacity: 0.18,
      roughness: 0.1,
      metalness: 0.1,
      side: THREE.DoubleSide,
    }),
  );
  front.position.set(0, c.height * 0.5, c.maxZ);
  group.add(front);

  const endMat = wallMat;
  for (const x of [c.minX, c.maxX]) {
    const end = new THREE.Mesh(new THREE.BoxGeometry(0.06, c.height, c.depth), endMat);
    end.position.set(x, c.height * 0.5, 0);
    group.add(end);
  }

  const ceiling = new THREE.Mesh(
    new THREE.BoxGeometry(c.length, 0.05, c.depth),
    new THREE.MeshStandardMaterial({ color: 0xe8edf1, roughness: 0.6 }),
  );
  ceiling.position.set(0, c.height, 0);
  group.add(ceiling);

  const seat = new THREE.Mesh(
    new THREE.BoxGeometry(c.length - 0.8, c.seatHeight, c.seatDepth),
    new THREE.MeshStandardMaterial({ color: c.seatColor, roughness: 0.55 }),
  );
  seat.position.set(0, c.seatHeight * 0.5, c.seatZ);
  group.add(seat);

  const poleMat = new THREE.MeshStandardMaterial({
    color: c.poleColor,
    metalness: 0.85,
    roughness: 0.25,
  });
  for (const x of poleXs()) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(c.poleRadius, c.poleRadius, c.height, 12), poleMat);
    pole.position.set(x, c.height * 0.5, 0);
    group.add(pole);
  }

  for (const z of [-c.topBarZ, c.topBarZ]) {
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, c.length - 0.4, 10), poleMat);
    bar.rotation.z = Math.PI / 2;
    bar.position.set(0, c.topBarY, z);
    group.add(bar);
  }

  const ringMat = new THREE.MeshStandardMaterial({ color: 0xdfe4e8, metalness: 0.6, roughness: 0.3 });
  for (const a of ringAnchors()) {
    const strap = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.16, 6), ringMat);
    strap.position.set(a.x, a.y - 0.08, a.z);
    group.add(strap);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.008, 8, 16), ringMat);
    ring.position.set(a.x, a.y - 0.18, a.z);
    group.add(ring);
  }

  const adLights: THREE.Mesh[] = [];
  const adMat = new THREE.MeshStandardMaterial({
    color: 0xf4f7fb,
    emissive: 0xf2f6ff,
    emissiveIntensity: 0.85,
  });
  for (const x of [-4.2, 0, 4.2]) {
    const ad = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.55, 0.04), adMat);
    ad.position.set(x, 1.7, c.minZ + 0.05);
    group.add(ad);
    adLights.push(ad);
  }

  const lampMat = new THREE.MeshStandardMaterial({
    color: 0xfff6dd,
    emissive: 0xfff1c9,
    emissiveIntensity: 1.1,
  });
  for (const x of [-4.5, -1.5, 1.5, 4.5]) {
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.04, 0.28), lampMat);
    lamp.position.set(x, c.height - 0.04, 0);
    group.add(lamp);
  }

  const tunnelLights: THREE.Mesh[] = [];
  const tunnelMat = new THREE.MeshStandardMaterial({
    color: 0x88c8ff,
    emissive: 0x4aa3ff,
    emissiveIntensity: 1.4,
  });
  for (let i = 0; i < 10; i++) {
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.08, 0.04), tunnelMat);
    strip.position.set(-hx + i * 1.5, 1.35, c.minZ - 0.35);
    group.add(strip);
    tunnelLights.push(strip);
  }

  const window = new THREE.Mesh(
    new THREE.BoxGeometry(c.length - 0.4, 0.9, 0.02),
    new THREE.MeshStandardMaterial({
      color: 0x1a2430,
      transparent: true,
      opacity: 0.35,
    }),
  );
  window.position.set(0, 1.4, c.minZ - 0.02);
  group.add(window);

  void hx;
  void hz;
  return { group, tunnelLights, adLights };
}

export function updateTunnelLights(lights: THREE.Mesh[], speed: number, time: number): void {
  const span = CONFIG.carriage.length;
  const offset = (time * speed) % span;
  for (let i = 0; i < lights.length; i++) {
    const light = lights[i];
    if (!light) continue;
    let x = -span * 0.5 + i * 1.5 - offset;
    while (x < -span * 0.5) x += span;
    light.position.x = x;
  }
}

export function createSceneLights(scene: THREE.Scene): void {
  scene.add(new THREE.AmbientLight(0xffffff, 0.55));
  const hemi = new THREE.HemisphereLight(0xf2f6ff, 0x3a3d40, 0.7);
  scene.add(hemi);
  const dir = new THREE.DirectionalLight(0xffffff, 0.85);
  dir.position.set(2, 6, 8);
  scene.add(dir);
}

export function createCamera(aspect: number): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera(CONFIG.camera.fov, aspect, 0.1, 80);
  cam.position.set(CONFIG.camera.position.x, CONFIG.camera.position.y, CONFIG.camera.position.z);
  cam.lookAt(CONFIG.camera.lookAt.x, CONFIG.camera.lookAt.y, CONFIG.camera.lookAt.z);
  return cam;
}
