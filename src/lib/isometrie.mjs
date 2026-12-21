// Linien-Isometrien: Modelle aus 3D-Linienzügen und ihre isometrische Projektion.
// Wird im Build (Astro-Komponente, statisches SVG) und im Browser (Bewegung) verwendet. Keine Abhängigkeiten,
// keine Schrift in den Grafiken. Jedes Modell zeigt genau ein Konzept.

const COS30 = Math.cos(Math.PI / 6);
const SIN30 = 0.5;

/** Punkte eines Kreises (Mittelpunkt cx, cy, Höhe z) als geschlossener Linienzug. */
function kreis(cx, cy, z, r, n = 48, von = 0, bis = Math.PI * 2) {
  const punkte = [];
  const voll = Math.abs(bis - von - Math.PI * 2) < 1e-9;
  const schritte = voll ? n : Math.max(2, Math.ceil((n * (bis - von)) / (Math.PI * 2)));
  for (let i = 0; i <= schritte; i += 1) {
    const w = von + ((bis - von) * i) / schritte;
    punkte.push([cx + r * Math.cos(w), cy + r * Math.sin(w), z]);
  }
  return punkte;
}

/** Kanten eines Quaders (Ursprung x, y, z; Maße a, b, c) als Linienzüge. */
function quader(x, y, z, a, b, c) {
  const p = (dx, dy, dz) => [x + dx, y + dy, z + dz];
  return [
    [p(0, 0, 0), p(a, 0, 0), p(a, b, 0), p(0, b, 0), p(0, 0, 0)],
    [p(0, 0, c), p(a, 0, c), p(a, b, c), p(0, b, c), p(0, 0, c)],
    [p(0, 0, 0), p(0, 0, c)],
    [p(a, 0, 0), p(a, 0, c)],
    [p(a, b, 0), p(a, b, c)],
    [p(0, b, 0), p(0, b, c)],
  ];
}

/** Ein Ringsegment (Winkel von–bis, Radien innen/außen, Höhe z bis z + h) als Linienzüge. */
function ringsegment(von, bis, innen, aussen, z, h) {
  const linien = [];
  for (const hoehe of [z, z + h]) {
    const a = kreis(0, 0, hoehe, aussen, 48, von, bis);
    const i = kreis(0, 0, hoehe, innen, 48, von, bis).reverse();
    linien.push([...a, ...i, a[0]]);
  }
  for (const w of [von, bis]) {
    for (const r of [innen, aussen]) {
      const x = r * Math.cos(w);
      const y = r * Math.sin(w);
      linien.push([
        [x, y, z],
        [x, y, z + h],
      ]);
    }
  }
  return linien;
}

/**
 * Hero (Startseite): ein Rotorring aus Magnetsegmenten; drei Segmente sind herausgehoben, ein Kreis am Boden
 * steht für den Weg zurück in neue Magnete.
 */
function rotor() {
  const pfade = [];
  const segmente = 12;
  const luecke = 0.035;
  const gehoben = new Map([
    [1, 30],
    [2, 46],
    [3, 30],
  ]);
  for (let s = 0; s < segmente; s += 1) {
    const von = (s / segmente) * Math.PI * 2 + luecke;
    const bis = ((s + 1) / segmente) * Math.PI * 2 - luecke;
    const hub = gehoben.get(s) ?? 0;
    for (const linie of ringsegment(von, bis, 42, 60, hub, 14)) {
      pfade.push(
        hub > 0
          ? { p: linie, ton: 'akzent', bewegung: { art: 'hub', hoehe: 6, phase: s * 1.3 } }
          : { p: linie },
      );
    }
  }
  // Nabe mit Speichen
  pfade.push({ p: kreis(0, 0, 0, 14) }, { p: kreis(0, 0, 14, 14) });
  for (let k = 0; k < 6; k += 1) {
    const w = (k / 6) * Math.PI * 2;
    pfade.push({
      p: [
        [14 * Math.cos(w), 14 * Math.sin(w), 7],
        [42 * Math.cos(w), 42 * Math.sin(w), 7],
      ],
      ton: 'leise',
    });
  }
  // Rückweg am Boden
  pfade.push({ p: kreis(0, 0, -18, 82, 96), ton: 'akzent', strich: 'gestrichelt' });
  const spitze = Math.PI * 0.62;
  const sx = 82 * Math.cos(spitze);
  const sy = 82 * Math.sin(spitze);
  pfade.push({
    p: [
      [sx + 7 * Math.cos(spitze - 2.2), sy + 7 * Math.sin(spitze - 2.2), -18],
      [sx, sy, -18],
      [sx + 7 * Math.cos(spitze - 0.9), sy + 7 * Math.sin(spitze - 0.9), -18],
    ],
    ton: 'akzent',
  });
  return pfade;
}

