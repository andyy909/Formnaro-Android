import { resolveCadSketch } from "../../src/cad-sketch.js";
import { recoverPhotoSketch } from "./tablet-photo-cad.js";

const mm = (n) => Number(n).toFixed(2).replace(".", ",");
const fmt = (n) => +n.toFixed(4);
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

// Dimensions refer to the unrotated part. A photo trace is a polygon, never infer a drilled diameter.
export function plateGeometry(node) {
  const profile = resolveCadSketch(
    node.photoSketch ?? recoverPhotoSketch(node),
  );
  if (!profile.polygons || profile.elements.some((e) => e.type !== "line"))
    throw Error("Für Kurven die Zeichnung im CAD-Projekt öffnen.");
  let [w, h, t] = node.size;
  const loops = profile.polygons.map((loop) =>
    loop.map((p) =>
      [0, 1].map(
        (k) =>
          node.size[k] *
          (0.5 +
            ((node.mirror?.[k] ?? 1) * (p[k] - profile.center[k])) /
              profile.size[k]),
      ),
    ),
  );
  // Use the long side horizontally on landscape sheets, preserving every metric distance.
  if (h > w) {
    for (const loop of loops)
      for (const p of loop) [p[0], p[1]] = [p[1], w - p[0]];
    [w, h] = [h, w];
  }
  const holes = loops
    .slice(1)
    .map((outline) => {
      const bounds = [0, 1].map((k) => outline.map((p) => p[k]));
      const [x, y] = bounds.map((a) => Math.min(...a));
      return {
        outline,
        x,
        y,
        width: Math.max(...bounds[0]) - x,
        height: Math.max(...bounds[1]) - y,
      };
    })
    .sort((a, b) => a.x - b.x || a.y - b.y);
  return { w, h, t, loops, holes };
}
export function plateDrawing(node) {
  const { w, h, t, loops, holes } = plateGeometry(node);
  const s = [
    10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01, 0.005, 0.002, 0.001,
  ].find((k) => k * w <= 215 && k * h <= 114 && k * (h + t) <= 130);
  if (!s) throw Error("Das Teil ist zu groß für ein Maßblatt.");
  const scale = s >= 1 ? s + ":1" : "1:" + Math.round(1 / s);
  const W = w * s,
    H = h * s,
    T = t * s;
  // Each opening gets two straight chains from its nearest outer edges.
  const sides = [[], [], [], []];
  for (const hole of holes) {
    sides[hole.y + hole.height / 2 > h / 2 ? 0 : 1].push(hole);
    sides[hole.x + hole.width / 2 < w / 2 ? 2 : 3].push(hole);
  }
  const pad = (n, limit) => Math.max(0, n - limit) * 9;
  const paperW = 420 + pad(sides[2].length, 6) + pad(sides[3].length, 6);
  const paperH =
    297 +
    pad(sides[0].length, 5) +
    pad(sides[1].length, 5) +
    Math.max(
      0,
      Math.ceil(H / 2 + T - 56 - (5 - Math.min(sides[1].length, 5)) * 9),
    );
  const x = 210 + pad(sides[2].length, 6) - W / 2,
    y = 135 + pad(sides[0].length, 5) - H / 2;
  const front = y + H + 9 * sides[1].length + 27,
    foot = paperH - 29;
  const parts = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      paperW +
      'mm" height="' +
      paperH +
      'mm" viewBox="0 0 ' +
      paperW +
      " " +
      paperH +
      '" data-paper-scale="' +
      s +
      '" data-focus-x="' +
      (x + W / 2) +
      '" data-focus-y="' +
      (y + H / 2) +
      '">',
    '<rect width="100%" height="100%" fill="white"/><g stroke="#142332" stroke-width=".25" fill="none" stroke-linejoin="round" font-family="Arial,sans-serif">',
  ];
  const path = (d, style = "") =>
    parts.push('<path d="' + d + '" ' + style + "/>");
  const line = (a, b, c, d, style = "") =>
    path("M" + [fmt(a), fmt(b)] + "L" + [fmt(c), fmt(d)], style);
  const label = (a, b, value, size = 3.45, anchor = "start", extra = "") =>
    parts.push(
      '<text x="' +
        fmt(a) +
        '" y="' +
        fmt(b) +
        '" font-size="' +
        size +
        '" text-anchor="' +
        anchor +
        '" stroke="none" fill="#142332" ' +
        extra +
        ">" +
        esc(value) +
        "</text>",
    );
  const rect = (a, b, w, h) =>
    path(
      "M" + [a, b] + "h" + w + "v" + h + "h-" + w + "Z",
      'stroke-width=".48"',
    );
  const bold = 'font-weight="bold"';
  const arrow = (a, b, dir) =>
    path(
      "M0 0L2.65 -.48V.48Z",
      'fill="#142332" stroke="none" transform="translate(' +
        fmt(a) +
        " " +
        fmt(b) +
        ") rotate(" +
        dir +
        ')"',
    );
  const ext = 'stroke="#627887" stroke-width=".18"';
  const textStyle =
    'style="paint-order:stroke;stroke:white;stroke-width:1.0;stroke-linejoin:round"';
  const labels = [];
  function dim(a, b, base, external = 1) {
    if (b - a < 0.0001) return;
    const tight = b - a < 14;
    line(a, base, b, base);
    arrow(a, base, tight ? 180 : 0);
    arrow(b, base, tight ? 0 : 180);
    if (tight) {
      line(a - (external === -1 ? 15 : 3), base, a, base);
      line(b, base, b + (external === 1 ? 15 : 3), base);
    }
    const center = tight ? (external === 1 ? b + 8 : a - 8) : (a + b) / 2;
    labels.push(() => {
      const text = mm((b - a) / s),
        boxW = text.length * 1.94;
      parts.push(
        '<rect x="' +
          fmt(center - boxW / 2) +
          '" y="' +
          fmt(base - 4.45) +
          '" width="' +
          boxW +
          '" height="4" fill="white" stroke="none"/>',
      );
      label(center, base - 1.25, text, 3.25, "middle", textStyle);
    });
  }
  const flush = () => {
    for (const fn of labels) fn();
    labels.length = 0;
  };
  const extent = (p, k) => (k === 0 ? p.x : p.y);
  const length = (p, k) => (k === 0 ? p.width : p.height);
  // Rotate the complete set of vertical dimensions. Text stays parallel to its line.
  for (const k of [0, 1]) {
    const total = k === 0 ? W : H,
      cross = k === 0 ? H : W;
    parts.push(
      '<g transform="translate(' +
        [x, k === 0 ? y : y + H] +
        ")" +
        (k ? " rotate(-90)" : "") +
        '">',
    );
    for (const side of [0, 1]) {
      const dir = side ? 1 : -1,
        edge = side ? cross : 0;
      const near = (p) => extent(p, k) + length(p, k) / 2 < total / (2 * s);
      const span = (p) =>
        near(p) ? extent(p, k) + length(p, k) : total / s - extent(p, k);
      const items = [...sides[2 * k + side]].sort((a, b) => span(a) - span(b));
      let start = 0,
        end = 0;
      items.forEach((p, i) => {
        const a = extent(p, k) * s,
          b = a + length(p, k) * s,
          base = edge + dir * ((k === 0 ? 19 : 18) + i * 9);
        for (const pos of [a, b]) {
          const points = p.outline
            .filter((q) => Math.abs(q[k] * s - pos) < 0.00001)
            .map((q) => (k === 0 ? H - s * q[1] : s * q[0]));
          const at = side ? Math.max(...points) : Math.min(...points);
          line(pos, at + dir * 0.8, pos, base + dir * 1.6, ext);
        }
        if (near(p)) {
          start = base;
          dim(0, a, base, -1);
          dim(a, b, base, 1);
        } else {
          end = base;
          dim(a, b, base, -1);
          dim(b, total, base, 1);
        }
      });
      if (!side) {
        const base = -19 - items.length * 9;
        start = end = base;
        dim(0, total, base);
      }
      if (start) line(0, edge + dir, 0, start + dir * 1.8, ext);
      if (end) line(total, edge + dir, total, end + dir * 1.8, ext);
    }
    flush();
    parts.push("</g>");
  }
  for (const loop of loops)
    path(
      "M" +
        loop.map(([u, v]) => [fmt(x + u * s), fmt(y + H - v * s)]).join("L") +
        "Z",
      'stroke-width=".48"',
    );
  rect(x, front, W, T);
  for (const p of holes)
    for (const u of [p.x, p.x + p.width])
      line(
        x + u * s,
        front,
        x + u * s,
        front + T,
        'stroke-dasharray="1 .55" stroke-width=".18"',
      );
  const d = x + W + 10;
  line(d, front - 6, d, front + T + 6);
  for (const b of [front, front + T]) line(x + W + 1, b, d + 2, b, ext);
  arrow(d, front, -90);
  arrow(d, front + T, 90);
  label(d + 3, front + T / 2 + 1, mm(t));
  rect(7, 7, paperW - 14, paperH - 14);
  line(7, foot, paperW - 7, foot);
  const sep = paperW - 145;
  line(sep, foot, sep, paperH - 7);
  line(sep + 80, foot, sep + 80, paperH - 7);
  label(13, foot + 9, "FORMNARO", 5, "start", bold);
  label(55, foot + 9, String(node.name).slice(0, 42), 4.6, "start", bold);
  label(
    13,
    foot + 16,
    "MarkerCam · Gerundete Modellmaße der Fotokontur. Vor Fertigung am Original prüfen.",
    3.35,
  );
  label(sep + 6, foot + 8, "Draufsicht und Vorderansicht", 3.65, "start", bold);
  label(sep + 6, foot + 16, "Öffnungen · maximale Ausdehnung", 3.25);
  label(sep + 86, foot + 8, "Maßstab " + scale, 4, "start", bold);
  label(sep + 86, foot + 16, "Maße in mm", 3.4);
  return parts.join("") + "</g></svg>";
}
