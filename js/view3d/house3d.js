// Turns the drawn house (floors, rooms, windows, doors) into three.js meshes.
//
// Plan point (x, y) in metres becomes three.js (x, elevation + height, y): y is up in 3D.
// Every tappable mesh carries userData.surface = { kind, floorId, roomId, edge?, openingId? }
// with kind 'wall' | 'floor' | 'ceiling' | 'window' | 'door'.

import * as THREE from 'three';
import { edge, edgeLength, isClockwise } from '../plan/geometry.js';

export const WALL_T = 0.08;   // drawn wall thickness per room side (rooms are inside measurements)
export const SLAB = 0.25;     // floor/ceiling build-up between storeys

const mats = {};
function materials() {
  if (mats.wall) return mats;
  mats.wall = new THREE.MeshStandardMaterial({ color: 0xe9e5dd, roughness: 0.9 });
  mats.floor = new THREE.MeshStandardMaterial({ color: 0xc8ad86, roughness: 0.85, side: THREE.DoubleSide });
  mats.floorLower = new THREE.MeshStandardMaterial({ color: 0xb59c79, roughness: 0.9, side: THREE.DoubleSide });
  mats.ceiling = new THREE.MeshStandardMaterial({ color: 0xcfe0f0, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false });
  mats.glass = new THREE.MeshStandardMaterial({ color: 0x8fd6ff, transparent: true, opacity: 0.45, roughness: 0.1, depthWrite: false });
  mats.door = new THREE.MeshStandardMaterial({ color: 0xa8743f, roughness: 0.7 });
  mats.edges = new THREE.LineBasicMaterial({ color: 0x3b4652, transparent: true, opacity: 0.35 });
  return mats;
}

// Elevation of each floor's finished floor level, ground floor at 0.
export function elevations(floors) {
  const sorted = [...floors].sort((a, b) => a.level - b.level);
  const out = {};
  const ground = sorted.findIndex((f) => f.level >= 0);
  const start = ground === -1 ? sorted.length : ground;
  let e = 0;
  for (let i = start; i < sorted.length; i++) { out[sorted[i].id] = e; e += (sorted[i].height || 2.5) + SLAB; }
  e = 0;
  for (let i = start - 1; i >= 0; i--) { e -= (sorted[i].height || 2.5) + SLAB; out[sorted[i].id] = e; }
  return out;
}

const noRaycast = () => {};

function addEdges(group, mesh) {
  const lines = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), materials().edges);
  lines.position.copy(mesh.position);
  lines.rotation.copy(mesh.rotation);
  lines.raycast = noRaycast;
  group.add(lines);
}

// A box lying along a wall: s0..s1 metres along it, y0..y1 above the floor,
// `depth` thick, centred `off` metres outside the wall's inner face.
function wallBox(w, s0, s1, y0, y1, depth, off, material, surface, group, edges = true) {
  if (s1 - s0 < 0.005 || y1 - y0 < 0.005) return;
  const geo = new THREE.BoxGeometry(s1 - s0, y1 - y0, depth);
  const mesh = new THREE.Mesh(geo, material);
  const mid = (s0 + s1) / 2;
  mesh.position.set(
    w.a[0] + w.u[0] * mid + w.n[0] * off,
    w.elev + (y0 + y1) / 2,
    w.a[1] + w.u[1] * mid + w.n[1] * off,
  );
  mesh.rotation.y = -Math.atan2(w.u[1], w.u[0]);
  mesh.userData.surface = surface;
  group.add(mesh);
  if (edges) addEdges(group, mesh);
}

function buildWalls(room, floor, elev, H, group, neighbours = []) {
  const pts = room.points;
  const n = pts.length;
  const cw = isClockwise(pts);
  const sign = cw ? 1 : -1;
  // Corner is convex when the turn there goes the same way as the polygon's winding.
  const convex = pts.map((v, i) => {
    const p = pts[(i - 1 + n) % n], q = pts[(i + 1) % n];
    const cross = (v[0] - p[0]) * (q[1] - v[1]) - (v[1] - p[1]) * (q[0] - v[0]);
    return cross * sign > 0;
  });
  for (let i = 0; i < n; i++) {
    const [a, b] = edge(pts, i);
    const L = edgeLength(pts, i);
    if (L < 1e-6) continue;
    const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    const nrm = cw ? [u[1], -u[0]] : [-u[1], u[0]];   // outward
    const w = { a, u, n: nrm, elev };
    const base = { floorId: floor.id, roomId: room.id, edge: i };
    // Close the outside corners by running the wall on past convex corners.
    const ext0 = convex[i] ? -WALL_T : 0;
    const ext1 = convex[(i + 1) % n] ? WALL_T : 0;

    const own = (room.openings || []).filter((o) => o.edge === i);
    const ops = [...own, ...throughGaps(a, u, L, neighbours)].sort((x, y) => x.offset - y.offset);
    let cursor = ext0;
    for (const o of ops) {
      const o0 = Math.max(0, o.offset), o1 = Math.min(L, o.offset + o.width);
      const top = Math.min(H, o.sill + o.height);
      wallBox(w, cursor, o0, 0, H, WALL_T, WALL_T / 2, materials().wall, { kind: 'wall', ...base }, group);
      wallBox(w, o0, o1, 0, o.sill, WALL_T, WALL_T / 2, materials().wall, { kind: 'wall', ...base }, group);
      wallBox(w, o0, o1, top, H, WALL_T, WALL_T / 2, materials().wall, { kind: 'wall', ...base }, group);
      const surf = { kind: o.type, openingId: o.id, ...base };
      if (o.type === 'gap') { cursor = Math.max(cursor, o1); continue; }
      if (o.type === 'window') wallBox(w, o0, o1, o.sill, top, 0.02, WALL_T / 2, materials().glass, surf, group, false);
      else wallBox(w, o0, o1, o.sill, top, 0.04, WALL_T / 2, materials().door, surf, group);
      cursor = o1;
    }
    wallBox(w, cursor, L + ext1, 0, H, WALL_T, WALL_T / 2, materials().wall, { kind: 'wall', ...base }, group);
  }
}