/**
 * Technologie: ein Magnetblock (gestrichelter Umriss), dessen Teile auseinanderfallen. Steht für das Aufschließen
 * mit Wasserstoff.
 */
function zerfall() {
  const pfade = [];
  const n = [4, 3, 2];
  const kante = 18;
  const breite = n.map((k) => k * kante);
  const mitte = [breite[0] / 2, breite[1] / 2, breite[2] / 2];
  for (const linie of quader(0, 0, 0, ...breite)) {
    pfade.push({
      p: linie.map(([x, y, z]) => [x - mitte[0], y - mitte[1], z - mitte[2]]),
      ton: 'akzent',
      strich: 'gestrichelt',
    });
  }
  const klein = kante * 0.62;
  for (let i = 0; i < n[0]; i += 1) {
    for (let j = 0; j < n[1]; j += 1) {
      for (let k = 0; k < n[2]; k += 1) {
        const zentrum = [
          (i + 0.5) * kante - mitte[0],
          (j + 0.5) * kante - mitte[1],
          (k + 0.5) * kante - mitte[2],
        ];
        const phase = (i * 7 + j * 3 + k * 5) % 6;
        for (const linie of quader(
          zentrum[0] - klein / 2,
          zentrum[1] - klein / 2,
          zentrum[2] - klein / 2,
          klein,
          klein,
          klein,
        )) {
          pfade.push({
            p: linie,
            bewegung: { art: 'spreizung', zentrum, faktor: 0.55, phase },
          });
        }
      }
    }
  }
  // Boden
  const boden = 46;
  pfade.push({
    p: [
      [-boden * 1.4, -boden, -mitte[2] - 22],
      [boden * 1.4, -boden, -mitte[2] - 22],
      [boden * 1.4, boden, -mitte[2] - 22],
      [-boden * 1.4, boden, -mitte[2] - 22],
      [-boden * 1.4, -boden, -mitte[2] - 22],
    ],
    ton: 'leise',
  });
  return pfade;
}

/** Markt: eine Windturbine; im Generator sitzt ein Magnetring (Akzent). Der Rotor dreht sich langsam. */
function turbine() {
  const pfade = [];
  const hoehe = 120;
  // Turm (verjüngt)
  pfade.push({ p: kreis(0, 0, 0, 7, 32) }, { p: kreis(0, 0, hoehe, 4, 32) });
  for (let k = 0; k < 4; k += 1) {
    const w = (k / 4) * Math.PI * 2 + Math.PI / 4;
    pfade.push({
      p: [
        [7 * Math.cos(w), 7 * Math.sin(w), 0],
        [4 * Math.cos(w), 4 * Math.sin(w), hoehe],
      ],
    });
  }
  // Gondel
  for (const linie of quader(-22, -6, hoehe, 32, 12, 12)) pfade.push({ p: linie });
  // Generator mit Magnetring (Achse entlang x)
  const ring = (r, x) => {
    const pkt = [];
    for (let i = 0; i <= 40; i += 1) {
      const w = (i / 40) * Math.PI * 2;
      pkt.push([x, r * Math.cos(w), hoehe + 6 + r * Math.sin(w)]);
    }
    return pkt;
  };
  pfade.push({ p: ring(9, 10), ton: 'akzent' }, { p: ring(9, 14), ton: 'akzent' });
  for (let k = 0; k < 8; k += 1) {
    const w = (k / 8) * Math.PI * 2;
    pfade.push({
      p: [
        [10, 9 * Math.cos(w), hoehe + 6 + 9 * Math.sin(w)],
        [14, 9 * Math.cos(w), hoehe + 6 + 9 * Math.sin(w)],
      ],
      ton: 'akzent',
    });
  }
  // Nabe und Rotorblätter (drehen um die x-Achse)
  const nabe = [16, 0, hoehe + 6];
  const drehung = { art: 'drehung', zentrum: nabe };
  pfade.push({ p: ring(4, 16).map(([, y, z]) => [18, y, z]), bewegung: drehung });
  for (let b = 0; b < 3; b += 1) {
    const w = (b / 3) * Math.PI * 2;
    const blatt = [
      [0, 0],
      [5, 3],
      [12, 4.5],
      [56, 1.2],
      [58, 0],
      [56, -0.6],
      [12, -2],
      [5, -2.5],
      [0, 0],
    ].map(([l, q]) => {
      const r = 4 + l;
      return [18, r * Math.cos(w) - q * Math.sin(w), hoehe + 6 + r * Math.sin(w) + q * Math.cos(w)];
    });
    pfade.push({ p: blatt, bewegung: drehung });
  }
  // Fundament
  pfade.push({ p: kreis(0, 0, 0, 26, 64), ton: 'leise', strich: 'gestrichelt' });
  return pfade;
}

