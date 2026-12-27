import {cadDrawingId, createCadDrawingSheet} from '../../src/cad-drawing-data.js';
import {autoDimensionCadDrawing} from '../../src/cad-drawing-auto-dimensions.js';
import {cadDrawingSvg} from '../../src/cad-drawing-export.js';

export function createTabletDrawingSheet({name, targetId, views}, addBoreDimension = false) {
  const slots = views.length === 4 ? [[80,53],[217,53],[80,128],[217,128]]
    : [[53,82],[148.5,82],[244,82]];
  const maxWidth = views.length === 4 ? 110 : 82;
  const maxHeight = views.length === 4 ? 48 : 118;
  const scale = Math.min(4, ...views.flatMap(({projection:{bounds:{min,max}}}) => [
    maxWidth / Math.max(max[0] - min[0], 0.01), maxHeight / Math.max(max[1] - min[1], 0.01),
  ]));
  const sheet = createCadDrawingSheet({name, scale});
  sheet.views = views.map(({kind, section, projection}, i) => {
    const {min,max} = projection.bounds;
    return {id:cadDrawingId('view'), kind, sourceIds:[targetId], ...(section ? {section} : {}), projection,
      position:[slots[i][0] - (min[0]+max[0])/2*scale, slots[i][1] + (min[1]+max[1])/2*scale]};
  });
  sheet.annotations = views.map(({kind, section}, i) => ({
    id:cadDrawingId('label'), kind:'label', position:[slots[i][0],slots[i][1]-maxHeight/2-5],
    text:kind === 'front' ? 'Vorderansicht' : kind === 'side' ? 'Seitenansicht'
      : kind === 'top' ? 'Draufsicht' : 'Schnitt Y = ' + Number(section.offset.toFixed(3)) + ' mm',
  }));
  if (addBoreDimension) {
    for (const [i,view] of sheet.views.entries()) {
      const circles = view.projection.curves.filter(curve => !curve.hidden && curve.kind === 'circle' &&
        curve.sourceReferences?.some(reference => reference.role === 'drill.entry.rim'));
      if (circles.length !== 1) continue;
      const [circle] = circles;
      sheet.annotations.push({id:cadDrawingId('diameter'),kind:'diameter',viewId:view.id,curveIds:[circle.id],
        sourceSignatures:view.projection.sourceSignatures,curveReferences:[{sourceReferences:circle.sourceReferences}],
        position:[slots[i][0]+maxWidth/2-15,slots[i][1]+maxHeight/2-4]});
      break;
    }
  }
  return sheet;
}

export function dimensionTabletSheet(result,{mode='detailed'}={}) {
  const input=result.sheet??createTabletDrawingSheet(result,true);
  return autoDimensionCadDrawing(input,{mode,sourceSignatures:result.sourceSignatures,maxNew:60});
}

export function tabletCadDrawing(result, {forExport = false, includeHidden = true} = {}) {
  return cadDrawingSvg(result.sheet ?? createTabletDrawingSheet(result), {
    interactive: !forExport,
    allowStale: !forExport,
    includeHidden,
    sourceSignatures: result.sourceSignatures,
  });
}
