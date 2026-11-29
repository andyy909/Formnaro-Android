import * as THREE from 'three';
import {gestureDefaults} from './gesture-settings.js';

const holdTime = 520;
const tapTime = 300;
const slop = 10;
const distanceBetween = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** A second finger cancels editing. Navigation only changes the camera. */
export function installTouchNavigation({
  canvas, camera, orbit, mode, enabled, cancel, draw, pivot = () => orbit.target,
  settings = () => gestureDefaults, shortcuts = () => false,
  multiSelect = () => false, focus, precise, rectangle, onGesture,
}) {
  const points = new Map();
  let navigation = null, start = null, first = null, lastTap = null, timer;

  function stop(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  function fingers() {
    const [a, b, c] = points.values();
    if (!b) return {center: a, distance: 0, bearing: 0};
    if (c) return {
      center: {x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3},
      distance: 0, bearing: 0,
    };
    return {
      center: {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2},
      distance: distanceBetween(a, b),
      bearing: Math.atan2(b.y - a.y, b.x - a.x),
    };
  }

  function rebase() {
    start = {
      ...fingers(),
      position: camera.position.clone(),
      target: orbit.target.clone(),
      quaternion: camera.quaternion.clone(),
      pivot: points.size === 2 ? pivot().clone() : null,
      twisting: false,
      tiltStart: points.size === 3 ? [...points.values()] : null,
      tilting: false,
    };
  }

  function captureTouches() {
    for (const id of points.keys()) {
      if (!canvas.hasPointerCapture(id)) canvas.setPointerCapture(id);
    }
  }

  function prepareHold(action) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (enabled() && shortcuts()) action();
    }, holdTime);
  }

  canvas.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'touch' || !enabled()) return;
    const point = {x: event.clientX, y: event.clientY};
    points.set(event.pointerId, point);
    const config = settings();
    if (points.size === 1 && !navigation) {
      first = shortcuts() ? {...point, time: event.timeStamp} : null;
      if (first && config.precise && precise && mode() !== 'view' && !multiSelect()) {
        prepareHold(() => {
          cancel();
          navigation = 'precise';
          lastTap = null;
          captureTouches();
          precise(point);
        });
      }
      if (mode() !== 'view' || !config.oneOrbit) return;
    } else {
      clearTimeout(timer);
      first = lastTap = null;
    }

    if (navigation === 'precise') precise(null);
    if (navigation === 'rectangle') rectangle(null);
    if (!navigation) cancel();
    captureTouches();
    if (navigation === 'tilt' || points.size === 3 && shortcuts()) {
      navigation = 'tilt';
      if (points.size === 3 && config.tilt) rebase();
      else start = null;
      stop(event);
      return;
    }
    navigation = 'camera';
    if (points.size < 3) rebase();
    else start = null;
    if (points.size === 2 && config.rectangle && rectangle && multiSelect()) {
      prepareHold(() => {
        navigation = 'rectangle';
        rectangle([...points.values()]);
      });
    }
    stop(event);
  }, true);

  canvas.addEventListener('pointermove', event => {
    const previous = points.get(event.pointerId);
    if (!previous) return;
    const point = {x: event.clientX, y: event.clientY};
    points.set(event.pointerId, point);
    if ((first && distanceBetween(point, first) > slop) ||
        (start?.distance && (distanceBetween(fingers().center, start.center) > slop ||
          Math.abs(fingers().distance - start.distance) > slop ||
          distanceBetween(point, previous) > slop))) {
      clearTimeout(timer);
      first = lastTap = null;
    }
    if (!navigation) return;
    stop(event);
    if (!enabled()) return;
    if (navigation === 'precise') {
      precise(point);
      return;
    }
    if (navigation === 'rectangle') {
      rectangle([...points.values()]);
      return;
    }
    if (!start) return;

    const current = fingers();
    const height = Math.max(1, canvas.clientHeight);
    const dx = current.center.x - start.center.x, dy = current.center.y - start.center.y;
    const offset = start.position.clone().sub(start.target);
    const config = settings();
    let action;
    if (navigation === 'tilt') {
      if (!config.tilt) return;
      if (!start.tilting) {
        if (Math.abs(dy) < slop || Math.abs(dy) < 1.25 * Math.abs(dx)) return;
        const direction = Math.sign(dy);
        const together = [...points.values()].every((p, index) =>
          direction * (p.y - start.tiltStart[index].y) >= slop / 2);
        if (!together) return;
        start.tilting = true;
      }
      const fullSweep = THREE.MathUtils.clamp(height * .28, 75, 180);
      const travel = Math.sign(dy) * Math.max(0, Math.abs(dy) - slop);
      rotateCamera(offset, 0, -travel / fullSweep * Math.PI / 2, true);
      action = 'tilt';
    } else if (points.size === 1) {
      if (!config.oneOrbit) return;
      rotateCamera(offset, -2 * Math.PI * dx / height, -2 * Math.PI * dy / height);
      if (Math.hypot(dx, dy) >= slop) action = 'oneOrbit';
    } else {
      const angle = current.bearing - start.bearing;
      const twist = Math.atan2(Math.sin(angle), Math.cos(angle));
      const travel = Math.min(current.distance, start.distance) * Math.abs(twist) / 2;
      const parallel = Math.hypot(dx, dy);
      const separation = Math.abs(current.distance - start.distance) / 2;
      // A single moving finger produces comparable tangential and centroid travel.
      if (travel >= 8 && Math.abs(twist) >= .045 && travel > 1.2 * Math.max(parallel, separation)) {
        clearTimeout(timer);
        start.twisting = true;
      }
      if (start.twisting) {
        // Rotate both camera and aim. The workpiece keeps its position on screen.
        const radians = config.twist ? twist : 0;
        camera.position.copy(start.position).sub(start.pivot).applyAxisAngle(camera.up, radians).add(start.pivot);
        orbit.target.copy(start.target).sub(start.pivot).applyAxisAngle(camera.up, radians).add(start.pivot);
        if (config.twist) action = 'twist';
      } else {
        const scale = 2 * offset.length() * Math.tan(camera.fov * Math.PI / 360) / height;
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(start.quaternion);
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(start.quaternion);
        orbit.target.copy(start.target);
        if (config.pan) orbit.target.add(right.multiplyScalar(-dx * scale).addScaledVector(up, dy * scale));
        if (config.zoom && current.distance > 2 && start.distance > 2) {
          const distance = offset.length() * start.distance / current.distance;
          offset.setLength(THREE.MathUtils.clamp(distance, orbit.minDistance, orbit.maxDistance));
        }
        camera.position.copy(orbit.target).add(offset);
        if (config.pan && parallel >= slop && parallel >= separation) action = 'pan';
        if (config.zoom && separation >= slop && separation >= parallel) action = 'zoom';
      }
    }
    camera.lookAt(orbit.target);
    orbit.update();
    draw();
    if (action) onGesture?.(action);
  }, true);

  function rotateCamera(offset, azimuth, inclination, aboveWorkplane = false) {
    // Convert the Z-up CAD camera to spherical coordinates in Y-up space.
    const q = new THREE.Quaternion().setFromUnitVectors(camera.up, new THREE.Vector3(0, 1, 0));
    const spherical = new THREE.Spherical().setFromVector3(offset.applyQuaternion(q));
    const limit = aboveWorkplane ? Math.max(spherical.phi, Math.PI / 2) : Math.PI;
    spherical.theta += azimuth;
    spherical.phi = THREE.MathUtils.clamp(spherical.phi + inclination, 0, limit);
    spherical.makeSafe();
    camera.position.copy(start.target).add(offset.setFromSpherical(spherical).applyQuaternion(q.invert()));
    orbit.target.copy(start.target);
  }

  function end(event) {
    const point = points.get(event.pointerId);
    if (!point) return;
    clearTimeout(timer);
    const released = event.type === 'pointerup' && enabled();
    const pair = navigation === 'rectangle' ? [...points.values()] : null;
    points.delete(event.pointerId);
    if (navigation === 'precise') {
      const selected = precise(released ? point : null, released);
      if (selected) onGesture?.('precise');
    }
    if (pair) {
      const selected = rectangle(released ? pair : null, released);
      if (selected) onGesture?.('rectangle');
    }
    if (released && first && settings().focus && focus && shortcuts() &&
        distanceBetween(point, first) <= slop && event.timeStamp - first.time <= tapTime) {
      if (lastTap && event.timeStamp - lastTap.time <= tapTime && distanceBetween(point, lastTap) <= slop * 2 && focus(point)) {
        lastTap = null;
        navigation = 'camera';
        onGesture?.('focus');
      } else lastTap = {...point, time: event.timeStamp};
    } else lastTap = null;
    first = null;
    if (!navigation) return;
    stop(event);
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    if (!points.size) {
      navigation = null;
      start = null;
    } else if (navigation === 'tilt') {
      // Wait for all three fingers to lift before accepting pan or zoom again.
      start = null;
    } else {
      navigation = 'camera';
      if (released && points.size <= 2 && (points.size === 2 || mode() === 'view')) rebase();
      else start = null;
    }
  }

  canvas.addEventListener('pointerup', end, true);
  canvas.addEventListener('pointercancel', end, true);
  window.addEventListener('blur', () => {
    clearTimeout(timer);
    if (navigation === 'precise') precise(null);
    if (navigation === 'rectangle') rectangle(null);
    points.clear();
    first = lastTap = start = navigation = null;
  });
}
