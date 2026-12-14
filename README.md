# House Map

A phone app for hunting down the cold spots in our 2-floor house, on a simple 3D model of the house. You measure surfaces with an IR thermometer, drop pins, and the app turns the readings into a weather-independent temperature factor, so the coldest spots stand out. On the same 3D map you plan home improvements (status, cost, priority) and check afterwards whether a fix actually worked. Mice are a side note: a simple "mouse sign" pin.

## Version 1 scope

Does:
- Home-screen web app on Android: offline, data on the phone, backup export/import.
- House: 2 floors drawn as rooms on a grid (typed dimensions, or traced over a photo of the floor plan), extruded into a simple 3D view with orbit, zoom and floor switching.
- Pins on walls, floors, ceilings and windows:
  - Cold spot: surface temp + room temp; outdoor temp fetched automatically from Open-Meteo; temperature factor f = (surface - outdoor) / (indoor - outdoor), colour-coded (below ~0.7 = condensation/mould risk).
  - Draught: strength 1-3.
  - Mouse sign: date + note.
  - All: date, note, optional photo.
- Plans: attached to a surface or a group of pins; category, status (idea > planned > in progress > done, plus dropped), cost range + actual amount, DIY / contractor, priority with an automatic impact hint, totals per status, Quick wins list.
- Before/after: done plans flag their pins for re-measuring; on the next cold day a reminder; the plan card shows f before and after.
- Lists: coldest spots, open plans, quick wins.

Doesn't:
- Heat-loss or energy-label calculations, insulation advice, quotes or premium checks, multi-year budgets.
- Live sensors, a real 3D scan of the house.

## Approach

- Installable web app (PWA): open once in Chrome on Android, "Add to home screen". Needs an https address to install (e.g. free GitHub Pages).
- 3D with three.js; the house is stored as rooms per floor and extruded at runtime.
- Data in IndexedDB on the phone, photos included; backup as a JSON/zip export.
- Outdoor temperature from Open-Meteo (free, no key; rough location only).

## Running it

- Live app: https://matti737.github.io/house-map/ (GitHub Pages, served from `main` of the public repo github.com/matti737/house-map). Open it in Chrome on the phone and choose "Add to home screen" / "Install app". Pushing to `main` updates it; the installed app picks up the new version on its next launch.

- On this PC: `powershell -ExecutionPolicy Bypass -File tools/serve.ps1`, then open http://localhost:8080/. Plain HTML/CSS/JS modules, no build step. The offline cache is off on localhost so edits show straight away; open http://localhost:8080/?sw to test it.
- Files: `index.html`, `css/app.css`, `js/app.js` (tabs, backup menu), `js/ui.js` (toast, bottom-sheet forms), `js/house.js` (floors, rooms, windows/doors data), `js/plan/editor.js` (2D house editor in the Map tab), `js/plan/geometry.js` (polygon maths, metres), `js/view3d/house3d.js` (rooms to 3D walls, floors, windows, doors; each mesh knows its surface), `js/view3d/viewer.js` (3D view: turn/zoom, tap a surface), `vendor/three/` (three.js 0.187.0 from the npm package, loaded through the import map in index.html), `js/db.js` (IndexedDB stores: floors, rooms, pins, plans, photos, settings), `js/backup.js` (JSON export/import, photos as data URLs), `sw.js` (offline cache; bump `CACHE` and add new files to `SHELL` when files are added), `manifest.webmanifest`, `icons/` (made by `tools/make-icons.ps1`).

## Build list

- [x] 1. App shell: home-screen web app, offline, tabs Map / Pins / Plans, backup export/import
- [x] 2. House editor: rooms per floor on a grid; optional floor-plan photo as tracing background
- [ ] 3. 3D view (three.js): extruded walls, orbit/zoom, floor switch, tap a surface to get a position
- [ ] 4. Pins: cold (with f), draught, mouse sign; photo; outdoor temp from Open-Meteo
- [ ] 5. Pin colouring by f, filters (type, floor, last 30 days), coldest-spots list
- [ ] 6. Plans: surface/pin link, category, status, cost range + actual, priority with impact hint, totals, Quick wins list
- [ ] 7. Before/after view for done plans, re-measure reminder on the next cold day
- [ ] 8. Measure a first round on a cold morning, tune

## Open questions

- Cost: a range while planning plus the actual amount, or one number?
- Re-measure reminder, or just a flag on the pin?
- Floor plan found yet? Without it, step 2 starts from measured room sizes.

From the Idea Wall note vavwspyis1hrvo7prfgj
