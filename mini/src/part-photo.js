// Sketch coordinates are in mm, SVG Y points down. Workplane meshes are
// centered unit boxes. Keep the original metric frame when the part is resized.
export function photoFrame({bounds, angle = 0}, {center, size}) {
  const {x,y,width,height} = bounds;
  return {offset:[center[0]-x-width/2, -center[1]-y-height/2],
    size:size.slice(0,2), extent:[width,height], angle};
}

// Include raised tops and project the edge pixels vertically down their sides.
export function photoFace(verts,triangles,k,base=1) {
  const z=base-.5;
  for(let j=k;j<k+3;j++) if(verts[3*triangles[j]+2]<z-Math.min(1e-5,base/4)) return false;
  return true;
}

export function topSurface(data, frame, base=1) {
  const {verts,triangles} = data;
  const {offset,size,extent,angle} = frame;
  const rad = angle*Math.PI/180, cos = Math.cos(rad), sin = Math.sin(rad);
  const positions = [], uv = [];
  for (let k=0; k<triangles.length; k+=3) {
    if (!photoFace(verts,triangles,k,base)) continue;
    for (let j=k; j<k+3; j++) {
      const i = triangles[j]*3;
      positions.push(verts[i],verts[i+1],verts[i+2]);
      const x = verts[i]*size[0]+offset[0], y = -verts[i+1]*size[1]+offset[1];
      uv.push(.5+(x*cos+y*sin)/extent[0], .5+(x*sin-y*cos)/extent[1]);
    }
  }
  return {positions,uv};
}

export function validatePartPhoto(photo) {
  const pair = (p,min) => Array.isArray(p) && p.length===2 &&
    p.every(v => Number.isFinite(v) && v>=min && v<=200000);
  if (!photo || typeof photo.visible !== 'boolean' || !Number.isFinite(photo.angle) ||
      !pair(photo.offset,-200000) || !pair(photo.size,.01) || !pair(photo.extent,.001) ||
      typeof photo.url !== 'string' || photo.url.length>6000000 ||
      !/^data:image\/webp;base64,UklGR[A-Za-z0-9+/]+={0,2}$/.test(photo.url))
    throw Error('Ungültige Fotooberfläche.');
}

export async function makePartPhoto(layer, profile) {
  const bitmap = await createImageBitmap(layer.blob);
  try {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1,1280/Math.max(bitmap.width,bitmap.height));
    // Transparent border prevents the edge pixels smearing beyond a moved photo.
    canvas.width = Math.max(1,Math.round(bitmap.width*scale))+2;
    canvas.height = Math.max(1,Math.round(bitmap.height*scale))+2;
    canvas.getContext('2d').drawImage(bitmap,1,1,canvas.width-2,canvas.height-2);
    const photo = {...photoFrame(layer,profile), visible:layer.visible,
      url:canvas.toDataURL('image/webp',.94)};
    photo.extent[0] *= canvas.width/(canvas.width-2);
    photo.extent[1] *= canvas.height/(canvas.height-2);
    validatePartPhoto(photo);
    return photo;
  } finally { bitmap.close(); }
}
