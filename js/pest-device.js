/* Pest chapter, step 3 — the portable device in 3D.
 *
 * Four beats, looped while the step is on screen (tabs jump, dragging turns the model):
 *   0 Device   the closed unit
 *   1 Inside   every layer lifts apart, electronics and wiring included
 *   2 Light    cut in half: LED strips -> diffuser -> sticky trap -> camera
 *   3 Detect   a run recorded on the device, replayed on its own screen
 *
 * What is measured and what is drawn:
 *   - Enclosure, section and light paths come from media/pest/device/device.{json,bin}: the original CAD
 *     (foldbox, node diffuser-broad) and a Monte Carlo trace of it. Units are the CAD's mm, z up.
 *   - The electronics are drawn here at their real outline sizes. The battery, camera and screen sit where
 *     the CAD puts them; the Raspberry Pi's exact hole on the mounting board is an approximation.
 *   - Beat 3 shows the two images the device saved in one run (30 Oct 2026) with that run's counts and time.
 *     The boxes are the device's own; only the playback speed and the running total are staged.
 *
 * window.pestDevice.setActive(bool) is called by the journey engine (landing.js).
 */
(function () {
  'use strict';
  var host = document.getElementById('deviceVisual');
  if (!host) return;
  var BASE = 'media/pest/device/', VER = '?v=20261225a';
  var THREE_URL = new URL('vendor/three-0.170.0/three.module.min.js', document.baseURI).href;
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var caption = document.getElementById('pestCaption');
  var RUN = { gnat: 834, thrips: 16, whitefly: 34, seconds: 26.7, tiles: [15, 10] };
  RUN.total = RUN.gnat + RUN.thrips + RUN.whitefly;

  var BEATS = [
    { tab: 'Device', dur: 5.5, cap: '64 MP camera · Raspberry Pi 5 · Hailo-8L' },
    { tab: 'Inside', dur: 10, cap: 'enclosure from the original CAD · the body folds to 26 mm', short: 'the body folds to 26 mm' },
    { tab: 'Light path', dur: 10, cap: 'ray-traced from the CAD · measured on the device: corners at 88% of centre brightness', short: 'light path, ray-traced from the CAD' },
    { tab: 'Detect', dur: 13.5, cap: 'a run recorded on the device: ' + RUN.total + ' insects in 27 s, played faster here', short: 'recorded on the device · ' + RUN.total + ' in 27 s' },
  ];
  var LABELS = [
    { side: 'R', g: 'screen', at: [8, 112, 238], t: '7″ touchscreen', s: 'capture · detect · count' },
    { side: 'L', g: 'peg', at: [222, 150, 214], t: 'Raspberry Pi 5 + Hailo-8L', s: 'runs the detector on site' },
    { side: 'R', g: 'peg', at: [8, 170, 214], t: 'Battery', s: '4 × 21700 · 72 Wh' },
    { side: 'L', g: 'peg', at: [126, 101, 201], t: '64 MP camera', s: 'looks down through the lid' },
    { side: 'R', g: 'led', at: [24, 166, 183], t: 'LED strips', s: 'one along each long side' },
    { side: 'L', g: 'diffuser', at: [220, 160, 176], t: 'Diffuser', s: 'spreads the light evenly' },
    { side: 'R', g: 'sheet', at: [8, 165, 5], t: 'Sticky trap', s: 'slides in through the side' },
    { side: 'L', g: 'body', at: [238, 188, 110], t: 'Folding box', s: '3D-printed, hinged walls' },
  ];
  LABELS.forEach(function (l) { l.beat = 1; });
  LABELS.push(
    { beat: 2, side: 'L', g: 'led', at: [121, 24, 183], t: 'LED strip', s: 'one along each long side' },
    { beat: 2, side: 'R', g: 'diffuser', at: [121, 146, 177], t: 'Diffuser', s: 'softens the strips' },
    { beat: 2, side: 'L', g: 'peg', at: [121, 88, 193], t: '64 MP camera', s: 'sees the whole trap' },
    { beat: 2, side: 'R', g: 'sheet', at: [119, 150, 6], t: 'Sticky trap', s: 'evenly lit, no hot spots' });
  /* how far each layer lifts, mm */
  var LIFT = { body: 0, sheet: 192, diffuser: 62, led: 96, lid: 130, peg: 214, screen: 266, cover: 326 }, MID = 284;

  /* ---------- DOM ---------- */
  host.innerHTML =
    '<canvas class="dv-canvas" aria-hidden="true"></canvas>' +
    '<svg class="dv-lines" aria-hidden="true"></svg>' +
    '<div class="dv-labels" aria-hidden="true"></div>' +
    '<div class="dv-tabs" role="group" aria-label="Views of the device"></div>';
  var canvas = host.querySelector('canvas'), svg = host.querySelector('svg');
  var labelsBox = host.querySelector('.dv-labels'), tabsBox = host.querySelector('.dv-tabs');
  var tabs = BEATS.map(function (b, i) {
    var e = document.createElement('button');
    e.type = 'button'; e.className = 'dv-tab'; e.innerHTML = '<i></i><span>' + b.tab + '</span>';
    e.addEventListener('click', function () { go(i, true); });
    tabsBox.appendChild(e); return e;
  });
  LABELS.forEach(function (l) {
    l.el = document.createElement('div'); l.el.className = 'dv-label dv-' + l.side;
    l.el.innerHTML = '<b>' + l.t + '</b><span>' + l.s + '</span>';
    labelsBox.appendChild(l.el);
    l.line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline'); svg.appendChild(l.line);
    l.dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle'); l.dot.setAttribute('r', 2.6); svg.appendChild(l.dot);
  });

  /* ---------- state ---------- */
  var active = false, ready = false, loading = false, failed = false, raf = 0;
  var beat = 0, t0 = 0, now = 0, last = 0, held = false;      // held: the visitor picked a tab, so stay on it
  var W = 0, H = 0, compact = false, drag = { yaw: 0, vel: 0, on: false, x: 0 };
  var T, R, scene, cam, stage, root, groups = {}, mats = {}, plane, caps = [], rays, lens, ui, wires = [], key, rim, fill, inner = [], ground, sheetMat, ledMat, lcdMat, edgeM, photo, closeup, trace;
  var cur = null;                                             // current camera / mix values, eased toward the beat's target
  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  var mix = function (a, b, u) { return a + (b - a) * u; };
  var ease = function (u) { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); };

  /* ---------- small builders (all in CAD mm) ---------- */
  function mat(name, color, o) {
    var m = new T.MeshStandardMaterial(Object.assign({ color: color, roughness: .6, metalness: 0 }, o || {}));
    m.clippingPlanes = [plane]; mats[name] = m; return m;
  }
  function box(g, m, w, d, h, x, y, z) {                      // x,y,z = centre of the footprint, bottom of the block
    var b = new T.Mesh(new T.BoxGeometry(w, d, h), m); b.position.set(x, y, z + h / 2);
    b.castShadow = b.receiveShadow = true; g.add(b); return b;
  }
  function cyl(g, m, r, h, x, y, z, axis) {
    var c = new T.Mesh(new T.CylinderGeometry(r, r, h, 28), m); c.position.set(x, y, z);
    if (axis === 'x') c.rotation.z = Math.PI / 2; else if (axis !== 'y') c.rotation.x = Math.PI / 2;
    c.castShadow = c.receiveShadow = true; g.add(c); return c;
  }
  function board(g, tex, w, d, x, y, z, edge) {               // printed circuit board: drawn top, plain edge
    var top = new T.MeshStandardMaterial({ map: tex, roughness: .5 }); top.clippingPlanes = [plane];
    var side = mat('edge' + edge, edge, { roughness: .6 });
    var b = new T.Mesh(new T.BoxGeometry(w, d, 1.5), [side, side, side, side, top, side]);
    b.position.set(x, y, z + .75); b.castShadow = b.receiveShadow = true; g.add(b); return b;
  }
  function draw(w, h, k, fn) {
    var c = document.createElement('canvas'); c.width = w * k; c.height = h * k;
    var x = c.getContext('2d'); x.scale(k, k); fn(x, w, h);
    var t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4; return t;
  }
  function pcb(w, h, base, trace, text, tx, ty, flip) {
    return draw(w, h, 10, function (x) {
      if (flip) { x.translate(w, h); x.rotate(Math.PI); }
      x.fillStyle = base; x.fillRect(0, 0, w, h);
      x.strokeStyle = trace; x.lineWidth = .28;
      var s = 7; var rnd = function () { s = (s * 16807) % 2147483647; return s / 2147483647; };
      for (var i = 0; i < 46; i++) {
        var a = rnd() * w, b = rnd() * h, l = 4 + rnd() * 16;
        x.beginPath(); x.moveTo(a, b); x.lineTo(a + l * .5, b); x.lineTo(a + l * .7, b + l * .2); x.lineTo(a + l * .7, b + l * .6); x.stroke();
      }
      for (i = 0; i < 60; i++) {
        x.fillStyle = i % 3 ? '#23272b' : '#b9a27a';
        x.fillRect(rnd() * (w - 4) + 1, rnd() * (h - 4) + 1, 1 + rnd() * 1.4, .7 + rnd() * .6);
      }
      [[3.5, 3.5], [w - 3.5, 3.5], [3.5, h - 3.5], [w - 3.5, h - 3.5]].forEach(function (p) {
        x.fillStyle = '#d8b65a'; x.beginPath(); x.arc(p[0], p[1], 2.6, 0, 7); x.fill();
        x.fillStyle = '#111'; x.beginPath(); x.arc(p[0], p[1], 1.4, 0, 7); x.fill();
      });
      x.fillStyle = 'rgba(255,255,255,.92)'; x.font = '600 4.2px ui-sans-serif, system-ui, sans-serif'; x.fillText(text, tx, ty);
    });
  }
  function wire(g, m, r, pts) {
    var c = new T.CatmullRomCurve3(pts.map(function (p) { return new T.Vector3(p[0], p[1], p[2]); }), false, 'centripetal');
    var w = new T.Mesh(new T.TubeGeometry(c, 48, r, 8), m); w.castShadow = true; g.add(w); return w;
  }
  function ribbon(g, m, width, pts) {                         // flat cable; its width runs along y
    var c = new T.CatmullRomCurve3(pts.map(function (p) { return new T.Vector3(p[0], p[1], p[2]); }), false, 'centripetal');
    var n = 40, pos = [], idx = [];
    for (var i = 0; i <= n; i++) {
      var p = c.getPoint(i / n); pos.push(p.x, p.y - width / 2, p.z, p.x, p.y + width / 2, p.z);
      if (i < n) idx.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
    }
    var geo = new T.BufferGeometry(); geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals();
    var s = new T.Mesh(geo, m); s.castShadow = true; g.add(s); return s;
  }

  /* ---------- electronics ---------- */
  function electronics() {
    var g = groups.peg;
    var metal = mat('metal', '#c9ced3', { roughness: .32, metalness: .85 }), black = mat('black', '#16191c', { roughness: .55 });
    var gold = mat('gold', '#d6b25a', { roughness: .35, metalness: .8 }), white = mat('white', '#eceff1'), chip = mat('chip', '#25292d', { roughness: .45 });
    var cell = mat('cell', '#e8641f', { roughness: .42 }), grey = mat('grey', '#8b9298', { roughness: .4, metalness: .5 });

    /* Raspberry Pi 5, 85 x 56, on standoffs over the mounting board; M.2 HAT+ with the Hailo-8L module above it */
    var px = 190, py = 152, pz = 203;
    [[-39, -24.5], [19, -24.5], [-39, 24.5], [19, 24.5]].forEach(function (o) {
      cyl(g, gold, 2.4, 6, px + o[0], py + o[1], pz - 3); cyl(g, gold, 2.3, 13, px + o[0], py + o[1], pz + 8);
    });
    board(g, pcb(85, 56, '#1c7a45', '#2f9b5c', 'Raspberry Pi 5', 30, 50), 85, 56, px, py, pz, '#155c35');
    box(g, metal, 17, 17, 2.4, px - 8, py, pz + 1.5); box(g, chip, 13, 10, 1.2, px - 27, py + 2, pz + 1.5);
    box(g, black, 51, 5, 8.5, px - 10, py - 24.5, pz + 1.5);
    box(g, metal, 21, 16, 13.5, px + 34, py - 17, pz + 1.5);
    box(g, metal, 17, 13, 15.5, px + 36, py + 1.5, pz + 1.5); box(g, metal, 17, 13, 15.5, px + 36, py + 19.5, pz + 1.5);
    box(g, metal, 9, 7, 3.2, px - 31, py + 26, pz + 1.5); box(g, metal, 7, 7, 3, px - 17, py + 26, pz + 1.5); box(g, metal, 7, 7, 3, px - 3.5, py + 26, pz + 1.5);
    var hz = pz + 14.5;
    board(g, pcb(65, 56, '#17693c', '#2b8f55', 'M.2 HAT+', 4, 51), 65, 56, px - 10, py, hz, '#125031');
    board(g, pcb(42, 22, '#1d7f49', '#38a866', '', 0, 0), 42, 22, px - 9, py + 2, hz + 3, '#155c35');
    box(g, metal, 15, 15, 1.7, px - 13, py + 2, hz + 4.5);
    var hailo = new T.Mesh(new T.PlaneGeometry(13, 13), new T.MeshStandardMaterial({ roughness: .5, metalness: .4, map: draw(13, 13, 16, function (x) {
      x.fillStyle = '#aeb4b9'; x.fillRect(0, 0, 13, 13); x.fillStyle = '#3a4046'; x.textAlign = 'center';
      x.font = '700 3px ui-sans-serif, system-ui, sans-serif'; x.fillText('HAILO', 6.5, 6.4); x.font = '600 2.1px ui-sans-serif, system-ui'; x.fillText('8L', 6.5, 9.4);
    }) }));
    hailo.material.clippingPlanes = [plane]; hailo.position.set(px - 13, py + 2, hz + 6.25); hailo.rotation.z = Math.PI; g.add(hailo);

    /* battery unit, 86 x 48: four 21700 cells under the power board, switch and sockets at the opening in the wall */
    var ux = 45, uy = 163.5, uz = 236;
    [[-11.2, 201.5], [11.2, 201.5], [-11.2, 223.5], [11.2, 223.5]].forEach(function (o) {
      cyl(g, cell, 10.6, 70, ux, uy + o[0], o[1], 'x'); cyl(g, metal, 7, 72, ux, uy + o[0], o[1], 'x');
    });
    var endp = mat('endp', '#1d4f86', { roughness: .55 }); box(g, endp, 2, 46, 44, ux - 38, uy, 190.6); box(g, endp, 2, 46, 44, ux + 38, uy, 190.6);
    [-11.2, 11.2].forEach(function (o) { [201.5, 223.5].forEach(function (z) { box(g, metal, 1.2, 7, 6, ux + 39.6, uy + o, z - 3); }); });
    [[-39.5, -20.5], [39.5, -20.5], [-39.5, 20.5], [39.5, 20.5]].forEach(function (o) { box(g, gold, 4, 4, 45, ux + o[0], uy + o[1], 190.6); });
    board(g, pcb(86, 48, '#1d4f86', '#2f6cae', 'UPS', 8, 20), 86, 48, ux, uy, uz, '#163d68');
    box(g, grey, 11, 11, 4.5, ux + 8, uy - 6, uz + 1.5); box(g, grey, 11, 11, 4.5, ux - 14, uy + 2, uz + 1.5);
    box(g, metal, 9, 7, 3.2, ux + 20, uy + 21, uz + 1.5); box(g, metal, 13, 12, 6.4, ux + 3, uy + 18.5, uz + 1.5);
    box(g, black, 12, 6, 5.5, ux - 15, uy + 20, uz + 1.5); box(g, black, 3, 5, 2.4, ux - 17, uy + 25, uz + 3);

    /* camera: board on the mounting plate, square module down through its 12.1 mm hole */
    var c = new T.Group(); g.add(c); groups.camera = c;
    var free = [];
    var add = function (m) { free.push(m); return m; };
    add(board(c, pcb(25, 24, '#1b7f49', '#38a866', '', 0, 0), 25, 24, 120, 95, 197.2, '#155c35'));
    add(box(c, black, 11.9, 11.9, 9, 120, 95, 188.4)); add(cyl(c, metal, 4.4, 1, 120, 95, 188));
    var glass = cyl(c, new T.MeshStandardMaterial({ color: '#0a1420', roughness: .08, metalness: .3 }), 3.1, 1.2, 120, 95, 187.7); free.push(glass);
    free.forEach(function (o) {                               // the camera stays whole when the box is cut
      var one = function (m) { m = m.clone(); m.clippingPlanes = null; return m; };
      o.material = Array.isArray(o.material) ? o.material.map(one) : one(o.material);
    });

    /* wiring, as built: camera ribbon, 5 V from the battery's USB-A to the Pi's USB-C, three I2C wires for the gauge */
    var w1 = mat('wireK', '#1b1e21', { roughness: .5 }), w2 = mat('wireY', '#e6b422'), w3 = mat('wireB', '#2f7fd1'), w4 = mat('wireR', '#c93a2f');
    var flat = mat('flat', '#f1f3f4', { side: T.DoubleSide, roughness: .5 });
    wires.push(ribbon(g, flat, 15, [[131, 97, 198.6], [139, 104, 206], [147, 122, 209], [149, 132, 205.6]]));
    wires.push(wire(g, w1, 1.9, [[48, 189, 240], [62, 193, 243], [98, 187, 232], [130, 186, 212], [150, 188, 206], [158, 182, 206]]));
    [w2, w3, w1].forEach(function (m, i) {
      wires.push(wire(g, m, .7, [[84, 146 + i * 2, 238], [104, 138 + i * 2, 232], [132, 126 + i, 226], [156 + i * 3, 127, 219]]));
    });
    wires.push(wire(g, w4, .8, [[110, 101, 191], [108, 112, 200], [134, 124, 216], [170, 127, 220]]));   // LED feed, up through the camera hole

    /* screen: 191 x 115 x 17 module, picture shown through the cover's 161 x 95 window */
    var s = groups.screen;
    box(s, black, 191, 115, 15.6, 98.5, 70, 229.3);
    var back = board(s, pcb(165, 100, '#1d4f86', '#2f6cae', '', 0, 0), 165, 100, 98.5, 70, 227.6, '#163d68'); back.castShadow = false;
    lcdMat = new T.MeshBasicMaterial({ map: ui.tex, toneMapped: false }); lcdMat.clippingPlanes = [plane];
    var lcd = new T.Mesh(new T.PlaneGeometry(161, 95), lcdMat); lcd.position.set(98.5, 70, 245.1); lcd.rotation.z = Math.PI; s.add(lcd);
    var pw = 161 * 562 / 1024, ph = pw * ui.ratio, k = 161 / 1024;
    photo = new T.Mesh(new T.PlaneGeometry(pw, ph), new T.ShaderMaterial({
      uniforms: { a: { value: ui.a }, b: { value: ui.b }, tile: { value: 0 }, n: { value: new T.Vector2(RUN.tiles[0], RUN.tiles[1]) }, dim: { value: 1 } }, clipping: true, clippingPlanes: [plane],
      vertexShader: '#include <clipping_planes_pars_vertex>\nvarying vec2 u0; void main(){ u0=uv; vec4 mvPosition=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mvPosition;\n#include <clipping_planes_vertex>\n}',
      fragmentShader: '#include <clipping_planes_pars_fragment>\nuniform sampler2D a; uniform sampler2D b; uniform float tile; uniform vec2 n; uniform float dim; varying vec2 u0; void main(){\n#include <clipping_planes_fragment>\n' +
        'vec2 g=vec2(u0.x,1.-u0.y)*n; vec2 c=floor(g); float i=c.y*n.x+c.x; vec3 col=i<tile?texture2D(b,u0).rgb:texture2D(a,u0).rgb;' +
        'vec2 e=min(fract(g),1.-fract(g)); float d=min(e.x,e.y); if(abs(i-tile)<.5&&tile>.5&&d<.1) col=d<.05?vec3(.07):vec3(1.); gl_FragColor=vec4(col*dim,1.);\n#include <colorspace_fragment>\n}',
    }));
    photo.position.set(98.5 + 80.5 - (196 + 281) * k, 70 - 47.5 + (68 + 228) * 95 / 604, 245.35); photo.rotation.z = Math.PI; s.add(photo);
    var U0 = 6552 / 8232, V0 = 2240 / 5542, uw = 1680 / 8232, vh = 1280 / 5542;      // where the close-up was cut from the full-size result
    var at = function (u, v) { return [photo.position.x + pw / 2 - u * pw, photo.position.y - ph / 2 + v * ph]; }, c0 = at(U0 + uw / 2, V0 + vh / 2);
    var cw = uw * pw, ch = vh * ph, flatM = function (c) { return new T.MeshBasicMaterial({ color: c, transparent: true, toneMapped: false }); };
    closeup = new T.Group(); closeup.rotation.z = Math.PI; s.add(closeup);
    var edge = new T.Mesh(new T.PlaneGeometry(cw * 1.02, ch * 1.027), flatM('#ffffff')); edge.position.z = -.02; edge.castShadow = true;
    closeup.add(edge, new T.Mesh(new T.PlaneGeometry(cw, ch), new T.MeshBasicMaterial({ map: ui.z, toneMapped: false })));
    /* the patch it came from, outlined on the picture, and two lines out to the enlarged copy */
    var src = new T.BufferGeometry(); src.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(36), 3));
    trace = new T.LineSegments(src, new T.LineBasicMaterial({ color: '#ffffff', transparent: true, toneMapped: false })); trace.frustumCulled = false; s.add(trace);
    closeup.userData = { from: c0, to: [98.5, 153], w: cw, h: ch, k: 84 / cw };
  }

  /* ---------- the device's own screen, English labels ---------- */
  function makeUI(img, res, zoom) {
    var c = document.createElement('canvas'); c.width = 1024; c.height = 604;
    var x = c.getContext('2d'), sig = '';
    var F = 'ui-sans-serif, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
    function btn(y, h, t, on, small) {
      x.fillStyle = on ? '#7ee787' : '#dfe3e6'; x.fillRect(20, y, 156, h);
      x.fillStyle = '#121518'; x.font = (small ? '500 21px ' : '600 29px ') + F; x.textAlign = 'center'; x.fillText(t, 98, y + h / 2 + (small ? 7 : 10));
    }
    function paint(st) {
      var k = [st.press, st.img, st.done, st.msg, st.sec].join('|'); if (k === sig) return; sig = k;
      x.fillStyle = '#d4d8db'; x.fillRect(0, 0, 1024, 604);
      x.fillStyle = '#33383d'; x.fillRect(0, 0, 1024, 60); x.fillRect(8, 68, 180, 456); x.fillRect(766, 68, 250, 456);
      x.fillStyle = '#fff'; x.textAlign = 'left'; x.font = '600 30px ' + F; x.fillText('Pest detection', 20, 40);
      x.textAlign = 'right'; x.font = '500 24px ' + F; x.fillStyle = '#ffd54a'; x.fillText('battery 82%', 1004, 39);
      btn(82, 84, 'Capture', st.press === 1); btn(178, 84, 'Detect', st.press === 2); btn(418, 42, 'Exit', false, true); btn(468, 42, 'Shut down', false, true);
      x.fillStyle = '#f7f8f9'; x.fillRect(196, 68, 562, 456);
      if (!st.img) {
        x.fillStyle = '#8a9197'; x.textAlign = 'center'; x.font = '500 24px ' + F; x.fillText(st.press === 1 ? 'Capturing…' : 'Ready', 477, 306);
      }
      var f = st.done; var rowsT = [['Fungus gnat', RUN.gnat], ['Thrips', RUN.thrips], ['Whitefly', RUN.whitefly], ['Total', RUN.total]];
      rowsT.forEach(function (r, i) {
        var y = 126 + i * 84 + (i === 3 ? 14 : 0);
        if (i === 3) { x.fillStyle = '#5b636a'; x.fillRect(782, y - 52, 218, 2); }
        x.fillStyle = i === 3 ? '#fff' : '#c9d0d5'; x.textAlign = 'left'; x.font = '500 22px ' + F; x.fillText(r[0], 780, y);
        x.fillStyle = '#fff'; x.textAlign = 'right'; x.font = '700 42px ' + F; x.fillText(String(Math.round(r[1] * f)), 1000, y + 5);
      });
      x.fillStyle = '#1c2024'; x.textAlign = 'left'; x.font = '500 23px ' + F; x.fillText(st.msg, 14, 556);
      x.textAlign = 'right'; x.font = '600 23px ui-monospace, Menlo, monospace'; x.fillText(st.sec + ' s', 1008, 556);
      x.fillStyle = '#b9bfc4'; x.fillRect(12, 572, 1000, 20); x.fillStyle = '#2f7d32'; x.fillRect(12, 572, 1000 * st.bar, 20);
      tex.needsUpdate = true;
    }
    var tex = new T.CanvasTexture(c); tex.colorSpace = T.SRGBColorSpace; tex.anisotropy = 8;
    var pic = function (i) { var t = new T.Texture(i); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; t.needsUpdate = true; return t; };
    return { tex: tex, paint: paint, a: pic(img), b: pic(res), z: pic(zoom), ratio: img.height / img.width };
  }
  /* seconds into beat 3 -> what the screen shows. Stage lengths keep the run's own proportions. */
  function uiState(s) {
    var A = 1.7, B = A + 1.9, C = B + .8, D = C + 4.6;          // press capture, photo in, press detect, done
    var n = RUN.tiles[0] * RUN.tiles[1];
    if (s < A) return { press: 0, img: 0, tile: 0, done: 0, msg: 'Slide a sticky trap in and press Capture', sec: '0.0', bar: 0 };
    if (s < B) { var u = (s - A) / (B - A); return { press: 1, img: 0, tile: 0, done: 0, msg: u < .7 ? 'Capturing 64 MP photo…' : 'Finding the sticky trap…', sec: (9.1 * u).toFixed(1), bar: Math.round(u * 30) / 100 }; }
    if (s < C) return { press: s > C - .3 ? 2 : 0, img: 1, tile: 0, done: 0, msg: 'Photo ready', sec: '9.6', bar: .3 };
    if (s < D) {
      var v = (s - C) / (D - C), k = Math.floor(v * n);
      return { press: 0, img: 1, tile: k, done: k / n, msg: 'Detecting on the Hailo-8L · tile ' + k + ' of ' + n, sec: (9.6 + (RUN.seconds - 9.6) * v).toFixed(1), bar: .3 + Math.round(v * 70) / 100 };
    }
    return { press: 0, img: 1, tile: n, done: 1, msg: 'Done: ' + RUN.total + ' insects', sec: RUN.seconds.toFixed(1), bar: 1 };
  }

  /* ---------- light paths ---------- */
  function makeRays(meta) {
    var pos = [], t = [], hue = [], idx = [], X = meta.cut + .8, LENS = [95, 187.5];
    meta.rays.forEach(function (path, ri) {
      var pts = path.concat([LENS]), acc = ri * 37 % 90;
      for (var i = 0; i + 1 < pts.length; i++) {
        var a = pts[i], b = pts[i + 1], dy = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dy, dz), w = i === pts.length - 2 ? .32 : .42;
        var ny = -dz / len * w, nz = dy / len * w, n = pos.length / 3, h = i === pts.length - 2 ? 1 : 0;
        pos.push(X, a[0] + ny, a[1] + nz, X, a[0] - ny, a[1] - nz, X, b[0] + ny, b[1] + nz, X, b[0] - ny, b[1] - nz);
        t.push(acc, acc, acc + len, acc + len); hue.push(h, h, h, h); idx.push(n, n + 1, n + 2, n + 1, n + 3, n + 2); acc += len;
      }
    });
    var g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('t', new T.Float32BufferAttribute(t, 1)); g.setAttribute('hue', new T.Float32BufferAttribute(hue, 1)); g.setIndex(idx);
    var m = new T.ShaderMaterial({
      transparent: true, depthWrite: false, side: T.DoubleSide, uniforms: { time: { value: 0 }, amt: { value: 0 } },
      vertexShader: 'attribute float t; attribute float hue; varying float vt; varying float vh; void main(){ vt=t; vh=hue; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: 'uniform float time; uniform float amt; varying float vt; varying float vh; void main(){ float p=fract((vt-time*120.)/150.); float a=mix(.26,1.,smoothstep(.72,1.,p)); vec3 c=mix(vec3(1.,.72,.26),vec3(.36,.95,.47),vh); gl_FragColor=vec4(c,a*amt*(vh>.5?.75:1.)); }',
    });
    var mesh = new T.Mesh(g, m); mesh.renderOrder = 5; root.add(mesh);
    /* what the camera sees, in the cut plane */
    var s = meta.sheet, f = new T.BufferGeometry();
    f.setAttribute('position', new T.Float32BufferAttribute([X - .3, LENS[0], LENS[1], X - .3, s[2], 5.5, X - .3, s[3], 5.5], 3)); f.setIndex([0, 1, 2]);
    var fm = new T.MeshBasicMaterial({ color: '#7ee787', transparent: true, opacity: 0, depthWrite: false, side: T.DoubleSide });
    var fov = new T.Mesh(f, fm); fov.renderOrder = 4; root.add(fov);
    return { set: function (a, time) { mesh.visible = fov.visible = a > .01; m.uniforms.amt.value = a; m.uniforms.time.value = time; fm.opacity = .1 * a; } };
  }

  /* ---------- build ---------- */
  function build(three, meta, bin, img, res, zoom) {
    T = three;
    R = new T.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
    R.setClearColor(0, 0); R.localClippingEnabled = true; R.shadowMap.enabled = true; R.shadowMap.type = T.PCFSoftShadowMap;
    R.toneMapping = T.NeutralToneMapping;
    scene = new T.Scene(); cam = new T.PerspectiveCamera(24, 1, 50, 9000);
    plane = new T.Plane(new T.Vector3(1, 0, 0), 1e5);

    /* soft studio environment, no image file */
    var env = new T.Scene(); env.add(new T.Mesh(new T.BoxGeometry(20, 20, 20), new T.MeshBasicMaterial({ color: '#59616a', side: T.BackSide })));
    [[0, 9.8, 0, 9, .1, 9, 5], [-9.8, 3, 3, .1, 7, 7, 2.6], [9.8, 2, -2, .1, 6, 6, 1.7], [0, 2, 9.8, 8, 5, .1, 1.6]].forEach(function (l) {
      var m = new T.MeshBasicMaterial(); m.color.setScalar(l[6]); var b = new T.Mesh(new T.BoxGeometry(l[3], l[4], l[5]), m); b.position.set(l[0], l[1], l[2]); env.add(b);
    });
    var pm = new T.PMREMGenerator(R); scene.environment = pm.fromScene(env, .035).texture; pm.dispose();

    key = new T.DirectionalLight('#fff6ea', 2); key.position.set(420, 980, 620); key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -.0005; key.shadow.normalBias = .8; key.shadow.radius = 5;
    Object.assign(key.shadow.camera, { left: -420, right: 420, top: 700, bottom: -300, near: 100, far: 2400 });
    rim = new T.DirectionalLight('#a9c8ff', .8); rim.position.set(-700, 420, -520); fill = new T.DirectionalLight('#ffffff', .8); fill.position.set(-260, 260, 1000); scene.add(key, rim, fill);

    stage = new T.Group(); scene.add(stage);
    root = new T.Group(); root.matrixAutoUpdate = false;      // CAD (x right-to-left, y toward the viewer, z up) -> screen axes
    root.matrix.set(-1, 0, 0, 120, 0, 0, 1, 0, 0, 1, 0, -95, 0, 0, 0, 1); stage.add(root);
    Object.keys(LIFT).forEach(function (k) { groups[k] = new T.Group(); root.add(groups[k]); });

    var shell = mat('shell', '#e6e8e8', { roughness: .58 }), baseM = mat('base', '#1d2023', { roughness: .62 }), cover = mat('cover', '#eceeee', { roughness: .66 });
    var peg = mat('peg', '#aab1b7', { roughness: .6 }), post = mat('post', '#7d858c'), pin = mat('pin', '#2f7d32');
    var diff = mat('diff', '#ffffff', { roughness: .8, emissive: '#ffe7bd', emissiveIntensity: 0 });
    var pick = function (n) {
      return n === 'base' ? baseM : n === 'cover' ? cover : n === 'pegboard' ? peg : n === 'diffuser' ? diff
        : n.indexOf('screen_support') === 0 ? post : n.indexOf('pin_') === 0 ? pin : shell;
    };
    edgeM = new T.LineBasicMaterial({ color: '#6d767e', transparent: true, opacity: .45 }); edgeM.clippingPlanes = [plane];
    var capM = new T.MeshBasicMaterial({ color: '#93d8a3', transparent: true, opacity: 0, side: T.DoubleSide, toneMapped: false });
    meta.parts.forEach(function (r) {
      var g = new T.BufferGeometry(), P = new Int16Array(bin, r.p, r.nv * 3), f = new Float32Array(P.length);
      for (var i = 0; i < P.length; i++) f[i] = P[i] * meta.scale;
      g.setAttribute('position', new T.BufferAttribute(f, 3));
      g.setAttribute('normal', new T.BufferAttribute(new Int8Array(bin, r.n, r.nv * 3), 3, true));
      g.setIndex(new T.BufferAttribute(r.wide ? new Uint32Array(bin, r.i, r.ni) : new Uint16Array(bin, r.i, r.ni), 1));
      var m = new T.Mesh(g, r.kind === 'cap' ? capM : pick(r.name));
      if (r.kind === 'cap') { m.position.x = .12; m.visible = false; m.renderOrder = 2; caps.push(m); } else m.castShadow = m.receiveShadow = true;
      groups[r.group].add(m);
      if (r.kind === 'solid' && r.name !== 'pegboard' && r.name.indexOf('pin_')) groups[r.group].add(new T.LineSegments(new T.EdgesGeometry(g, 38), edgeM));
    });

    /* LED strips on the plate, inside the diffuser's legs */
    ledMat = mat('led', '#fff7e6', { emissive: '#ffd58a', emissiveIntensity: .7 });
    [23.9, 166.1].forEach(function (y) { box(groups.led, ledMat, 196, 10, 2.6, 120, y, 182.3); });

    /* sticky trap: the photo the device took of it, lit by the traced light map in beat 2 */
    var s = meta.sheet, tex = new T.Texture(img); tex.colorSpace = T.SRGBColorSpace; tex.anisotropy = 8; tex.needsUpdate = true;
    var lm = new Uint8Array(meta.light.v.length * 4);
    meta.light.v.forEach(function (v, i) { lm[i * 4] = lm[i * 4 + 1] = lm[i * 4 + 2] = v; lm[i * 4 + 3] = 255; });
    var lt = new T.DataTexture(lm, meta.light.w, meta.light.h); lt.magFilter = lt.minFilter = T.LinearFilter; lt.needsUpdate = true;
    sheetMat = new T.MeshStandardMaterial({ map: tex, lightMap: lt, lightMapIntensity: 0, roughness: .5, side: T.DoubleSide }); sheetMat.clippingPlanes = [plane];
    var sh = new T.Mesh(new T.BoxGeometry(s[1] - s[0], s[3] - s[2], .5), sheetMat); sh.position.set((s[0] + s[1]) / 2, (s[2] + s[3]) / 2, 5.5);
    sh.castShadow = sh.receiveShadow = true; groups.sheet.add(sh);

    ui = makeUI(img, res, zoom); ui.paint(uiState(0));
    electronics();
    rays = makeRays(meta);
    [40, 150].forEach(function (y) { var l = new T.PointLight('#ffcf92', 0, 460, 1.4); l.position.set(70, y, 160); root.add(l); inner.push(l); });

    var gt = draw(600, 540, 1, function (x) {               // blurred footprint; shadowBlur works everywhere, ctx.filter does not
      x.shadowColor = '#000'; x.shadowBlur = 70; x.shadowOffsetX = 2000; x.fillRect(180 - 2000, 175, 240, 190);
      x.shadowBlur = 22; x.globalAlpha = .7; x.fillRect(182 - 2000, 177, 236, 186);
    });
    ground = new T.Mesh(new T.PlaneGeometry(600, 540), new T.MeshBasicMaterial({ map: gt, transparent: true, opacity: .3, depthWrite: false, toneMapped: false }));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -1; scene.add(ground);
    ready = true; if (reduced) active = true; host.classList.add('is-ready'); resize(); theme();
  }

  function theme() {
    if (!ready) return;
    var light = document.documentElement.getAttribute('data-theme') === 'light';
    R.toneMappingExposure = light ? .92 : 1; edgeM.color.set(light ? '#5d666e' : '#8a949c');
    mats.shell.color.set(light ? '#e2e5e5' : '#e6e8e8'); mats.cover.color.set(light ? '#e8ebeb' : '#eceeee');
    paint(true);
  }

  /* ---------- camera per beat ---------- */
  function shot(b, u) {
    /* az 0 = the side with the switch and charging port; +az turns to the viewer's right */
    if (b === 0) return { az: mix(-34, 22, ease(u)), el: 27, y: 118, x: 0, z: 0, h: 372, w: 372, E: 0, cut: 0 };
    if (b === 1) return compact ? { az: mix(30, 44, ease(u)), el: 16, y: MID, x: 0, z: 0, h: 330, w: 650, E: 1, cut: 0 }
                                : { az: mix(-24, 18, ease(u)), el: 23, y: MID - 2, x: 0, z: 0, h: 700, w: 700, E: 1, cut: 0 };
    if (b === 2) return { az: mix(-80, -68, ease(u)), el: 7, y: 124, x: 0, z: 0, h: 300, w: compact ? 300 : 470, E: 0, cut: 1 };
    var end = ease(((reduced ? 1 : u) * BEATS[3].dur - 9.7) / 1.4);      // the count is in: make room for the enlarged patch
    return compact ? { az: 0, el: 70, y: 244, x: 21.5, z: mix(-25, 57, end), h: mix(106, 70, end), w: mix(180, 100, end), E: 0, cut: 0 }
                   : { az: 0, el: mix(70, 66, end), y: 244, x: 21.5, z: mix(-25, 9, end), h: mix(130, 172, end), w: 200, E: 0, cut: 0 };
  }
  function resize() {
    if (!ready) return;
    var b = host.getBoundingClientRect(), w = Math.round(b.width), h = Math.round(b.height); if (!w || !h) return;
    W = w; H = h; compact = w < 560; host.classList.toggle('is-compact', compact);
    R.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); R.setSize(W, H, false);
    cam.aspect = W / H; cam.updateProjectionMatrix(); svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
  }

  var v3 = null;
  function layoutLabels(alpha) {
    var on = alpha > .02 && !compact;
    LABELS.forEach(function (l) { var v = l.beat === beat ? '' : 'none'; l.el.style.display = l.line.style.display = l.dot.style.display = v; });
    labelsBox.style.opacity = svg.style.opacity = on ? alpha : 0; if (!on) return;
    v3 = v3 || new T.Vector3();
    ['L', 'R'].forEach(function (side) {
      var list = LABELS.filter(function (l) { return l.side === side && l.beat === beat; }); if (!list.length) return;
      list.forEach(function (l) {
        v3.set(l.at[0], l.at[1], l.at[2] + groups[l.g].position.z).applyMatrix4(root.matrixWorld).project(cam);
        l.px = (v3.x + 1) / 2 * W; l.py = (1 - v3.y) / 2 * H;
      });
      list.sort(function (a, b) { return a.py - b.py; });
      var gap = 58, top = 26, bottom = H - 74, y = -1e9;
      list.forEach(function (l) { l.y = y = Math.max(l.py, y + gap, top); });
      var over = list[list.length - 1].y - bottom; if (over > 0) for (var i = list.length - 1, lim = bottom; i >= 0; i--, lim -= gap) list[i].y = Math.min(list[i].y, lim);
      list.forEach(function (l) {
        var wide = l.el.offsetWidth || 170, x = side === 'L' ? Math.max(8, W * .02) : W - wide - Math.max(8, W * .02);
        l.el.style.transform = 'translate(' + x.toFixed(1) + 'px,' + (l.y - 19).toFixed(1) + 'px)';
        var ex = side === 'L' ? x + wide + 10 : x - 10, kx = side === 'L' ? ex + 22 : ex - 22;
        l.line.setAttribute('points', ex.toFixed(1) + ',' + l.y.toFixed(1) + ' ' + kx.toFixed(1) + ',' + l.y.toFixed(1) + ' ' + l.px.toFixed(1) + ',' + l.py.toFixed(1));
        l.dot.setAttribute('cx', l.px.toFixed(1)); l.dot.setAttribute('cy', l.py.toFixed(1));
      });
    });
  }

  /* on a phone there is no room for labels: name the layers one by one in the caption instead */
  var ORDER = [0, 1, 2, 3, 4, 5, 6, 7], said = '';
  function say(t) { if (active && caption && t !== said) { said = t; caption.textContent = t; } }

  /* one patch of the result at full resolution, lifted off the picture: the device's own boxes, classes and scores */
  function popOut(q) {
    closeup.visible = trace.visible = q > .001; if (!closeup.visible) return;
    var o = closeup.userData, k = mix(1, o.k, q), x = mix(o.from[0], o.to[0], q), y = mix(o.from[1], o.to[1], q), z = 245.5 + 7 * q;
    closeup.position.set(x, y, z); closeup.scale.setScalar(k);
    var a = o.from, w = o.w / 2, h = o.h / 2, W2 = w * k, H2 = h * k, p = trace.geometry.attributes.position, n = 0;
    var seg = function (x1, y1, z1, x2, y2, z2) { p.setXYZ(n++, x1, y1, z1); p.setXYZ(n++, x2, y2, z2); }, b = 245.6;
    seg(a[0] - w, a[1] - h, b, a[0] + w, a[1] - h, b); seg(a[0] + w, a[1] - h, b, a[0] + w, a[1] + h, b); seg(a[0] + w, a[1] + h, b, a[0] - w, a[1] + h, b); seg(a[0] - w, a[1] + h, b, a[0] - w, a[1] - h, b);
    seg(a[0] - w, a[1] + h, b, x - W2, y - H2, z); seg(a[0] + w, a[1] + h, b, x + W2, y - H2, z); p.needsUpdate = true;
  }

  /* ---------- one frame ---------- */
  function paint(still) {
    if (!ready || !W) return;
    var b = BEATS[beat], s = reduced ? 99 : now - t0, u = clamp(s / b.dur, 0, 1), target = shot(beat, reduced ? .6 : u), k = still || !cur ? 1 : 0;
    if (!cur) cur = Object.assign({}, target, { L: 0, S: 0 });
    var dt = clamp(now - last, 0, .05); last = now;
    var rate = 1 - Math.exp(-dt * 3.4), a = k || rate;
    Object.keys(target).forEach(function (n) { cur[n] = mix(cur[n], target[n], n === 'E' || n === 'cut' ? (k || 1 - Math.exp(-dt * 3)) : a); });
    var E = cur.E, cut = cur.cut;
    if (Math.abs(E - target.E) < .002) E = cur.E = target.E;
    if (Math.abs(cut - target.cut) < .002) cut = cur.cut = target.cut;
    cur.L = mix(cur.L, beat === 2 && cut > .93 ? 1 : 0, k ? 1 : 1 - Math.exp(-dt * 4));

    /* layers lift one after another, top first */
    Object.keys(LIFT).forEach(function (g) { var d = 1 - LIFT[g] / 400; groups[g].position.z = LIFT[g] * ease(clamp((E - d * .22) / (1 - .22), 0, 1)); });
    stage.rotation.z = compact ? -Math.PI / 2 * ease(E) : 0; stage.position.set(compact ? -MID * ease(E) : 0, 0, 0);
    ground.visible = !(compact && E > .02); ground.material.opacity = (document.documentElement.getAttribute('data-theme') === 'light' ? .34 : .9) * (1 - .6 * cur.L);

    /* section: sweep the cut to the middle of the box, then show the cut faces */
    plane.constant = cut > .001 ? mix(128, 0, ease(cut)) : 1e5;
    caps.forEach(function (c) { c.visible = cut > .93; }); if (caps[0]) caps[0].material.opacity = clamp((cut - .93) / .06, 0, 1);
    wires.forEach(function (w) { w.visible = cut < .02; });

    /* studio light down, LEDs up */
    var d = cur.L, lt = document.documentElement.getAttribute('data-theme') === 'light'; key.intensity = mix(lt ? 2 : 1.75, .16, d); rim.intensity = mix(.8, .1, d); fill.intensity = mix(lt ? 1.25 : .5, .05, d); scene.environmentIntensity = mix(lt ? .62 : .5, .1, d);
    ledMat.emissiveIntensity = mix(.7, 3.2, d); mats.diff.emissiveIntensity = .75 * d; sheetMat.lightMapIntensity = 2.6 * d;
    inner.forEach(function (l) { l.intensity = 1150 * d; }); lcdMat.color.setScalar(mix(1, .35, d)); photo.material.uniforms.dim.value = mix(1, .35, d);
    rays.set(d, now);

    /* the screen idles on the finished result except while the run is replayed */
    var st = beat === 3 ? uiState(reduced ? 99 : s - .4) : uiState(99); ui.paint(st); photo.visible = !!st.img; popOut(beat === 3 && st.done === 1 ? ease((s - 9.7) / 1.1) : 0); photo.material.uniforms.tile.value = st.tile;

    /* frame it */
    var f = Math.tan(cam.fov * Math.PI / 360), room = compact ? .86 : .9;
    var dist = Math.max(cur.h / 2 / f, cur.w / 2 / (f * cam.aspect)) / room;
    var az = (cur.az + drag.yaw) * Math.PI / 180, el = cur.el * Math.PI / 180;
    var cy = compact ? mix(cur.y, 0, ease(E)) : cur.y;
    cam.near = Math.min(50, dist * .25); cam.far = dist + 3000; cam.updateProjectionMatrix();
    cam.position.set(cur.x + Math.sin(az) * Math.cos(el) * dist, cy + Math.sin(el) * dist, cur.z + Math.cos(az) * Math.cos(el) * dist);
    cam.lookAt(cur.x, cy, cur.z);
    cam.setViewOffset(W, H, 0, compact ? H * .07 : H * .035, W, H);     // leave room for the tabs
    scene.updateMatrixWorld(); R.render(scene, cam);
    layoutLabels(beat === 1 ? clamp((E - .86) / .12, 0, 1) : beat === 2 ? clamp((d - .5) / .4, 0, 1) : 0);

    tabs.forEach(function (e, i) { e.classList.toggle('on', i === beat); e.firstChild.style.transform = 'scaleX(' + (i === beat && !held && !reduced ? u.toFixed(3) : i === beat ? 1 : 0) + ')'; });
    if (compact && beat === 1 && E > .8) { var n = ORDER[Math.min(ORDER.length - 1, Math.floor(clamp((s - 1.4) / (b.dur - 1.8), 0, .999) * ORDER.length))]; say(LABELS[n].t + ' · ' + LABELS[n].s); } else say(compact && b.short || b.cap);
    host.setAttribute('data-beat', beat);
  }

  function go(i, byHand) {
    beat = i; t0 = now; held = !!byHand; drag.vel = 0;
    if (reduced && active) paint(true);                       // no motion: show the beat's finished state
  }
  function frame(ms) {
    raf = 0; if (!active || !ready || document.hidden) return;
    var n = ms / 1000; now = now && n - now < .5 && n > now ? n : (t0 += n - now, last = n, n);
    if (!drag.on) { drag.yaw += drag.vel; drag.vel *= .93; if (now - drag.t > 2.5) drag.yaw *= .97; }
    if (now - t0 > BEATS[beat].dur) { if (held && beat !== 3) t0 = now - BEATS[beat].dur; else if (held) t0 = now; else go((beat + 1) % BEATS.length); }
    paint(); raf = requestAnimationFrame(frame);
  }
  function start() { if (active && ready && !raf && !reduced) raf = requestAnimationFrame(frame); else if (active && ready) paint(true); }

  /* ---------- drag to turn; vertical swipes still scroll the page ---------- */
  canvas.addEventListener('pointerdown', function (e) { drag.on = true; drag.x = e.clientX; drag.vel = 0; drag.t = now; });
  window.addEventListener('pointermove', function (e) {
    if (!drag.on) return; var dx = e.clientX - drag.x; drag.x = e.clientX; drag.vel = -dx * .28; drag.yaw += drag.vel; drag.t = now; if (reduced) paint(true);
  });
  ['pointerup', 'pointercancel'].forEach(function (n) { window.addEventListener(n, function () { drag.on = false; drag.t = now; }); });

  /* ---------- load late: 3D library and assets only when the chapter is close ---------- */
  function image(src) { return new Promise(function (ok, no) { var i = new Image(); i.onload = function () { ok(i); }; i.onerror = no; i.src = src; }); }
  function load() {
    if (loading || ready || failed) return; loading = true;
    Promise.all([import(THREE_URL), fetch(BASE + 'device.json' + VER).then(function (r) { return r.json(); }), fetch(BASE + 'device.bin' + VER).then(function (r) { return r.arrayBuffer(); }),
      image(BASE + 'sheet.jpg' + VER), image(BASE + 'sheet_result.jpg' + VER), image(BASE + 'sheet_zoom.jpg' + VER)])
      .then(function (a) {
        /* building the scene takes one long task, so wait until the page has stopped scrolling for a moment */
        return new Promise(function (ok, no) {
          var quiet = performance.now(), mark = function () { quiet = performance.now(); };
          window.addEventListener('scroll', mark, { passive: true });
          (function wait() {
            if (performance.now() - quiet < 260) return setTimeout(wait, 90);
            window.removeEventListener('scroll', mark);
            try { var b0 = performance.now(); build(a[0], a[1], a[2], a[3], a[4], a[5]); host.setAttribute('data-build-ms', Math.round(performance.now() - b0)); start(); ok(); } catch (e) { no(e); }
          })();
        });
      })
      .catch(function (e) { failed = true; host.classList.add('is-failed'); if (window.console) console.warn('device visual:', e); });
  }
  var near = new IntersectionObserver(function (es) { if (es.some(function (e) { return e.isIntersecting; })) { near.disconnect(); load(); } }, { rootMargin: '100% 0px' });
  near.observe(document.getElementById('pest') || host);
  new ResizeObserver(function () { resize(); if (ready && active) paint(true); }).observe(host);
  new MutationObserver(theme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  document.addEventListener('visibilitychange', start);

  window.pestDevice = {
    setActive: function (on) {
      if (reduced) on = true;                                 // that layout shows every step at once
      if (on === active) return; active = on;
      if (on) { load(); said = ''; if (!held) { beat = 0; t0 = now; cur = null; } start(); } else { said = ''; if (raf) { cancelAnimationFrame(raf); raf = 0; } }
    },
    /* for the checks in scripts/: freeze a beat at a given second */
    _seek: function (b, s) { active = true; beat = b; now = 1000 + s; t0 = 1000; last = now; cur = null; paint(true); return ready; },
  };
})();
