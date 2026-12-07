# Level review

Open this folder with a local server (`python -m http.server`), then reload `index.html`. Mark a line only after you see it. The node contract test does not replace this pass.

The six user maps in `assets/materials/manifest.json` have an unconfirmed license.

Level 4 is a timed strobe. It does not use the cursor light or stamps.

## Level 0 — T00

- [ ] Spot shows its own unlit texture. What I saw:
- [ ] The teapot shows an unlit texture, not a black silhouette. What I saw:
- [ ] Orbit, pan, zoom, and reset view still work. What I saw:

## Level 1 — T01, T02, T03

- [ ] Directional only and point only look different on Spot. What I saw:
- [ ] Directional only and point only look different on the teapot. What I saw:
- [ ] Lights off is black. Lights on is lit again, and the highlight moves when you orbit. What I saw:
- [ ] The teapot uses a tileable color map, not only the starter brick texture. What I saw:

## Level 2 — T04

- [ ] Only the teapot is shown. What I saw:
- [ ] Swapping starter bricks, Bricks107A, Marble021, and Planks037A changes the color without a reload. What I saw:
- [ ] Tint, color tile, shininess, and specular strength are visible. What I saw:
- [ ] Light color, intensity, enable, position, and range change the lit teapot. What I saw:
- [ ] Normal maps are off. The surface uses the geometric normal. What I saw:

## Level 3 — T05, T06, T07, T08

- [ ] Normal on shows map relief. Normal off matches the smooth lit teapot. The silhouette does not change. What I saw:
- [ ] A matching color and normal looks different from a mismatched pair. What I saw:
- [ ] Color tile and normal tile scale different maps. What I saw:
- [ ] Experimental mode shows bands. Count and offset move them. Normal off or strength 0 removes them. What I saw:
- [ ] The status line names the experimental program after the switch. What I saw:
- [ ] The background is black. Two white lights spin on opposite sides, and there is no Lights switch or orbit toggle. What I saw:

## Level 4 — timed strobe

- [ ] Tile mix and tile count jump on a beat. The teapot is not one static texture. What I saw:
- [ ] Normal relief jumps on its own beat, and some tiles stay flat. What I saw:
- [ ] Two highlights travel on opposite sides of the teapot, and the two light colors stay different. What I saw:
- [ ] No side panel, no mouse-light toggle, and clicks do not stamp. What I saw:
