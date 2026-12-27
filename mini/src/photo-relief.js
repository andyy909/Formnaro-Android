import {fromMesh, matrixArray, meshData, validNode} from './engine/geometry.js';

// XY is relative to the photographed body, origin at the top left. Heights
// in the editor are mm above the original plate, never cumulative.
export function photoAreas(node) {
  return (node.photoRelief?.areas ?? []).map(a => ({...a,h:a.h*node.size[2]}));
}

function checkAreas(areas) {
  if (!Array.isArray(areas) || areas.length > 100)
    throw Error('Maximal 100 Fotobereiche pro Teil.');
  for (const a of areas) {
    if (!a || !['rect','oval'].includes(a.kind) ||
        ![a.x,a.y,a.w,a.d,a.h].every(Number.isFinite) ||
        a.w <= 0 || a.d <= 0 || a.h <= 0 || a.h > 10000 ||
        a.x-a.w/2 < -1e-8 || a.y-a.d/2 < -1e-8 ||
        a.x+a.w/2 > 1+1e-8 || a.y+a.d/2 > 1+1e-8)
      throw Error('Bitte Breite, Tiefe, Position und positive Höhe auf dem Foto prüfen.');
  }
}

export function validatePhotoRelief(node) {
  const r=node.photoRelief;
  if (!r || !node.partPhoto || !r.mesh || !validNode({...node,mesh:r.mesh}) ||
      !r.mesh.verts.length || !r.mesh.triangles.length ||
      !Number.isFinite(r.base) || r.base<=0 || r.base>=1)
    throw Error('Ungültige Fotoplatte.');
  checkAreas(r.areas);
  if (!r.areas.length || Math.abs(r.base+Math.max(...r.areas.map(a=>a.h))-1)>1e-7)
    throw Error('Höhen der Fotobereiche prüfen.');
  return r.mesh.triangles.length/3;
}

export function basePlate(node) {
  if (!node.photoRelief) return node;
  const {photoRelief:r,...base}=node;
  return resizeHeight({...base,mesh:r.mesh},node.size[2]*r.base);
}

// Keep the bottom fixed in world coordinates even on a rotated/mirrored board.
function resizeHeight(node,height) {
  const m=matrixArray({...node,size:[1,1,1]});
  return {...node,size:[node.size[0],node.size[1],height],
    pos:node.pos.map((v,i)=>v+m[8+i]*(height-node.size[2])/2)};
}

export function raisePhoto({Manifold:M,CrossSection:C},node,areas) {
  if (node.locked || node.hidden || !node.solid || node.type!=='import' || !node.partPhoto)
    throw Error('Ein sichtbares, entsperrtes Fototeil wählen.');
  if (node.photoRelief) validatePhotoRelief(node);
  checkAreas(areas);
  const plate=basePlate(node);
  if (!areas.length) return plate;
  if (plate.mesh.verts.some((v,i)=>i%3===2 && Math.abs(Math.abs(v)-.5)>1e-5))
    throw Error('Für Foto anheben ist eine flache Ausgangsplatte nötig.');
  const height=plate.size[2]+Math.max(...areas.map(a=>a.h));
  if (height>10000) throw Error('Die Gesamthöhe ist zu groß.');
  const base=plate.size[2]/height;
  const owned=[];
  function keep(s) { owned.push(s); return s; }
  try {
    // All booleans operate on unit coordinates. Clip each footprint to the
    // original prism, including its through holes and edge cutouts.
    const prism=keep(fromMesh(plate.mesh));
    const foundation=keep(keep(prism.scale([1,1,base])).translate([0,0,(base-1)/2]));
    const pieces=[foundation];
    for (const [i,a] of areas.entries()) {
      if (a.w*plate.size[0]<.01 || a.d*plate.size[1]<.01 || a.h<.01)
        throw Error('Bereich '+(i+1)+' ist kleiner als 0,01 mm.');
      const blank=keep(a.kind==='oval' ? M.cylinder(1,.5,.5,64,true) : M.cube([1,1,1],true));
      const z=base/2+a.h/height;
      const column=keep(keep(blank.scale([a.w,a.d,z])).translate([a.x-.5,.5-a.y,(base+z-1)/2]));
      const piece=keep(M.intersection(prism,column));
      if (piece.status()!=='NoError' || piece.isEmpty() || piece.volume()<=0)
        throw Error('Bereich '+(i+1)+' liegt außerhalb der Platine oder in einer Öffnung.');
      pieces.push(piece);
    }
    const result=keep(M.union(pieces));
    if (result.status()!=='NoError' || result.isEmpty() || result.volume()<=foundation.volume())
      throw Error('Die Markierungen ergeben keinen geschlossenen Aufbau.');
    // The renderer imports the Float32 mesh again. A successful boolean alone
    // does not guarantee that this second triangulation retained every step.
    function verifiedMesh(solid,expected) {
      if (solid.status()!=='NoError'||solid.isEmpty()||solid.genus()!==prism.genus()) return null;
      const mesh=meshData(solid);
      const tolerance=Math.max(1e-8,expected*2e-6);
      if (Math.abs(solid.volume()-expected)>tolerance) return null;
      try {
        const restored=keep(fromMesh(mesh));
        if (!restored.isEmpty() && restored.genus()===prism.genus() &&
            Math.abs(restored.volume()-expected)<=tolerance) return mesh;
      } catch { /* Retry with horizontal sections below. */ }
      return null;
    }
    let mesh=verifiedMesh(result,result.volume());
    if (!mesh) {
      // Adjacent or partly coincident walls can trigger edge swaps when
      // importing the mesh. Unite footprints at each distinct height first.
      const surface=keep(prism.slice(0));
      const footprints=areas.map(a=>{
        const blank=keep(a.kind==='oval' ? C.circle(.5,64) : C.square([1,1],true));
        const shape=keep(keep(blank.scale([a.w,a.d])).translate([a.x-.5,.5-a.y]));
        return {area:keep(surface.intersect(shape)),h:a.h};
      });
      const heights=[...new Set(areas.map(a=>a.h))].sort((a,b)=>a-b);
      const layers=[foundation];
      let at=base,previous=0,expected=foundation.volume();
      for (const h of heights) {
        const active=footprints.filter(a=>a.h>=h).map(a=>a.area);
        const merged=keep(C.union(active));
        const shape=keep(merged.simplify(1e-7));
        const top=base+h/height;
        expected+=merged.area()*(top-at);
        // Slight overlap inside the preceding level avoids coincident caps.
        const bottom=at-Math.min(.01,(at-previous)/4);
        layers.push(keep(keep(shape.extrude(top-bottom)).translate([0,0,bottom-.5])));
        previous=at;at=top;
      }
      const stepped=keep(M.union(layers));
      mesh=verifiedMesh(stepped,expected);
      if (!mesh && stepped.status()==='NoError' && !stepped.isEmpty())
        mesh=verifiedMesh(keep(keep(stepped.asOriginal()).simplify(1e-7)),expected);
      if (!mesh) throw Error('Aufbauten nicht sicher darstellbar. Bitte überlappende Kanten oder sehr kleine Bereiche ändern.');
    }
    const next=resizeHeight(plate,height);
    next.mesh=mesh;
    next.partPhoto={...plate.partPhoto,visible:true};
    next.photoRelief={mesh:plate.mesh,base,areas:areas.map(a=>({...a,h:a.h/height}))};
    // This mesh must no longer match the original flat CAD body's digest.
    delete next.cadWorkplaneSource;
    return next;
  } finally { for (const obj of owned.reverse()) obj.delete(); }
}