function flatShape(room, y, material, surface, group) {
  const shape = new THREE.Shape(room.points.map(([x, z]) => new THREE.Vector2(x, z)));
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), material);
  mesh.rotation.x = Math.PI / 2;   // shape x,y -> world x,z
  mesh.position.y = y;
  mesh.userData.surface = surface;
  group.add(mesh);
  return mesh;
}

// floors: all floors; roomsByFloor: { floorId: [rooms] }; activeId: the floor being looked at.
// Floors above the active one are left out so you can see in.
export function buildHouse({ floors, roomsByFloor, activeId, showCeilings }) {
  const group = new THREE.Group();
  const elev = elevations(floors);
  const active = floors.find((f) => f.id === activeId);
  for (const f of floors) {
    if (active && f.level > active.level) continue;
    const isActive = f.id === activeId;
    const H = f.height || 2.5;
    const e = elev[f.id];
    for (const room of roomsByFloor[f.id] || []) {
      if (room.points.length < 3) continue;
      buildWalls(room, f, e, H, group, (roomsByFloor[f.id] || []).filter((r) => r.id !== room.id));
      flatShape(room, e + 0.002, isActive ? materials().floor : materials().floorLower,
        { kind: 'floor', floorId: f.id, roomId: room.id }, group);
      if (isActive && showCeilings) {
        flatShape(room, e + H, materials().ceiling, { kind: 'ceiling', floorId: f.id, roomId: room.id }, group).renderOrder = 2;
      }
    }
  }
  return { group, elev };
}

export function disposeGroup(group) {
  group.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
}

// Where on its surface a ray hit landed, in plan terms: plan point (x, y) and height above that floor.
export function describeHit(surface, point, floors, roomsByFloor) {
  const floor = floors.find((f) => f.id === surface.floorId);
  const room = (roomsByFloor[surface.floorId] || []).find((r) => r.id === surface.roomId);
  const e = elevations(floors)[floor.id];
  const H = floor.height || 2.5;
  const h = Math.max(0, Math.min(H, point.y - e));
  if (surface.edge === undefined) {
    return { ...surface, pos: [point.x, point.z, surface.kind === 'ceiling' ? H : 0], room, floor };
  }
  const [a, b] = edge(room.points, surface.edge);
  const L = edgeLength(room.points, surface.edge);
  const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  const s = Math.max(0, Math.min(L, (point.x - a[0]) * u[0] + (point.z - a[1]) * u[1]));
  return { ...surface, pos: [a[0] + u[0] * s, a[1] + u[1] * s, h], along: s, wallLength: L, room, floor };
}

// Doors and windows drawn on a neighbouring room's wall that lies against this wall:
// they cut the same hole here (as a plain gap), so a door between two rooms goes through both walls.
function throughGaps(a, u, L, neighbours) {
  const gaps = [];
  const along = (p) => (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1];
  const off = (p) => Math.abs((p[0] - a[0]) * u[1] - (p[1] - a[1]) * u[0]);
  for (const r of neighbours) {
    for (const o of r.openings || []) {
      const [p, q] = edge(r.points, o.edge);
      const len = edgeLength(r.points, o.edge);
      if (len < 1e-6) continue;
      const v = [(q[0] - p[0]) / len, (q[1] - p[1]) / len];
      const p0 = [p[0] + v[0] * o.offset, p[1] + v[1] * o.offset];
      const p1 = [p[0] + v[0] * (o.offset + o.width), p[1] + v[1] * (o.offset + o.width)];
      if (off(p0) > 0.03 || off(p1) > 0.03) continue;           // not on this wall's line
      let s0 = along(p0), s1 = along(p1);
      if (s0 > s1) [s0, s1] = [s1, s0];
      s0 = Math.max(0, s0); s1 = Math.min(L, s1);
      if (s1 - s0 < 0.05) continue;                              // doesn't overlap this wall
      gaps.push({ type: 'gap', offset: s0, width: s1 - s0, sill: o.sill, height: o.height });
    }
  }
  return gaps;
}
