import { cadIdentity } from '../../src/cad-affine.js';
import { createCadAlignMarkers } from '../../src/cad-align-markers.js';
import './tablet-align-markers.css';

const identityFrame = cadIdentity();
const worldAxes = ['X', 'Y', 'Z'];
const allEnabled = worldAxes.map(() => ({ min: [true], center: [true], max: [true] }));

export function createTabletAlignMarkers({ viewport, projectPoint, onAlign, onPreview = () => {}, onClearPreview = () => {}, navigate,
  margins = { side: 24, top: 24, bottom: 24 }, id,
}) {
  const markers = createCadAlignMarkers({
    viewport, projectPoint, onAlign, onPreview, onClearPreview, navigate, targetSize: 44, margins, id,
    getPreferences: () => ({ language: document.documentElement.lang.toLowerCase().split('-')[0] }),
  });
  return {
    ...markers,
    set(bounds, plans = allEnabled, { frame = identityFrame, axisNames = worldAxes } = {}) {
      markers.set({ bounds, frame, axisNames, plans });
    },
  };
}
