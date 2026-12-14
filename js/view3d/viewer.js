// The 3D view in the Map tab: one finger turns the house, two fingers zoom and move,
// a tap on a wall, floor, ceiling, window or door picks that spot.

import * as THREE from 'three';
import { OrbitControls } from '../../vendor/three/OrbitControls.js';
import { getAll } from '../db.js';
import { loadFloors } from '../house.js';
import { buildHouse, disposeGroup, describeHit, elevations } from './house3d.js';

const TAP_PX = 8, TAP_MS = 600;

export function createViewer(container, { onPick } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  container.append(renderer.domElement);
  renderer.domElement.className = 'view3d-canvas';

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 300);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8170, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(8, 14, 10);
  scene.add(sun);

  const grid = new THREE.GridHelper(60, 60, 0x6b7785, 0x6b7785);
  grid.material.transparent = true;
  grid.material.opacity = 0.25;
  grid.position.y = -0.01;
  grid.raycast = () => {};
  scene.add(grid);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.screenSpacePanning = true;
  controls.maxPolarAngle = Math.PI * 0.49;  // stay above the ground
  controls.minDistance = 1.5;
  controls.maxDistance = 90;
  controls.addEventListener('change', requestRender);

  const marker = new THREE.Group();
  marker.add(new THREE.Mesh(new THREE.SphereGeometry(0.07, 20, 14), new THREE.MeshBasicMaterial({ color: 0xe0569b })));
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.11, 0.15, 32), new THREE.MeshBasicMaterial({ color: 0xe0569b, side: THREE.DoubleSide }));
  marker.add(ring);
  marker.visible = false;
  marker.traverse((o) => { o.raycast = () => {}; });
  scene.add(marker);

  const state = { floors: [], roomsByFloor: {}, activeId: null, showCeilings: false, house: null, framedFor: null };

  // ---------- rendering on demand ----------
  let frame = 0;
  function requestRender() {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = 0; renderer.render(scene, camera); });
  }

  function resize() {
    const w = container.clientWidth, h = container.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    requestRender();
  }
  new ResizeObserver(resize).observe(container);

  function setBackground() {
    const bg = getComputedStyle(document.body).getPropertyValue('--bg').trim() || '#f4f6f8';
    scene.background = new THREE.Color(bg);
  }
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { setBackground(); requestRender(); });

  // ---------- building ----------
  async function load() {
    state.floors = await loadFloors();
    const rooms = await getAll('rooms');
    state.roomsByFloor = {};
    for (const r of rooms) (state.roomsByFloor[r.floorId] ||= []).push(r);
  }

  function rebuild() {
    if (state.house) { scene.remove(state.house); disposeGroup(state.house); }
    const { group } = buildHouse({ floors: state.floors, roomsByFloor: state.roomsByFloor, activeId: state.activeId, showCeilings: state.showCeilings });
    state.house = group;
    scene.add(group);
    const active = state.floors.find((f) => f.id === state.activeId);
    grid.visible = !active || active.level >= 0;
    requestRender();
  }

  // Aim at the middle of the floor being looked at, from the front and a bit above.
  function frame3d() {
    const elev = elevations(state.floors)[state.activeId] || 0;
    const rooms = state.roomsByFloor[state.activeId]?.length ? state.roomsByFloor[state.activeId]
      : Object.values(state.roomsByFloor).flat();
    const pts = rooms.flatMap((r) => r.points);
    let cx = 3, cz = 3, span = 8;
    if (pts.length) {
      const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
      const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
      cx = (x0 + x1) / 2; cz = (z0 + z1) / 2;
      span = Math.max(x1 - x0, z1 - z0, 3);
    }
    controls.target.set(cx, elev + 0.8, cz);
    // Far enough back that the whole floor fits the narrower of the two screen directions.
    const vHalf = THREE.MathUtils.degToRad(camera.fov / 2);
    const hHalf = Math.atan(Math.tan(vHalf) * Math.max(camera.aspect, 0.3));
    const d = (span * 0.78) / Math.tan(Math.min(vHalf, hHalf)) + 1;
    const dir = new THREE.Vector3(0.3, 0.75, 0.6).normalize();
    camera.position.set(cx + dir.x * d, elev + dir.y * d, cz + dir.z * d);
    grid.position.x = Math.round(cx);
    grid.position.z = Math.round(cz);
    controls.update();
    requestRender();
  }

  // ---------- picking ----------
  const raycaster = new THREE.Raycaster();
  const downs = new Map();
  let multi = false;
  renderer.domElement.addEventListener('pointerdown', (e) => {
    downs.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now() });
    if (downs.size > 1) multi = true;
  });
  const up = (e) => {
    const d = downs.get(e.pointerId);
    downs.delete(e.pointerId);
    const wasMulti = multi;
    if (!downs.size) multi = false;
    if (!d || wasMulti || e.type === 'pointercancel') return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > TAP_PX || performance.now() - d.t > TAP_MS) return;
    pick(e.clientX, e.clientY);
  };
  renderer.domElement.addEventListener('pointerup', up);
  renderer.domElement.addEventListener('pointercancel', up);

  function pick(clientX, clientY) {
    const r = renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const hit = state.house && raycaster.intersectObject(state.house, true).find((h) => h.object.userData.surface);
    if (!hit) { clearPick(); onPick?.(null); return; }
    const info = describeHit(hit.object.userData.surface, hit.point, state.floors, state.roomsByFloor);
    marker.position.copy(hit.point);
    const normal = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : new THREE.Vector3(0, 1, 0);
    marker.position.addScaledVector(normal, 0.01);
    marker.updateMatrixWorld(true);
    ring.lookAt(marker.position.clone().add(normal));
    marker.visible = true;
    requestRender();
    onPick?.(info);
  }

  function clearPick() {
    marker.visible = false;
    requestRender();
  }

  return {
    // Show the house with `activeId` as the floor being looked at (higher floors hidden).
    async show(activeId) {
      setBackground();
      await load();
      const changedFloor = state.activeId !== activeId;
      state.activeId = activeId;
      rebuild();
      resize();
      if (changedFloor || !state.framedFor) { frame3d(); state.framedFor = activeId; }
      if (changedFloor) { clearPick(); onPick?.(null); }
    },
    setCeilings(on) { state.showCeilings = on; rebuild(); },
    reset: frame3d,
    clearPick,
    render: requestRender,
  };
}