export const MODELLE = { rotor, zerfall, turbine };

/** Wendet die Bewegung eines Pfads zum Zeitpunkt t (Sekunden) auf einen Punkt an. */
export function bewege(punkt, bewegung, t) {
  if (!bewegung) return punkt;
  const [x, y, z] = punkt;
  if (bewegung.art === 'hub') {
    return [x, y, z + bewegung.hoehe * Math.sin(t * 0.9 + bewegung.phase)];
  }
  if (bewegung.art === 'spreizung') {
    const [cx, cy, cz] = bewegung.zentrum;
    const f = bewegung.faktor * (0.5 - 0.5 * Math.cos(t * 0.8 + bewegung.phase * 0.35));
    return [x + cx * f, y + cy * f, z + cz * f];
  }
  if (bewegung.art === 'drehung') {
    const [, cy, cz] = bewegung.zentrum;
    const w = t * 0.6;
    const dy = y - cy;
    const dz = z - cz;
    return [x, cy + dy * Math.cos(w) - dz * Math.sin(w), cz + dy * Math.sin(w) + dz * Math.cos(w)];
  }
  return punkt;
}

/** Isometrische Projektion nach Drehung um die senkrechte Achse (Winkel theta im Bogenmaß). */
export function projiziere([x, y, z], theta) {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const xr = x * c - y * s;
  const yr = x * s + y * c;
  return [(xr - yr) * COS30, (xr + yr) * SIN30 - z];
}

/** Linienzug als Wert für das Attribut points (gerundet, damit das HTML klein bleibt). */
export function punkteAttribut(pfad, theta, t) {
  return pfad.p
    .map((pkt) => projiziere(bewege(pkt, pfad.bewegung, t), theta))
    .map(([u, v]) => `${u.toFixed(1)},${v.toFixed(1)}`)
    .join(' ');
}

/** Größter Drehwinkel um die senkrechte Achse (Bogenmaß), den die Bewegung im Browser nutzt. */
export const THETA_MAX = 0.42;

/**
 * Sichtfenster (viewBox), das für alle Drehwinkel bis THETA_MAX und alle Bewegungszustände reicht. Ermittelt durch
 * Abtasten im Build; das Ergebnis ist eine feste viewBox.
 */
export function sichtfenster(pfade, rand = 10) {
  let uMin = Infinity;
  let uMax = -Infinity;
  let vMin = Infinity;
  let vMax = -Infinity;
  for (let a = -4; a <= 4; a += 1) {
    const theta = (THETA_MAX * a) / 4;
    for (let k = 0; k <= 60; k += 1) {
      const t = k * 0.35;
      for (const pfad of pfade) {
        for (const pkt of pfad.p) {
          const [u, v] = projiziere(bewege(pkt, pfad.bewegung, t), theta);
          uMin = Math.min(uMin, u);
          uMax = Math.max(uMax, u);
          vMin = Math.min(vMin, v);
          vMax = Math.max(vMax, v);
        }
      }
    }
  }
  // Waagerecht symmetrisch, damit die Grafik beim Drehen mittig bleibt.
  const halb = Math.max(-uMin, uMax) + rand;
  return [-halb, vMin - rand, halb * 2, vMax - vMin + rand * 2].map((w) => Number(w.toFixed(1)));
}
