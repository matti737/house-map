# Background for Claude Code sessions

## What this is and who uses it

A personal tool for one person (the owner of the house), used on their Android phone. It maps cold spots and draughts in their 2-floor house on a simple 3D model, and doubles as a home improvement planner. The app is called House Map (it started as "Matti Vs The Mice", a joke from the original idea: mice + cold; the repo, folder and internal storage ids still use that name). In practice the cold-spot hunting is the main feature and mice are only a minor pin type.

## Decisions already made (from the Idea Wall thread)

- Practical tool, not a game.
- House with 2 floors. A floor plan may turn up; if not, rooms are entered from measured sizes.
- Single user, single phone. No accounts, no server, no sync.
- 3D is in v1: it was the original idea. Keep it simple (extruded rooms), not photo-realistic.
- Measuring with an IR thermometer the user is buying. Cold pins store surface temp + room temp; outdoor temp comes from Open-Meteo for that moment.
- Temperature factor f = (surface - outdoor) / (indoor - outdoor). Below about 0.7 is the usual condensation/mould rule of thumb; colour pins by f.
- Draught pins have a strength 1-3. Mouse pins are just date + note (mice are sporadic, probably in the living-room ceiling).
- Plans: one job on the house, attached to a surface or a group of pins. Category (draught-proofing, insulation, windows/doors, heating, mouse-proofing, other), status (idea > planned > in progress > done, plus dropped), cost range while planning + actual when done, DIY/contractor switch, priority set by the user plus an automatic impact hint from linked pins (worst f + draught strength). Quick wins list = high impact, low cost.
- After a plan is done: linked pins get a re-measure flag; on the next cold day (outdoor at least 10 degrees below indoor, from the forecast) a reminder; plan card shows f before and after.
- Units: metric, EUR, Celsius.
- Hosting: GitHub Pages from the public repo matti737/matti-vs-the-mice (branch `main`, root). The repo is public, so never commit house data, backups, photos or the location.

## Constraints and things that are out of scope

- Home-screen web app (PWA) on Android, offline, data stays on the phone with backup export/import. Needs https hosting for install (e.g. GitHub Pages).
- No energy calculations, insulation advice, quotes or premium checks: the app records and compares, it doesn't advise.
- No live sensors or 3D scanning in v1 (most Android phones lack a depth sensor anyway).
- Open-Meteo needs only a rough location; don't store or send more than that.

## Working rule

When a step in README.md's build list is finished, tick its checkbox so progress stays visible on the Idea Wall.

Notes from the Idea Wall: the user leaves notes for this project on Idea Wall note vavwspyis1hrvo7prfgj from their phone. When they ask to check the wall (or for notes or updates from the wall), use the wall-notes skill to bring the new ones into the project.
