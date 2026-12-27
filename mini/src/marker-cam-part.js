import {resolveCadSketch} from '../../src/cad-sketch.js';

const point = p => Array.isArray(p) && p.length === 2 && p.every(n => Number.isFinite(n) && Math.abs(n) <= 5000);
const distance = (a,b) => Math.hypot(a[0]-b[0], a[1]-b[1]);

function deviation(point, start, end) {
  const dx = end[0]-start[0], dy = end[1]-start[1];
  const x = point[0]-start[0], y = point[1]-start[1];
  const t = Math.max(0, Math.min(1, (x*dx+y*dy)/(dx*dx+dy*dy || 1)));
  return Math.hypot(x-t*dx, y-t*dy);
}

// Split the worst chord across all loops first, reserving three edges per opening.
function chord(ring, from, to) {
  const start = ring[from], end = ring[to % ring.length];
  let error = 0, split;
  for (let i=from+1; i<to; i++) {
    const gap = deviation(ring[i], start, end);
    if (gap > error) { error = gap; split = i; }
  }
  return {ring, from, to, start, end, error, split};
}

function refine(edges) {
  const worst = edges.reduce((a,b) => a.error >= b.error ? a : b);
  const {ring, from, to, split} = worst;
  if (!split) throw Error('Entartete MarkerCam-Kontur.');
  edges.splice(edges.indexOf(worst), 1, chord(ring,from,split), chord(ring,split,to));
}

// A one-pixel return may straddle the start of the closed trace. Start on a
// unique run and match coordinates exactly, only inside this particular ring.
function trimReturns(points, removed) {
  const seen = new Set(), repeated = new Set();
  for (const p of points) {
    const key = p.join(',');
    if (seen.has(key)) repeated.add(key);
    seen.add(key);
  }
  if (!repeated.size) return points;
  const first = points.findIndex((_,i) => i >= 1 && i+1 < points.length &&
    points.slice(i-1,i+2).every(q => !repeated.has(q.join(','))));
  if (first < 0) return points;
  const ring = [], dropped = [];
  for (const p of points.slice(first).concat(points.slice(0,first))) {
    let back = 0;
    for (let k=ring.length-1; k>=0 && k>=ring.length-4; k--) {
      if (distance(p,ring[k]) > .11) break;
      if (p[0] === ring[k][0] && p[1] === ring[k][1]) {
        back = ring.length-k;
        break;
      }
    }
    if (back) dropped.push(...ring.splice(ring.length-back+1));
    else ring.push(p);
  }
  if (ring.length < 3 || !dropped.length) return points;
  removed.set(ring,dropped);
  return ring;
}

// Several short returns can form a longer spur. Measure the discarded pixels
// against the final lines of their own loop, including the simplification error.
function checkReturns(edges, removed, pin = false) {
  let error = 0;
  for (const [ring,points] of removed) {
    let lines = edges.filter(e => e.ring === ring);
    for (const p of points) {
      let gap = Infinity;
      for (const line of lines) gap = Math.min(gap, deviation(p,line.start,line.end));
      error = Math.max(error,gap);
      if (gap <= .30 || !pin) continue;
      // Keep the nearest measured vertex as a mandatory break in this chord.
      // The next pass checks the resulting edges again against every sample.
      const nearest = ring.reduce((a,b) => distance(a,p) < distance(b,p) ? a : b);
      const split = ring.indexOf(nearest);
      const edge = edges.find(e => e.ring === ring && e.from < split && split < e.to);
      if (edges.length === 480 || !edge || distance(nearest,p) > .30) return gap;
      edges.splice(edges.indexOf(edge), 1, chord(ring,edge.from,split), chord(ring,split,edge.to));
      lines = edges.filter(e => e.ring === ring);
    }
  }
  return pin && error > .30 ? checkReturns(edges,removed) : error;
}

// Source-ring order, before sketch simplification. Report transmission separately from accuracy.
function sourceQuality(value, count, warning) {
  if (value == null) return null;
  const unknown = {note:'Konturstatus unvollständig. Foto prüfen.',review:true};
  if (value.version !== 1 || !Array.isArray(value.rings) || value.rings.length !== count) return unknown;
  const review = [], tentative = [], supported = [];
  for (const [i,r] of value.rings.entries()) {
    if (!r || r.index !== i || !['PROVISIONAL','REVIEW','SUPPORTED'].includes(r.status)) return unknown;
    if (i === 0 && (r.status === 'SUPPORTED' || r.evidence !== 'NONE')) return unknown;
    if (warning || r.status === 'REVIEW') review.push(i);
    else if (r.status === 'SUPPORTED' && ['CLEAR','PHASE'].includes(r.evidence))
      supported.push(i + (r.evidence === 'PHASE' ? ' P48' : ' LED'));
    else if (r.status === 'PROVISIONAL' && ['NONE','ONE'].includes(r.evidence)) tentative.push(i);
    else return unknown;
  }
  const numbers = list => list.map(n=>n===0?'außen':n).join(', ');
  const note = [review.length && 'Prüfen · '+numbers(review),
    tentative.length && 'Vorläufig · '+numbers(tentative),
    supported.length && 'Durchlicht plausibel · '+numbers(supported)].filter(Boolean).join(' / ');
  return {note,review:review.length>0};
}

