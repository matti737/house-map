// 2D house editor: rooms per floor on a grid, windows and doors on their walls,
// and an optional floor-plan photo to trace over. Lives in the Map tab.

import {
  round, clean, edge, edgeLength, area, labelPoint, bounds, isRect, rect,
  resizeRect, setEdgeLength, isClockwise, pointToSegment, formatM,
} from './geometry.js';
import {
  loadFloors, saveFloor, deleteFloor, loadRooms, saveRoom, deleteRoom, newRoom, newOpening,
  openingsAfterInsert, openingsAfterRemove, DEFAULT_HEIGHT,
} from '../house.js';
import { get, getAll, put, remove, newId, getSetting, setSetting } from '../db.js';
import { toast, esc, formSheet, confirmSheet } from '../ui.js';

const GRID = 0.05;        // snap step in metres
const SNAP_PX = 12;       // snap to other corners within this many screen pixels
const DRAG_PX = 6;        // movement before a touch counts as a drag
const MIN_SCALE = 4, MAX_SCALE = 600; // pixels per metre
const UNDO_MAX = 50;

const ICONS = {
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  fit: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>',
  photo: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="m21 16-5-5-8 8"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  back: '<path d="M15 6l-6 6 6 6"/>',
};
const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

export function createPlanEditor(root) {
  root.innerHTML = `
    <div class="plan">
      <div class="plan-top">
        <div class="view-toggle" role="group" aria-label="View">
          <button data-view="2d" aria-pressed="true">2D</button><button data-view="3d" aria-pressed="false">3D</button></div>
        <div class="floor-chips" role="tablist" aria-label="Floors"></div>
        <button class="icon-btn" data-act="photo" aria-label="Floor-plan photo">${icon('photo')}</button>
        <button class="icon-btn" data-act="floor" aria-label="Floor settings">${icon('gear')}</button>
      </div>
      <div class="plan-banner" hidden><span class="plan-banner-text"></span>
        <button class="btn small" data-act="banner-done">Done</button></div>
      <svg class="plan-svg" role="img" aria-label="Floor plan"></svg>
      <div class="plan-fabs">
        <button class="fab" data-act="undo" aria-label="Undo" disabled>${icon('undo')}</button>
        <button class="fab" data-act="fit" aria-label="Fit plan to screen">${icon('fit')}</button>
        <button class="fab primary" data-act="add-room">${icon('plus')}<span>Room</span></button>
      </div>
      <div class="plan-panel"></div>
      <div class="view3d" hidden>
        <div class="view3d-stage"></div>
        <div class="fabs3d">
          <button class="fab" data-act="ceilings" aria-pressed="false">Ceilings</button>
          <button class="fab" data-act="reset3d" aria-label="Reset the 3D view">${icon('fit')}</button>
        </div>
        <div class="panel3d"></div>
      </div>
    </div>`;

  const $ = (s) => root.querySelector(s);
  const svg = $('.plan-svg');
  const panel = $('.plan-panel');

  const state = {
    floors: [],
    floorId: null,
    rooms: [],          // rooms on the current floor
    below: [],          // rooms on the floor below, drawn as a dashed outline
    view: { s: 40, ox: -2, oy: -2 },
    sel: null,          // { type: 'room'|'wall'|'corner', roomId, i }
    mode: 'edit',       // 'edit' | 'movePhoto' | 'calibrate'
    calib: [],
    guides: { x: null, y: null },
    bgUrl: null,
    undo: [],
    fitted: {},         // floors whose view was fitted once
  };

  const floor = () => state.floors.find((f) => f.id === state.floorId);
  const roomById = (id) => state.rooms.find((r) => r.id === id);
  const selRoom = () => (state.sel ? roomById(state.sel.roomId) : null);

  // ---------- coordinates ----------
  const size = () => ({ w: svg.clientWidth, h: svg.clientHeight });
  const toScreen = ([x, y]) => [(x - state.view.ox) * state.view.s, (y - state.view.oy) * state.view.s];
  const toWorld = ([sx, sy]) => [sx / state.view.s + state.view.ox, sy / state.view.s + state.view.oy];
  const eventPoint = (e) => {
    const r = svg.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };

  // ---------- loading ----------
  async function load(keepFloor = true) {
    state.floors = await loadFloors();
    if (!keepFloor || !floor()) {
      state.floorId = (state.floors.find((f) => f.level === 0) || state.floors[0]).id;
    }
    await loadFloor();
  }

  async function loadFloor() {
    const f = floor();
    state.rooms = await loadRooms(f.id);
    const lower = state.floors.filter((x) => x.level < f.level).pop();
    state.below = lower ? await loadRooms(lower.id) : [];
    state.sel = null;
    state.undo = [];
    setMode('edit');
    await loadBg();
    renderChips();
    if (!state.fitted[f.id]) { fit(); if (size().w) state.fitted[f.id] = true; }
    render();
  }

  async function loadBg() {
    if (state.bgUrl) URL.revokeObjectURL(state.bgUrl);
    state.bgUrl = null;
    const bg = floor().bg;
    if (bg?.photoId) {
      const photo = await get('photos', bg.photoId);
      if (photo?.blob) state.bgUrl = URL.createObjectURL(photo.blob);
    }
  }

  // ---------- view ----------
  function fit() {
    const { w, h } = size();
    if (!w || !h) return;
    let b = null;
    const all = [...state.rooms, ...state.below].flatMap((r) => r.points);
    if (all.length) b = bounds(all);
    else if (floor().bg && state.bgUrl) {
      const bg = floor().bg;
      b = [bg.x, bg.y, bg.x + bg.w * bg.mPerPx, bg.y + bg.h * bg.mPerPx];
    }
    if (!b) b = [0, 0, 8, 8];
    const top = 60, bottom = panel.offsetHeight + 80, side = 24;
    const bw = Math.max(b[2] - b[0], 1), bh = Math.max(b[3] - b[1], 1);
    const s = Math.min((w - 2 * side) / bw, (h - top - bottom) / bh);
    state.view.s = Math.max(MIN_SCALE, Math.min(MAX_SCALE, s));
    state.view.ox = (b[0] + b[2]) / 2 - w / 2 / state.view.s;
    state.view.oy = (b[1] + b[3]) / 2 - (top + (h - top - bottom) / 2) / state.view.s;
  }

  function zoomAt([sx, sy], factor) {
    const before = toWorld([sx, sy]);
    state.view.s = Math.max(MIN_SCALE, Math.min(MAX_SCALE, state.view.s * factor));
    state.view.ox = before[0] - sx / state.view.s;
    state.view.oy = before[1] - sy / state.view.s;
  }

  // ---------- snapping ----------
  function snapLists(skipRoomId, skipCorner) {
    const xs = [], ys = [];
    for (const r of [...state.rooms, ...state.below]) {
      r.points.forEach((p, i) => {
        if (r.id === skipRoomId && (skipCorner === undefined || skipCorner === i)) return;
        xs.push(p[0]); ys.push(p[1]);
      });
    }
    return { xs, ys };
  }

  function snapValue(v, list, tol) {
    let best = null;
    for (const c of list) if (Math.abs(c - v) < tol && (best === null || Math.abs(c - v) < Math.abs(best - v))) best = c;
    return best === null ? { v: clean(round(v, GRID)), guide: null } : { v: best, guide: best };
  }

  // ---------- undo ----------
  function pushUndo() {
    state.undo.push(JSON.stringify(state.rooms));
    if (state.undo.length > UNDO_MAX) state.undo.shift();
    $('[data-act=undo]').disabled = false;
  }

  async function undo() {
    const snap = state.undo.pop();
    if (!snap) return;
    const prev = JSON.parse(snap);
    const keep = new Set(prev.map((r) => r.id));
    for (const r of state.rooms) if (!keep.has(r.id)) await deleteRoom(r.id);
    for (const r of prev) await saveRoom(r);
    state.rooms = prev;
    if (state.sel && !roomById(state.sel.roomId)) state.sel = null;
    if (state.sel && state.sel.type !== 'room' && state.sel.i >= selRoom().points.length) state.sel = { type: 'room', roomId: state.sel.roomId };
    render();
  }

  // Windows/doors must stay on their wall after corners move.
  function tidyOpenings(room) {
    room.openings = (room.openings || []).filter((o) => o.edge < room.points.length).map((o) => {
      const len = edgeLength(room.points, o.edge);
      const width = Math.min(o.width, len);
      return { ...o, width: clean(width), offset: clean(Math.max(0, Math.min(o.offset, len - width))) };
    });
  }

  async function commit(room) {
    tidyOpenings(room);
    await saveRoom(room);
  }

  // ---------- rendering ----------
  function renderChips() {
    $('.floor-chips').innerHTML = state.floors.map((f) =>
      `<button role="tab" class="chip" data-floor="${f.id}" aria-selected="${f.id === state.floorId}">${esc(f.name)}</button>`).join('');
  }

  function render() {
    const { w, h } = size();
    if (!w || !h) return;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    const s = state.view.s;
    const out = [];
    const pts = (points) => points.map((p) => toScreen(p).map((v) => v.toFixed(1)).join(',')).join(' ');

    // Floor-plan photo
    const bg = floor()?.bg;
    if (bg && state.bgUrl) {
      const [x, y] = toScreen([bg.x, bg.y]);
      out.push(`<image href="${state.bgUrl}" x="${x}" y="${y}" width="${bg.w * bg.mPerPx * s}" height="${bg.h * bg.mPerPx * s}"
        opacity="${bg.opacity ?? 0.5}" preserveAspectRatio="none" class="${state.mode === 'movePhoto' ? 'bg-moving' : ''}" pointer-events="none"/>`);
    }

    // Grid: 1 m lines (5 m when zoomed far out), 0.5 m when zoomed in, every 5 m stronger.
    const [wx0, wy0] = toWorld([0, 0]), [wx1, wy1] = toWorld([w, h]);
    const step = s >= 15 ? 1 : 5;
    const lines = [];
    const addLines = (st, cls) => {
      for (let x = Math.ceil(wx0 / st) * st; x <= wx1; x += st) {
        const major = Math.abs(x / 5 - Math.round(x / 5)) < 1e-6;
        if (cls === 'minor' && Math.abs(x - Math.round(x)) < 1e-6) continue;
        const sx = toScreen([x, 0])[0].toFixed(1);
        lines.push(`<line x1="${sx}" y1="0" x2="${sx}" y2="${h}" class="grid ${cls === 'minor' ? 'minor' : major ? 'major' : ''}"/>`);
      }
      for (let y = Math.ceil(wy0 / st) * st; y <= wy1; y += st) {
        const major = Math.abs(y / 5 - Math.round(y / 5)) < 1e-6;
        if (cls === 'minor' && Math.abs(y - Math.round(y)) < 1e-6) continue;
        const sy = toScreen([0, y])[1].toFixed(1);
        lines.push(`<line x1="0" y1="${sy}" x2="${w}" y2="${sy}" class="grid ${cls === 'minor' ? 'minor' : major ? 'major' : ''}"/>`);
      }
    };
    if (s >= 60) addLines(0.5, 'minor');
    addLines(step, '');
    out.push(`<g pointer-events="none">${lines.join('')}</g>`);

    // Floor below, dashed
    for (const r of state.below) out.push(`<polygon points="${pts(r.points)}" class="below" pointer-events="none"/>`);

    // Rooms
    const sel = state.sel;
    for (const r of state.rooms) {
      const selected = sel && sel.roomId === r.id;
      out.push(`<polygon points="${pts(r.points)}" class="room${selected ? ' selected' : ''}" data-kind="room" data-id="${r.id}"/>`);
    }
    // Selected wall highlight, under the windows and doors
    if (sel?.type === 'wall' && selRoom() && state.mode === 'edit') {
      const [a, b] = edge(selRoom().points, sel.i).map(toScreen);
      out.push(`<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" class="edge-selected" pointer-events="none"/>`);
    }
    // Windows and doors
    for (const r of state.rooms) {
      for (const o of r.openings || []) {
        const [a, b] = edge(r.points, o.edge);
        const len = edgeLength(r.points, o.edge) || 1;
        const u = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
        const p = toScreen([a[0] + u[0] * o.offset, a[1] + u[1] * o.offset]);
        const q = toScreen([a[0] + u[0] * (o.offset + o.width), a[1] + u[1] * (o.offset + o.width)]);
        out.push(`<line x1="${p[0]}" y1="${p[1]}" x2="${q[0]}" y2="${q[1]}" class="opening ${o.type}" data-kind="opening" data-id="${r.id}" data-o="${o.id}"/>`);
      }
    }
    // Room labels
    for (const r of state.rooms) {
      const [lx, ly] = toScreen(labelPoint(r.points));
      const bw = (bounds(r.points)[2] - bounds(r.points)[0]) * s;
      if (bw < 36) continue;
      out.push(`<text x="${lx}" y="${ly - 2}" class="room-name" pointer-events="none">${esc(r.name)}</text>
        <text x="${lx}" y="${ly + 13}" class="room-area" pointer-events="none">${formatM(area(r.points))} m²</text>`);
    }

    // Selection: walls, lengths, corner and add-corner handles
    const room = selRoom();
    if (room && state.mode === 'edit') {
      const n = room.points.length;
      const cw = isClockwise(room.points);
      for (let i = 0; i < n; i++) {
        const [a, b] = edge(room.points, i);
        const [ax, ay] = toScreen(a), [bx, by] = toScreen(b);
        const wallSel = sel.type === 'wall' && sel.i === i;
        out.push(`<line x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" class="edge-hit" data-kind="edge" data-i="${i}"/>`);
        // Length label, just outside the wall
        const len = Math.hypot(bx - ax, by - ay);
        if (len > 30) {
          let nx = (by - ay) / len, ny = -(bx - ax) / len;
          if (!cw) { nx = -nx; ny = -ny; }
          out.push(`<text x="${(ax + bx) / 2 + nx * 13}" y="${(ay + by) / 2 + ny * 13 + 4}" class="edge-len${wallSel ? ' on' : ''}" pointer-events="none">${formatM(edgeLength(room.points, i))}</text>`);
          // Add-corner handle at the middle of the wall
          out.push(`<g data-kind="mid" data-i="${i}" class="mid"><circle cx="${(ax + bx) / 2}" cy="${(ay + by) / 2}" r="16" class="hit"/>
            <circle cx="${(ax + bx) / 2}" cy="${(ay + by) / 2}" r="6"/>
            <path d="M${(ax + bx) / 2 - 3} ${(ay + by) / 2}h6M${(ax + bx) / 2} ${(ay + by) / 2 - 3}v6"/></g>`);
        }
        if (wallSel) {
          out.push(`<text x="${ax + 10}" y="${ay - 8}" class="corner-tag" pointer-events="none">A</text>
            <text x="${bx + 10}" y="${by - 8}" class="corner-tag" pointer-events="none">B</text>`);
        }
      }
      room.points.forEach((p, i) => {
        const [x, y] = toScreen(p);
        const on = sel.type === 'corner' && sel.i === i;
        out.push(`<g data-kind="corner" data-i="${i}" class="corner${on ? ' on' : ''}"><circle cx="${x}" cy="${y}" r="20" class="hit"/>
          <circle cx="${x}" cy="${y}" r="${on ? 9 : 7}"/></g>`);
      });
    }

    // Alignment guides while dragging
    if (state.guides.x !== null) { const x = toScreen([state.guides.x, 0])[0]; out.push(`<line x1="${x}" y1="0" x2="${x}" y2="${h}" class="guide"/>`); }
    if (state.guides.y !== null) { const y = toScreen([0, state.guides.y])[1]; out.push(`<line x1="0" y1="${y}" x2="${w}" y2="${y}" class="guide"/>`); }

    // Calibration points
    for (const p of state.calib) {
      const [x, y] = toScreen(p);
      out.push(`<circle cx="${x}" cy="${y}" r="7" class="calib"/>`);
    }
    if (state.calib.length === 2) {
      const [a, b] = state.calib.map(toScreen);
      out.push(`<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" class="calib-line"/>`);
    }

    svg.innerHTML = out.join('');
    renderPanel();
    $('[data-act=undo]').disabled = !state.undo.length;
  }

  function renderPanel() {
    const room = selRoom();
    const sel = state.sel;
    let html;
    if (state.mode !== 'edit') {
      html = '';
    } else if (!room) {
      html = state.rooms.length
        ? `<p class="hint">Tap a room to edit it. Pinch to zoom, drag to move around.</p>`
        : `<p class="hint">Add the first room with <b>+ Room</b>: measure its inside width and depth. Corners can be dragged afterwards, and an L-shaped room gets extra corners with the <b>+</b> on a wall.</p>`;
    } else if (sel.type === 'room') {
      html = `<div class="panel-head">
          <div><b>${esc(room.name)}</b> <span class="muted">${formatM(area(room.points))} m²${isRect(room.points) ? ` · ${sizeText(room)}` : ''}</span></div>
          <button class="icon-btn" data-act="deselect" aria-label="Close">${icon('close')}</button></div>
        <div class="panel-actions">
          <button class="btn small" data-act="edit-room">Name / size</button>
          <button class="btn small danger" data-act="delete-room">Delete</button></div>
        <p class="hint">Drag the room or its corners. <b>+</b> adds a corner. Tap a wall for its length, windows and doors.</p>`;
    } else if (sel.type === 'wall') {
      const len = edgeLength(room.points, sel.i);
      const ops = (room.openings || []).filter((o) => o.edge === sel.i).sort((a, b) => a.offset - b.offset);
      html = `<div class="panel-head">
          <button class="icon-btn" data-act="back" aria-label="Back to room">${icon('back')}</button>
          <div class="grow"><b>Wall A-B</b> <span class="muted">${esc(room.name)} · ${formatM(len)} m</span></div>
          <button class="icon-btn" data-act="deselect" aria-label="Close">${icon('close')}</button></div>
        <div class="panel-actions">
          <button class="btn small" data-act="wall-length">Length</button>
          <button class="btn small" data-act="add-window">+ Window</button>
          <button class="btn small" data-act="add-door">+ Door</button></div>
        ${ops.length ? `<div class="chips">${ops.map((o) => `<button class="chip ${o.type}" data-act="edit-opening" data-o="${o.id}">
          ${o.type === 'window' ? 'Window' : 'Door'} ${formatM(o.width)} m</button>`).join('')}</div>` : ''}`;
    } else {
      html = `<div class="panel-head">
          <button class="icon-btn" data-act="back" aria-label="Back to room">${icon('back')}</button>
          <div class="grow"><b>Corner</b> <span class="muted">${esc(room.name)}</span></div>
          <button class="icon-btn" data-act="deselect" aria-label="Close">${icon('close')}</button></div>
        <div class="panel-actions">
          <button class="btn small danger" data-act="delete-corner" ${room.points.length <= 3 ? 'disabled' : ''}>Delete corner</button></div>`;
    }
    panel.innerHTML = html;
    panel.hidden = !html;
    root.querySelector('.plan').style.setProperty('--panel-h', `${panel.hidden ? 0 : panel.offsetHeight}px`);
  }

  function sizeText(room) {
    const [x0, y0, x1, y1] = bounds(room.points);
    return `${formatM(x1 - x0)} × ${formatM(y1 - y0)} m`;
  }

  function setMode(mode, text = '') {
    state.mode = mode;
    if (mode !== 'calibrate') state.calib = [];
    const banner = $('.plan-banner');
    banner.hidden = mode === 'edit';
    $('.plan-banner-text').textContent = text;
    $('[data-act=banner-done]').textContent = mode === 'calibrate' ? 'Cancel' : 'Done';
    root.querySelector('.plan').classList.toggle('special-mode', mode !== 'edit');
  }

  // ---------- touch / mouse ----------
  const pointers = new Map();
  let gesture = null;
  let pinch = null;

  svg.addEventListener('pointerdown', (e) => {
    svg.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, eventPoint(e));
    if (pointers.size === 2) {
      cancelGesture();
      const [a, b] = [...pointers.values()];
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      pinch = { d0: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, s0: state.view.s, world: toWorld(mid) };
      return;
    }
    if (pointers.size > 2) return;
    const p = eventPoint(e);
    const t = e.target.closest('[data-kind]');
    gesture = { start: p, last: p, moved: false, view0: { ...state.view }, kind: 'pan', target: t };
    const room = selRoom();
    if (state.mode === 'movePhoto') {
      const bg = floor().bg;
      gesture.kind = 'photo';
      gesture.bg0 = { x: bg.x, y: bg.y };
    } else if (state.mode === 'calibrate') {
      gesture.kind = 'pan';
    } else if (t?.dataset.kind === 'corner' && room) {
      gesture.kind = 'corner';
      gesture.i = +t.dataset.i;
      gesture.p0 = [...room.points[gesture.i]];
    } else if (t?.dataset.kind === 'mid' && room) {
      gesture.kind = 'mid';
      gesture.i = +t.dataset.i;
    } else if (room && (t?.dataset.kind === 'edge' || (t?.dataset.kind === 'room' && t.dataset.id === room.id))) {
      gesture.kind = 'move';
      gesture.pts0 = room.points.map((q) => [...q]);
    }
  });

  svg.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, eventPoint(e));
    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      state.view.s = Math.max(MIN_SCALE, Math.min(MAX_SCALE, pinch.s0 * d / pinch.d0));
      state.view.ox = pinch.world[0] - mid[0] / state.view.s;
      state.view.oy = pinch.world[1] - mid[1] / state.view.s;
      render();
      return;
    }
    if (!gesture) return;
    const p = eventPoint(e);
    const dx = p[0] - gesture.start[0], dy = p[1] - gesture.start[1];
    if (!gesture.moved) {
      if (Math.hypot(dx, dy) < DRAG_PX) return;
      gesture.moved = true;
      startDrag();
    }
    drag(dx, dy);
    render();
  });

  const endPointer = (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pinch) {
      if (pointers.size < 2) pinch = null;
      return;
    }
    if (!gesture) return;
    const g = gesture;
    gesture = null;
    state.guides = { x: null, y: null };
    if (e.type === 'pointercancel') { revertGesture(g); render(); return; }
    if (g.moved) endDrag(g);
    else tap(g);
  };
  svg.addEventListener('pointerup', endPointer);
  svg.addEventListener('pointercancel', endPointer);

  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoomAt(eventPoint(e), Math.exp(-e.deltaY * 0.0015));
    render();
  }, { passive: false });

  function startDrag() {
    const g = gesture;
    if (g.kind === 'mid') {
      // Dragging the + of a wall adds a corner there and drags it.
      insertCorner(g.i);
      g.kind = 'corner';
      g.i = g.i + 1;
      g.p0 = [...selRoom().points[g.i]];
      return;
    }
    if (g.kind === 'corner' || g.kind === 'move') pushUndo();
  }

  function drag(dx, dy) {
    const g = gesture;
    const s = state.view.s;
    const tol = SNAP_PX / s;
    if (g.kind === 'pan') {
      state.view.ox = g.view0.ox - dx / s;
      state.view.oy = g.view0.oy - dy / s;
    } else if (g.kind === 'photo') {
      const bg = floor().bg;
      bg.x = g.bg0.x + dx / s;
      bg.y = g.bg0.y + dy / s;
    } else if (g.kind === 'corner') {
      const room = selRoom();
      const { xs, ys } = snapLists(room.id, g.i);
      const sx = snapValue(g.p0[0] + dx / s, xs, tol);
      const sy = snapValue(g.p0[1] + dy / s, ys, tol);
      room.points[g.i] = [sx.v, sy.v];
      state.guides = { x: sx.guide, y: sy.guide };
      state.sel = { type: 'corner', roomId: room.id, i: g.i };
    } else if (g.kind === 'move') {
      const room = selRoom();
      const { xs, ys } = snapLists(room.id);
      let mx = dx / s, my = dy / s;
      const best = (vals, list) => {
        let b = null, guide = null;
        for (const v of vals) for (const c of list) {
          if (Math.abs(c - v) < tol && (b === null || Math.abs(c - v) < Math.abs(b))) { b = c - v; guide = c; }
        }
        return { b, guide };
      };
      const bx = best(g.pts0.map((q) => q[0] + mx), xs);
      const by = best(g.pts0.map((q) => q[1] + my), ys);
      mx = bx.b !== null ? mx + bx.b : round(g.pts0[0][0] + mx, GRID) - g.pts0[0][0];
      my = by.b !== null ? my + by.b : round(g.pts0[0][1] + my, GRID) - g.pts0[0][1];
      room.points = g.pts0.map((q) => [clean(q[0] + mx), clean(q[1] + my)]);
      state.guides = { x: bx.guide, y: by.guide };
    }
  }

  function cancelGesture() {
    if (gesture?.moved) revertGesture(gesture);
    gesture = null;
    state.guides = { x: null, y: null };
  }

  function revertGesture(g) {
    if (!g.moved) return;
    if (g.kind === 'corner' || g.kind === 'move') undo();
    if (g.kind === 'photo') { const bg = floor().bg; bg.x = g.bg0.x; bg.y = g.bg0.y; }
  }

  async function endDrag(g) {
    if (g.kind === 'corner' || g.kind === 'move') await commit(selRoom());
    if (g.kind === 'photo') await saveFloor(floor());
    render();
  }

  async function tap(g) {
    const t = g.target;
    const kind = t?.dataset.kind;
    if (state.mode === 'calibrate') return calibrateTap(toWorld(g.start));
    if (state.mode === 'movePhoto') return;
    const room = selRoom();
    if (kind === 'corner') state.sel = { type: 'corner', roomId: room.id, i: g.i };
    else if (kind === 'mid') {
      pushUndo();
      insertCorner(g.i);
      state.sel = { type: 'corner', roomId: room.id, i: g.i + 1 };
      await commit(selRoom());
    } else if (kind === 'edge') state.sel = { type: 'wall', roomId: room.id, i: +t.dataset.i };
    else if (kind === 'opening') {
      const r = roomById(t.dataset.id);
      const o = r.openings.find((x) => x.id === t.dataset.o);
      state.sel = { type: 'wall', roomId: r.id, i: o.edge };
      render();
      return editOpening(o.id);
    } else if (kind === 'room') {
      state.sel = { type: 'room', roomId: t.dataset.id };
    } else state.sel = null;
    render();
  }

  function insertCorner(i) {
    const room = selRoom();
    const [a, b] = edge(room.points, i);
    const m = [clean(round((a[0] + b[0]) / 2, GRID)), clean(round((a[1] + b[1]) / 2, GRID))];
    // Keep the new corner on the wall line if rounding pushed it off.
    const onWall = pointToSegment(m, a, b).d < 1e-3 ? m : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2].map(clean);
    const split = Math.hypot(onWall[0] - a[0], onWall[1] - a[1]);
    room.points.splice(i + 1, 0, onWall);
    room.openings = openingsAfterInsert(room.openings || [], i, split);
  }

  // ---------- panel & toolbar actions ----------
  root.addEventListener('click', async (e) => {
    const chip = e.target.closest('[data-floor]');
    if (chip) {
      if (chip.dataset.floor !== state.floorId) { state.floorId = chip.dataset.floor; await loadFloor(); }
      if (state.is3d) await show3d();
      return;
    }
    const viewBtn = e.target.closest('[data-view]');
    if (viewBtn) { await setView(viewBtn.dataset.view); return; }
    const btn = e.target.closest('[data-act]');
    if (!btn || btn.disabled) return;
    const act = btn.dataset.act;
    const room = selRoom();
    try {
      switch (act) {
        case 'undo': await undo(); break;
        case 'ceilings': {
          const on = btn.getAttribute('aria-pressed') !== 'true';
          btn.setAttribute('aria-pressed', String(on));
          viewer.setCeilings(on);
          break;
        }
        case 'reset3d': viewer.reset(); break;
        case 'fit': fit(); render(); break;
        case 'add-room': await addRoom(); break;
        case 'deselect': state.sel = null; render(); break;
        case 'back': state.sel = { type: 'room', roomId: room.id }; render(); break;
        case 'edit-room': await editRoom(room); break;
        case 'delete-room':
          if (await confirmSheet(`Delete ${room.name}?`, 'The room and its windows and doors are removed. Undo brings it back.')) {
            pushUndo();
            await deleteRoom(room.id);
            state.rooms = state.rooms.filter((r) => r.id !== room.id);
            state.sel = null;
            render();
          }
          break;
        case 'delete-corner': {
          const j = state.sel.i, n = room.points.length;
          if (n <= 3) break;
          pushUndo();
          room.openings = openingsAfterRemove(room.openings || [], j, n);
          room.points.splice(j, 1);
          state.sel = { type: 'room', roomId: room.id };
          await commit(room);
          render();
          break;
        }
        case 'wall-length': await editWallLength(room, state.sel.i); break;
        case 'add-window': case 'add-door': await addOpening(room, state.sel.i, act === 'add-window' ? 'window' : 'door'); break;
        case 'edit-opening': await editOpening(btn.dataset.o); break;
        case 'floor': await editFloor(); break;
        case 'photo': await photoMenu(); break;
        case 'banner-done':
          if (state.mode === 'movePhoto') await saveFloor(floor());
          setMode('edit');
          render();
          break;
      }
    } catch (err) {
      console.error(err);
      toast('Something went wrong: ' + err.message, { error: true });
    }
  });

  const positive = (v, what) => (!(v > 0) ? `${what} must be a number above 0.` : null);

  async function addRoom() {
    const n = state.rooms.length + 1;
    const { action, values } = await formSheet({
      title: 'New room',
      intro: 'Inside measurements, wall to wall. Make it the bounding box for an L-shaped room and drag a corner in afterwards.',
      fields: [
        { name: 'name', label: 'Name', value: `Room ${n}`, kind: 'text' },
        { name: 'w', label: 'Width (left to right)', value: 4, kind: 'num', unit: 'm' },
        { name: 'd', label: 'Depth (top to bottom)', value: 3, kind: 'num', unit: 'm' },
      ],
      buttons: [{ label: 'Add room', action: 'ok', kind: 'primary' }],
      validate: (v) => positive(v.w, 'Width') || positive(v.d, 'Depth'),
    });
    if (action !== 'ok') return;
    // Place it to the right of what's there, sharing a wall, so it can be slid into place.
    let x = 0, y = 0;
    if (state.rooms.length) {
      const b = bounds(state.rooms.flatMap((r) => r.points));
      x = b[2]; y = b[1];
    } else if (state.below.length) {
      const b = bounds(state.below.flatMap((r) => r.points));
      x = b[0]; y = b[1];
    }
    pushUndo();
    const room = newRoom(state.floorId, values.name.trim() || `Room ${n}`, rect(x, y, clean(values.w), clean(values.d)).map((p) => p.map(clean)));
    state.rooms.push(room);
    await commit(room);
    state.sel = { type: 'room', roomId: room.id };
    ensureVisible(room);
    render();
  }

  function ensureVisible(room) {
    const { w, h } = size();
    const [x0, y0, x1, y1] = bounds(room.points);
    const [a, b] = [toScreen([x0, y0]), toScreen([x1, y1])];
    if (a[0] < 0 || a[1] < 50 || b[0] > w || b[1] > h - panel.offsetHeight - 70) {
      fit();
    }
  }

  async function editRoom(room) {
    const r = isRect(room.points);
    const [x0, y0, x1, y1] = bounds(room.points);
    const fields = [{ name: 'name', label: 'Name', value: room.name, kind: 'text' }];
    if (r) {
      fields.push({ name: 'w', label: 'Width (left to right)', value: clean(x1 - x0), kind: 'num', unit: 'm' });
      fields.push({ name: 'd', label: 'Depth (top to bottom)', value: clean(y1 - y0), kind: 'num', unit: 'm' });
    }
    const { action, values } = await formSheet({
      title: 'Room',
      intro: r ? '' : 'This room has extra corners: set wall lengths by tapping a wall.',
      fields,
      buttons: [{ label: 'Save', action: 'ok', kind: 'primary' }],
      validate: (v) => (r ? positive(v.w, 'Width') || positive(v.d, 'Depth') : null),
    });
    if (action !== 'ok') return;
    pushUndo();
    room.name = values.name.trim() || room.name;
    if (r) room.points = resizeRect(room.points, clean(values.w), clean(values.d));
    await commit(room);
    render();
  }

  async function editWallLength(room, i) {
    const { action, values } = await formSheet({
      title: 'Wall length',
      intro: 'Corner A stays put; corner B moves along the wall. On a square-cornered room the next wall moves with it.',
      fields: [{ name: 'len', label: 'Length A-B', value: clean(edgeLength(room.points, i)), kind: 'num', unit: 'm' }],
      buttons: [{ label: 'Save', action: 'ok', kind: 'primary' }],
      validate: (v) => positive(v.len, 'Length'),
    });
    if (action !== 'ok') return;
    pushUndo();
    room.points = setEdgeLength(room.points, i, values.len);
    await commit(room);
    render();
  }

  async function addOpening(room, i, type) {
    const len = edgeLength(room.points, i);
    const o = newOpening(type, i, 0);
    o.width = Math.min(o.width, clean(len));
    o.offset = clean(round((len - o.width) / 2, GRID));
    pushUndo();
    room.openings = [...(room.openings || []), o];
    await commit(room);
    render();
    await editOpening(o.id, true);
  }

  async function editOpening(id, isNew = false) {
    const room = state.rooms.find((r) => (r.openings || []).some((o) => o.id === id));
    const o = room.openings.find((x) => x.id === id);
    const len = edgeLength(room.points, o.edge);
    const { action, values } = await formSheet({
      title: isNew ? `New ${o.type}` : o.type === 'window' ? 'Window' : 'Door',
      intro: `On wall A-B of ${esc(room.name)} (${formatM(len)} m). Measure from corner A to the near side of the frame.`,
      fields: [
        { name: 'type', label: 'Type', value: o.type, kind: 'select', options: [['window', 'Window'], ['door', 'Door']] },
        { name: 'offset', label: 'From corner A', value: o.offset, kind: 'num', unit: 'm' },
        { name: 'width', label: 'Width', value: o.width, kind: 'num', unit: 'm' },
        { name: 'height', label: 'Height', value: o.height, kind: 'num', unit: 'm' },
        { name: 'sill', label: 'Above the floor', value: o.sill, kind: 'num', unit: 'm' },
      ],
      buttons: [{ label: 'Delete', action: 'delete', kind: 'danger' }, { label: 'Save', action: 'ok', kind: 'primary' }],
      validate: (v) => positive(v.width, 'Width') || positive(v.height, 'Height')
        || (!(v.offset >= 0) ? 'From corner A must be 0 or more.' : null)
        || (!(v.sill >= 0) ? 'Above the floor must be 0 or more.' : null)
        || (v.offset + v.width > len + 0.001 ? `It doesn't fit: the wall is ${formatM(len)} m.` : null)
        || (v.sill + v.height > (floor().height || DEFAULT_HEIGHT) + 0.001 ? `Taller than the ceiling (${formatM(floor().height || DEFAULT_HEIGHT)} m).` : null),
    });
    if (action === 'delete') {
      if (!isNew) pushUndo();
      room.openings = room.openings.filter((x) => x.id !== id);
      await commit(room);
    } else if (action === 'ok') {
      if (!isNew) pushUndo();
      Object.assign(o, { type: values.type, offset: clean(values.offset), width: clean(values.width), height: clean(values.height), sill: clean(values.sill) });
      await commit(room);
    }
    render();
  }

  async function editFloor() {
    const f = floor();
    const empty = !state.rooms.length;
    const { action, values } = await formSheet({
      title: 'Floor',
      fields: [
        { name: 'name', label: 'Name', value: f.name, kind: 'text' },
        { name: 'height', label: 'Ceiling height', value: f.height ?? DEFAULT_HEIGHT, kind: 'num', unit: 'm' },
      ],
      buttons: [
        ...(empty && state.floors.length > 1 ? [{ label: 'Delete floor', action: 'delete', kind: 'danger' }] : []),
        { label: 'Add a floor', action: 'add' },
        { label: 'Save', action: 'ok', kind: 'primary' },
      ],
      validate: (v) => positive(v.height, 'Ceiling height'),
    });
    if (action === 'ok' || action === 'add') {
      f.name = values.name.trim() || f.name;
      f.height = clean(values.height);
      await saveFloor(f);
      renderChips();
    }
    if (action === 'add') await addFloor();
    if (action === 'delete' && await confirmSheet(`Delete ${f.name}?`, 'The floor has no rooms. This cannot be undone.')) {
      if (f.bg?.photoId) await remove('photos', f.bg.photoId);
      await deleteFloor(f.id);
      await load(false);
    }
  }

  async function addFloor() {
    const { action, values } = await formSheet({
      title: 'Add a floor',
      fields: [
        { name: 'where', label: 'Where', value: 'above', kind: 'select', options: [['above', 'Above the top floor (attic)'], ['below', 'Below the ground floor (cellar)']] },
        { name: 'name', label: 'Name', value: 'Attic', kind: 'text' },
      ],
      buttons: [{ label: 'Add floor', action: 'ok', kind: 'primary' }],
    });
    if (action !== 'ok') return;
    const levels = state.floors.map((x) => x.level);
    const level = values.where === 'above' ? Math.max(...levels) + 1 : Math.min(...levels) - 1;
    const f = { id: newId(), name: values.name.trim() || (values.where === 'above' ? 'Attic' : 'Cellar'), level, height: DEFAULT_HEIGHT };
    await saveFloor(f);
    state.floors = await loadFloors();
    state.floorId = f.id;
    await loadFloor();
  }

  // ---------- floor-plan photo ----------
  async function photoMenu() {
    const f = floor();
    if (!f.bg) return pickPhoto();
    const { action, values } = await formSheet({
      title: 'Floor-plan photo',
      intro: `Shown under the ${esc(f.name.toLowerCase())} to trace the rooms over.`,
      fields: [{ name: 'opacity', label: 'Visibility', value: f.bg.opacity ?? 0.5, kind: 'range', min: 0.1, max: 1, step: 0.05 }],
      buttons: [
        { label: 'Remove', action: 'remove', kind: 'danger' },
        { label: 'Replace', action: 'replace' },
        { label: 'Move', action: 'move' },
        { label: 'Set scale', action: 'scale', kind: 'primary' },
      ],
    });
    if (!action) return;
    if (values && action !== 'remove') { f.bg.opacity = values.opacity; await saveFloor(f); render(); }
    if (action === 'scale') startCalibrate();
    if (action === 'move') { setMode('movePhoto', 'Drag the photo into place. Pinch to zoom.'); render(); }
    if (action === 'replace') await pickPhoto();
    if (action === 'remove' && await confirmSheet('Remove the photo?', 'The rooms stay; only the photo underneath goes.', 'Remove')) {
      await remove('photos', f.bg.photoId);
      delete f.bg;
      await saveFloor(f);
      await loadBg();
      render();
    }
  }

  function pickPhoto() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.addEventListener('change', async () => {
      const file = input.files[0];
      if (!file) return;
      try {
        const { blob, w, h } = await shrinkImage(file, 2000);
        const f = floor();
        const old = f.bg;
        const photoId = newId();
        await put('photos', { id: photoId, blob, type: blob.type, kind: 'floorplan' });
        if (old?.photoId) await remove('photos', old.photoId);
        // First guess: the photo is about 12 m wide, placed over the current view.
        const mPerPx = old ? old.mPerPx * (old.w / w) : 12 / w;
        const [vx, vy] = toWorld([20, 60]);
        f.bg = { photoId, x: old ? old.x : clean(vx), y: old ? old.y : clean(vy), w, h, mPerPx, opacity: old?.opacity ?? 0.5 };
        await saveFloor(f);
        await loadBg();
        if (!state.rooms.length) fit();
        render();
        startCalibrate();
      } catch (err) {
        console.error(err);
        toast('Could not read that photo: ' + err.message, { error: true });
      }
    });
    input.click();
  }

  function startCalibrate() {
    state.calib = [];
    setMode('calibrate', 'Set the scale: tap one end of a wall whose length you know (zoom in for precision).');
    render();
  }

  async function calibrateTap(p) {
    state.calib.push(p);
    if (state.calib.length === 1) {
      $('.plan-banner-text').textContent = 'Now tap the other end of that wall.';
      render();
      return;
    }
    render();
    const [a, b] = state.calib;
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const { action, values } = await formSheet({
      title: 'Real length',
      intro: 'How long is that wall in reality? The photo is scaled to match.',
      fields: [{ name: 'len', label: 'Length', value: clean(round(d, 0.01)), kind: 'num', unit: 'm' }],
      buttons: [{ label: 'Set scale', action: 'ok', kind: 'primary' }],
      validate: (v) => positive(v.len, 'Length'),
    });
    if (action === 'ok' && d > 1e-6) {
      const f = floor();
      const k = values.len / d;
      // Scale around the first tapped point so it stays where it is.
      f.bg.mPerPx *= k;
      f.bg.x = a[0] - (a[0] - f.bg.x) * k;
      f.bg.y = a[1] - (a[1] - f.bg.y) * k;
      await saveFloor(f);
      toast('Scale set. Use Move to line the photo up with the grid.');
    }
    setMode('edit');
    render();
  }

  // ---------- 3D view ----------
  let viewer = null;
  const panel3d = $('.panel3d');

  async function setView(v) {
    const want3d = v === '3d';
    for (const b of root.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === v));
    root.querySelector('.plan').classList.toggle('mode-3d', want3d);
    $('.view3d').hidden = !want3d;
    state.is3d = want3d;
    setSetting('mapView', v);
    if (want3d) {
      if (state.mode !== 'edit') setMode('edit');
      await show3d();
    } else {
      render();
    }
  }

  async function show3d() {
    if (!viewer) {
      try {
        const { createViewer } = await import('../view3d/viewer.js');
        viewer = createViewer($('.view3d-stage'), { onPick: renderPanel3d });
      } catch (err) {
        console.error(err);
        toast('The 3D view could not start on this phone: ' + err.message, { error: true, ms: 6000 });
        return setView('2d');
      }
    }
    await viewer.show(state.floorId);
    renderPanel3d(null);
  }

  function renderPanel3d(info) {
    if (!info) {
      panel3d.innerHTML = state.rooms.length || state.below.length
        ? '<p class="hint">One finger turns the house, two fingers zoom and move. Tap a wall, floor, window or door to pick a spot. Floors above this one are hidden.</p>'
        : '<p class="hint">No rooms on this floor yet. Draw them in <b>2D</b> first.</p>';
      return sizePanel3d();
    }
    const names = { wall: 'Wall', floor: 'Floor', ceiling: 'Ceiling', window: 'Window', door: 'Door' };
    let where = '';
    if (info.edge !== undefined) {
      const o = info.openingId && info.room.openings.find((x) => x.id === info.openingId);
      where = `${o ? `in wall A-B, ` : 'wall A-B, '}${formatM(info.along)} m from A, ${formatM(info.pos[2])} m up`;
    } else {
      where = `${info.floor.name}`;
    }
    panel3d.innerHTML = `<div class="panel-head"><div><b>${names[info.kind]}</b> <span class="muted">${esc(info.room.name)}</span></div>
      <button class="icon-btn" data-act="clear-pick" aria-label="Clear">${icon('close')}</button></div>
      <p class="hint">${where}</p>`;
    sizePanel3d();
  }

  function sizePanel3d() {
    root.querySelector('.plan').style.setProperty('--panel3d-h', `${panel3d.offsetHeight}px`);
  }

  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-act=clear-pick]')) { viewer?.clearPick(); renderPanel3d(null); }
  });

  // ---------- keep in step with the rest of the app ----------
  new ResizeObserver(() => {
    const f = floor();
    if (f && !state.fitted[f.id] && size().w) { fit(); state.fitted[f.id] = true; }
    render();
  }).observe(svg);
  document.addEventListener('datachange', async () => {
    state.fitted = {};
    await load(false);
    if (state.is3d) await show3d();
  });

  (async () => {
    await load(false);
    // Open in 3D when there is a house to look at, unless 2D was chosen last time.
    const anyRooms = (await getAll('rooms')).length > 0;
    const last = await getSetting('mapView', null);
    if (anyRooms && last !== '2d') await setView('3d');
  })().catch((err) => {
    console.error(err);
    toast('Could not load the house: ' + err.message, { error: true });
  });

  return { render: () => (state.is3d ? viewer?.render() : render()), reload: () => load(true) };
}

// Downscale a photo so the plan stays light (and backups small). Returns a JPEG blob.
async function shrinkImage(file, maxSide) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  canvas.getContext('2d').drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/jpeg', 0.85));
  return { blob, w, h };
}
