// The house: floors and the rooms drawn on them.
//
// floor: { id, name, level, height, bg? }
//   level  - 0 = ground floor, 1 = first floor, -1 = cellar ...
//   height - floor-to-ceiling height in metres (used for the 3D walls)
//   bg     - floor-plan photo to trace over: { photoId, x, y, mPerPx, w, h, opacity }
//            (x, y = plan position of the photo's top-left corner in metres; w, h in pixels)
// room:  { id, floorId, name, points: [[x, y], ...], openings: [...] }
//   points   - corners in metres, in order
//   openings - windows and doors: { id, type: 'window'|'door', edge, offset, width, height, sill }
//              edge = wall index (points[edge] -> points[edge+1]); offset = metres from that
//              wall's first corner to the near side of the opening; sill = height above the floor.

import { getAll, put, remove, newId } from './db.js';

export const DEFAULT_HEIGHT = 2.5;
export const OPENING_DEFAULTS = {
  window: { width: 1.0, height: 1.2, sill: 0.9 },
  door: { width: 0.9, height: 2.1, sill: 0 },
};

export async function loadFloors() {
  let floors = await getAll('floors');
  if (!floors.length) {
    floors = [
      { id: newId(), name: 'Ground floor', level: 0, height: DEFAULT_HEIGHT },
      { id: newId(), name: 'First floor', level: 1, height: DEFAULT_HEIGHT },
    ];
    for (const f of floors) await put('floors', f);
  }
  return floors.sort((a, b) => a.level - b.level);
}

export function saveFloor(floor) {
  return put('floors', floor);
}

export function deleteFloor(id) {
  return remove('floors', id);
}

export async function loadRooms(floorId) {
  return (await getAll('rooms')).filter((r) => r.floorId === floorId);
}

export function saveRoom(room) {
  return put('rooms', room);
}

export function deleteRoom(id) {
  return remove('rooms', id);
}

export function newRoom(floorId, name, points) {
  return { id: newId(), floorId, name, points, openings: [] };
}

export function newOpening(type, edge, offset) {
  return { id: newId(), type, edge, offset, ...OPENING_DEFAULTS[type] };
}

// Keep window/door wall indices right when a corner is added or removed.
export function openingsAfterInsert(openings, edgeIndex, splitAt) {
  return openings.map((o) => {
    if (o.edge > edgeIndex) return { ...o, edge: o.edge + 1 };
    if (o.edge === edgeIndex && o.offset >= splitAt) return { ...o, edge: o.edge + 1, offset: o.offset - splitAt };
    return o;
  });
}

// Removing corner j merges walls j-1 and j; openings on those two walls are dropped.
export function openingsAfterRemove(openings, j, n) {
  const prev = (j - 1 + n) % n;
  return openings
    .filter((o) => o.edge !== j && o.edge !== prev)
    .map((o) => (o.edge > j ? { ...o, edge: o.edge - 1 } : o));
}