export function markerCamPart({rings, corners, warning, objectHeightMm, contourQuality}, blob) {
  if (!Array.isArray(rings) || !rings.length || rings.length > 64 ||
      !rings.every(r => Array.isArray(r) && r.length >= 3 && r.every(point)) ||
      rings.reduce((n,r) => n+r.length,0) > 16000) throw Error('Ungültige oder zu komplexe MarkerCam-Kontur.');
  if (blob && (!Array.isArray(corners) || corners.length !== 3 || !corners.every(point)))
    throw Error('Fotoposition fehlt.');
  const xs = rings[0].map(p => p[0]), ys = rings[0].map(p => p[1]);
  const [a,b,c] = blob ? corners : [[Math.min(...xs),Math.min(...ys)],
    [Math.max(...xs),Math.min(...ys)], [Math.min(...xs),Math.max(...ys)]];
  const width = distance(a,b), height = distance(a,c);
  const ux = b[0]-a[0], uy = b[1]-a[1], vx = c[0]-a[0], vy = c[1]-a[1];
  const det = ux*vy-uy*vx;
  if (width < .01 || height < .01 || det < .9999*width*height) throw Error('Ungültiger Fotomaßstab.');
  // The CAD Y axis points up, the SVG image's Y axis points down.
  const contours = rings.map(points => points.map(([x,y]) => [
    width * (((x-a[0])*vy-(y-a[1])*vx)/det - .5),
    height * (.5-((y-a[1])*ux-(x-a[0])*uy)/det),
  ]));
  const hasHeight = Number.isFinite(objectHeightMm) && objectHeightMm >= .01 && objectHeightMm <= 10000;
  const thickness = hasHeight ? String(objectHeightMm) : '3';
  let result = approximate(contours, thickness);
  if (!result.accepted) {
    const removed = new Map();
    const cleaned = contours.map(ring => trimReturns(ring,removed));
    if (removed.size) result = approximate(cleaned, thickness, removed);
  }
  if (!result.accepted) {
    if (/überschneiden|berühren/.test(result.failure.message))
      throw Error('MarkerCam-Aufnahme: Die erkannten Konturen überschneiden oder berühren sich. Bitte Ränder und Öffnungen im Messfoto prüfen.');
    throw result.failure;
  }
  const {sketch, error} = result.accepted;
  const photo = blob && {blob, bounds:{x:-width/2,y:-height/2,width,height},visible:true};
  const notes = (warning ? 'Foto prüfen · ' : '') + (rings.length-1) + ' Öffnungen · Liniennäherung bis ' +
    (Math.ceil(error*100)/100).toFixed(2).replace('.',',') + ' mm · ' +
    (hasHeight ? 'Dicke ' + thickness.replace('.', ',') + ' mm' : 'Keine Messhöhe – Vorgabe 3 mm prüfen');
  // Plate coordinates of the local sketch origin. A crop can be off-centre
  // by a fraction of a pixel, so use its corners rather than the contour box.
  const placement = {origin:[(b[0]+c[0])/2,(b[1]+c[1])/2], u:[ux/width,uy/width], v:[vx/height,vy/height]};
  const quality = sourceQuality(contourQuality,rings.length,warning);
  return {name:'MarkerCam-Teil', sketch, photo, placement,
    notes:quality ? quality.note + ' · ' + notes : notes,
    qualityNote:quality?.note, review:quality?.review === true};
}

function approximate(contours, thickness, removed) {
  const edges = contours.flatMap(ring => {
    const initial = [chord(ring,0,ring.length)];
    refine(initial);
    refine(initial);
    return initial;
  });
  let accepted, failure;
  for (const tolerance of [.30, .22, .15, .12, .09, .06]) {
    while (edges.length < 480 && edges.some(e => e.error > tolerance)) refine(edges);
    try {
      const error = removed ? checkReturns(edges, removed, true) : 0;
      if (error > .30) throw Error('MarkerCam-Aufnahme: Kontur weicht um mehr als 0,30 mm ab.');
      accepted = validatedProfile(edges, thickness);
      accepted.error = Math.max(accepted.error,error);
    } catch (error) {
      failure = error;
    }
    if (edges.length === 480 || (accepted && edges.every(e => e.error <= .10))) break;
  }
  return {accepted, failure};
}

function validatedProfile(edges, thickness) {
  const error = Math.max(...edges.map(e => e.error));
  if (error > .3) throw Error('Kontur für 480 Skizzenelemente zu komplex. Bitte Aufnahme prüfen.');
  const elements = [], loops = [];
  let previous;
  for (const {ring,start,end} of edges) {
    if (previous !== ring) {
      loops.push({id:'loop-'+loops.length, role:previous ? 'hole' : 'outer', elements:[]});
      previous = ring;
    }
    const id = 'edge-'+elements.length;
    elements.push({type:'line',id,start,end});
    loops.at(-1).elements.push(id);
  }
  const sketch = {version:2,kind:'profile',variables:[],dimensions:{height:thickness},elements,loops};
  resolveCadSketch(sketch);
  return {sketch,error};
}
