// Stand-in for three.js in node:test (test/site-hero-live.test.mjs maps THREE_URL here). Only what
// site/js/hero.js uses, with the same meaning: rotations follow three's Euler XYZ order, an unrotated
// perspective camera looks down -z, Plane.applyMatrix4 moves a plane with its object, and worldToLocal undoes
// the group's world matrix. The group sits at the origin with scale 1, so a world matrix is a 3 x 3 rotation.
// Every instance matrix and every pixel ratio the module sets is recorded, so a test can read what was drawn.

export const DynamicDrawUsage = 35048;
export const last = { renderer: null, mesh: null, group: null, camera: null };

const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const mul = (m, v) => ({
  x: m[0][0] * v.x + m[0][1] * v.y + m[0][2] * v.z,
  y: m[1][0] * v.x + m[1][1] * v.y + m[1][2] * v.z,
  z: m[2][0] * v.x + m[2][1] * v.y + m[2][2] * v.z,
});
const transpose = (m) => m[0].map((_, i) => m.map((row) => row[i]));

/** Rotation matrix of an Euler XYZ rotation, as three's Matrix4.makeRotationFromEuler builds it. */
export function eulerXYZ({ x, y, z }) {
  const [a, b, c, d, e, f] = [Math.cos(x), Math.sin(x), Math.cos(y), Math.sin(y), Math.cos(z), Math.sin(z)];
  return [
    [c * e, -c * f, d],
    [a * f + b * e * d, a * e - b * f * d, -b * c],
    [b * f - a * e * d, b * e + a * f * d, a * c],
  ];
}

export class Vector2 {
  constructor(x = 0, y = 0) { this.x = x; this.y = y; }
  set(x, y) { this.x = x; this.y = y; return this; }
}

export class Vector3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  copy(v) { return this.set(v.x, v.y, v.z); }
  setScalar(s) { return this.set(s, s, s); }
}

class Euler {
  constructor() { this.x = 0; this.y = 0; this.z = 0; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
}

export class Color {
  constructor() { this.r = 1; this.g = 1; this.b = 1; }
  set(hex) {
    const n = typeof hex === 'number' ? hex : parseInt(String(hex).slice(1), 16);
    return this.setRGB(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
  }
  setRGB(r, g, b) { this.r = r; this.g = g; this.b = b; return this; }
}

export class Object3D {
  constructor() {
    this.position = new Vector3();
    this.rotation = new Euler();
    this.scale = new Vector3(1, 1, 1);
    this.matrix = null;
    this.matrixWorld = null;
    this.children = [];
  }
  add(child) { this.children.push(child); }
  updateMatrix() {
    this.matrix = { position: { ...this.position }, rotation: { ...this.rotation }, scale: this.scale.x };
  }
  updateMatrixWorld() { this.matrixWorld = eulerXYZ(this.rotation); }
  worldToLocal(v) { return v.copy(mul(transpose(this.matrixWorld), v)); }
}

export class Group extends Object3D {
  constructor() { super(); last.group = this; }
}
export class Scene extends Object3D {}

class Light extends Object3D {
  constructor() { super(); this.color = new Color(); }
}
export class HemisphereLight extends Light {}
export class DirectionalLight extends Light {}

export class PerspectiveCamera extends Object3D {
  constructor(fov, aspect) { super(); this.fov = fov; this.aspect = aspect; last.camera = this; }
  updateProjectionMatrix() {}
}

export class BoxGeometry { dispose() {} }
export class MeshStandardMaterial { dispose() {} }

export class InstancedMesh extends Object3D {
  constructor(geometry, material, count) {
    super();
    this.count = count;
    this.drawn = Array.from({ length: count }, () => null); // the last matrix set per instance
    this.instanceMatrix = { setUsage() {}, needsUpdate: false };
    this.instanceColor = null;
    last.mesh = this;
  }
  setMatrixAt(i, matrix) { this.drawn[i] = matrix; }
  setColorAt() {}
  dispose() {}
}

export class Plane {
  constructor(normal = new Vector3(1, 0, 0), constant = 0) { this.normal = normal; this.constant = constant; }
  copy(plane) { this.normal = new Vector3().copy(plane.normal); this.constant = plane.constant; return this; }
  // A pure rotation keeps the distance to the origin and turns the normal.
  applyMatrix4(m) { this.normal = new Vector3().copy(mul(m, this.normal)); return this; }
}

class Ray {
  constructor() { this.origin = new Vector3(); this.direction = new Vector3(0, 0, -1); }
  intersectPlane(plane, target) {
    const denom = dot(plane.normal, this.direction);
    if (denom === 0) return null;
    const t = -(dot(this.origin, plane.normal) + plane.constant) / denom;
    if (t < 0) return null;
    const o = this.origin;
    const d = this.direction;
    return target.set(o.x + t * d.x, o.y + t * d.y, o.z + t * d.z);
  }
}

export class Raycaster {
  constructor() { this.ray = new Ray(); }
  // An unrotated perspective camera: the ray leaves the camera through the point `ndc` on the image plane.
  setFromCamera(ndc, camera) {
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    const d = { x: ndc.x * tan * camera.aspect, y: ndc.y * tan, z: -1 };
    const len = Math.hypot(d.x, d.y, d.z);
    this.ray.origin.copy(camera.position);
    this.ray.direction.set(d.x / len, d.y / len, d.z / len);
  }
}

export class WebGLRenderer {
  constructor() {
    this.ratios = []; // every setPixelRatio call, in order
    this.domElement = canvas();
    last.renderer = this;
  }
  setClearColor() {}
  setPixelRatio(value) { this.ratios.push(value); }
  setSize(w, h) { this.size = [w, h]; }
  render() {}
  dispose() {}
  forceContextLoss() {}
}

function canvas() {
  const listeners = {};
  return {
    className: '',
    rect: { left: 0, top: 0, right: 600, bottom: 800, width: 600, height: 800 },
    getBoundingClientRect() { return this.rect; },
    addEventListener: (type, fn) => (listeners[type] ??= []).push(fn),
    removeEventListener: (type, fn) => { listeners[type] = (listeners[type] ?? []).filter((f) => f !== fn); },
    dispatchEvent: (event) => { for (const fn of listeners[event.type] ?? []) fn(event); },
    remove() {},
  };
}
