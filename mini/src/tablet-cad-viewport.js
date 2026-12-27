import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { cadDisplayGeometry, cadFaceGroupAtTriangle, cadVisibleRayHit } from '../../src/cad-renderer-geometry.js';
import { resolveCadSketch } from '../../src/cad-sketch.js';
import { pickTabletCadEdge } from './tablet-cad-topology-picking.js';

const VIEW_DIRECTION = new THREE.Vector3(1, -1, 0.9).normalize();
const TAP_TOLERANCE = 8;

export function createTabletCadViewport(host, { onSelect, onViewChange, gestureSettings }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 1.5));
  const canvas = renderer.domElement;
  canvas.className = 'tablet-cad-viewport-canvas';
  canvas.setAttribute('aria-label', 'CAD-Modell');
  canvas.setAttribute('role', 'img');
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  host.append(canvas);

  const scene = new THREE.Scene();
  const sketchOutline = new THREE.Group();
  const topologyOutline = new THREE.Group();
  const alignmentPreview = new THREE.Group();
  const hiddenEdgesOutline = new THREE.Group();
  const alignmentMaterial = new THREE.MeshBasicMaterial({color: '#ba8cff', transparent: true,
    opacity: 0.38, depthWrite: false});
  scene.add(sketchOutline, topologyOutline, alignmentPreview, hiddenEdgesOutline);
  scene.add(new THREE.HemisphereLight('#ffffff', '#b4c3d0', 2));
  const light = new THREE.DirectionalLight('#ffffff', 2.1);
  light.position.set(2, -3, 5);
  scene.add(light);

  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 1000);
  camera.up.set(0, 0, 1);
  camera.position.copy(VIEW_DIRECTION).multiplyScalar(36);
  const controls = new OrbitControls(camera, canvas);
  controls.mouseButtons = {LEFT: null, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE};
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const bounds = new THREE.Box3();
  const listenerScope = new AbortController();
  const activePointers = new Set();
  const document = canvas.ownerDocument;

  let display;
  let shownSketch;
  let topology, topologyDisplay, viewIdentity, deflection;
  let bodies = [];
  let bodyGeometries = new Map();
  let tap = null;
  let width = 0;
  let height = 0;
  let disposed = false;
  let hiddenEdgesVisible = false;
  const hiddenEdgesLines = new Map();

  function draw() {
    if (disposed || width <= 0 || height <= 0) return;
    renderer.setClearColor(document.documentElement.dataset.theme === 'dark' ? '#151f28' : '#e9f0f3');
    renderer.render(scene, camera);
    onViewChange?.();
    return true;
  }
  controls.addEventListener('change', draw);

  function fit() {
    const sphere = bounds.getBoundingSphere(new THREE.Sphere());
    const radius = bounds.isEmpty() ? 10 : Math.max(sphere.radius, 0.01);
    const verticalAngle = THREE.MathUtils.degToRad(camera.fov / 2);
    const horizontalAngle = Math.atan(Math.tan(verticalAngle) * camera.aspect);
    const distance = radius * 1.12 / Math.sin(Math.min(verticalAngle, horizontalAngle));
    const direction = camera.position.clone().sub(controls.target).normalize();
    controls.target.copy(sphere.center);
    camera.position.copy(sphere.center).addScaledVector(direction, distance);
    camera.near = Math.max(0.0001, radius / 2000);
    controls.maxDistance = distance * 28;
    camera.far = controls.maxDistance + radius * 4;
    camera.updateProjectionMatrix();
    controls.minDistance = radius * 0.15;
    controls.update();
  }

  function resize() {
    const nextWidth = canvas.clientWidth;
    const nextHeight = canvas.clientHeight;
    if (!nextWidth || !nextHeight || (width === nextWidth && height === nextHeight)) return false;
    width = nextWidth;
    height = nextHeight;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    fit();
    return true;
  }
  const observer = new ResizeObserver(() => {
    if (resize()) draw();
  });
  observer.observe(canvas);

  function clear(meshes) {
    for (const mesh of meshes) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }

  function setSketch(attachment, pending) {
    const {sketch, workplane} = attachment ?? {};
    if (shownSketch !== attachment) {
      clear([...sketchOutline.children]);
      if (sketch && workplane) {
        const profile = resolveCadSketch(sketch);
        const contours = profile.polygons ?? (profile.points ? [profile.points] : [
          Array.from({length: 96}, (_, index) => {
            const angle = index * Math.PI / 48;
            return [Math.cos(angle) * profile.diameter / 2, Math.sin(angle) * profile.diameter / 2];
          }),
        ]);
        sketchOutline.quaternion.fromArray(workplane.orientation);
        sketchOutline.position.fromArray(workplane.origin)
          .add(new THREE.Vector3(0, 0, 0.025).applyQuaternion(sketchOutline.quaternion));
        for (const contour of contours) {
          const geometry = new THREE.BufferGeometry().setFromPoints(contour.map(([x, y]) => new THREE.Vector3(x, y, 0)));
          sketchOutline.add(new THREE.LineLoop(geometry, new THREE.LineBasicMaterial()));
        }
      }
      shownSketch = attachment;
    }
    const dark = document.documentElement.dataset.theme === 'dark';
    for (const outline of sketchOutline.children) outline.material.color.set(pending ? '#efab30' : dark ? '#90e2ed' : '#125080');
  }

  function setMeshes(records, preserveCamera) {
    const next = [];
    const nextBounds = new THREE.Box3();
    const nextGeometries = new Map();
    try {
      for (const record of records) {
        const isReference = record.kind === 'mesh' || record.kind === 'referenceMesh';
        const geometry = nextGeometries.get(record.mesh) ?? bodyGeometries.get(record.mesh)
          ?? cadDisplayGeometry(record.mesh, isReference);
        nextGeometries.set(record.mesh, geometry);
        const opacity = record.opacity ?? 1;
        const material = new THREE.MeshStandardMaterial({
          color: record.color ?? '#668da2',
          roughness: 0.76,
          side: THREE.DoubleSide,
          opacity,
          transparent: opacity < 1,
        });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.userData.rootId = record.rootId ?? record.id;
        mesh.userData.baseColor = material.color.clone();
        mesh.userData.hasPartColor = record.color !== undefined;
        mesh.matrixAutoUpdate = false;
        mesh.matrix.fromArray(record.transform);
        mesh.matrixWorldNeedsUpdate = true;
        next.push(mesh);
        nextBounds.expandByObject(mesh);
      }
    } catch (error) {
      next.forEach(mesh => mesh.material.dispose());
      for (const [key, geometry] of nextGeometries) {
        if (!bodyGeometries.has(key)) geometry.dispose();
      }
      throw error;
    }

    alignmentPreview.clear();
    releaseBodies(nextGeometries);
    bodyGeometries = nextGeometries;
    bodies = next;
    for (const body of bodies) scene.add(body);
    rebuildHiddenEdges();
    display = records;
    if (!bounds.equals(nextBounds)) {
      bounds.copy(nextBounds);
      if (!preserveCamera) fit();
    }
  }

  function releaseBodies(keep) {
    for (const mesh of bodies) {
      mesh.removeFromParent();
      mesh.material.dispose();
    }
    for (const [key, geometry] of bodyGeometries) {
      if (!keep?.has(key)) geometry.dispose();
    }
  }

  function hiddenEdgesColor() {
    return document.documentElement.dataset.theme === 'dark' ? '#8ee7fa' : '#254c60';
  }

  function clearHiddenEdges() {
    for (const line of hiddenEdgesLines.values()) {
      hiddenEdgesOutline.remove(line);
      line.geometry.dispose();
      line.material.dispose();
    }
    hiddenEdgesLines.clear();
  }

  function rebuildHiddenEdges() {
    clearHiddenEdges();
    if (!hiddenEdgesVisible || !bodies.length) return;
    for (const body of bodies) {
      const edgesGeometry = new THREE.EdgesGeometry(body.geometry);
      const material = new THREE.LineDashedMaterial({
        color: hiddenEdgesColor(),
        transparent: true,
        opacity: 0.32,
        depthTest: false,
        depthWrite: false,
      });
      material.raycast = () => {};
      const line = new THREE.LineSegments(edgesGeometry, material);
      line.matrixAutoUpdate = false;
      line.matrix.copy(body.matrix);
      line.matrixWorldNeedsUpdate = true;
      hiddenEdgesOutline.add(line);
      hiddenEdgesLines.set(body, line);
    }
  }

  function setTopology(next) {
    if (next === topology && display === topologyDisplay) return;
    clear([...topologyOutline.children]);
    topology = next;
    topologyDisplay = display;
    const dark = document.documentElement.dataset.theme === 'dark';
    const highlight = dark ? '#8ee7fa' : '#00669b';
    if (next?.edges.length) {
      const points = [];
      for (const {points: curve} of next.edges) {
        for (let i = 1; i < curve.length; i++) points.push(...curve[i - 1], ...curve[i]);
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
      const material = new THREE.LineBasicMaterial({color: dark ? '#9ab5c3' : '#254c60', transparent: true, opacity: 0.62});
      topologyOutline.add(new THREE.LineSegments(geometry, material));
    }
    if (next?.selected?.edgeToken) {
      const geometry = new THREE.BufferGeometry().setFromPoints(
        next.selected.points.map(point => new THREE.Vector3(...point)));
      const stroke = new THREE.Line(geometry, new THREE.LineBasicMaterial({color: highlight, transparent: true}));
      stroke.renderOrder = 1;
      topologyOutline.add(stroke);
    }
    if (!next?.selected?.faceIndex) return;
    const {id, faceIndex} = next.selected;
    const body = bodies.find(mesh => mesh.userData.rootId === id);
    const groups = body?.geometry.userData.cadFaceGroups;
    if (!groups) return;
    const meshPoints = body.geometry.getAttribute('position'), indices = body.geometry.index.array;
    const positions = [];
    for (let i = 0; i < groups.length; i += 3) {
      const [first, count, face] = groups.slice(i, i + 3);
      if (face !== faceIndex) continue;
      for (let j = first; j < first + count; j++) {
        const k = indices[j];
        positions.push(meshPoints.getX(k), meshPoints.getY(k), meshPoints.getZ(k));
      }
    }
    if (positions.length) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      const material = new THREE.MeshBasicMaterial({color: highlight, transparent: true, opacity: 0.55,
        side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1});
      const mesh = new THREE.Mesh(geometry, material);
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(body.matrix);
      mesh.matrixWorldNeedsUpdate = true;
      topologyOutline.add(mesh);
    }
  }

  function cancelTap(event) {
    activePointers.delete(event.pointerId);
    if (tap?.id === event.pointerId) tap = null;
  }

  function moved(event) {
    if (tap?.id === event.pointerId
      && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > TAP_TOLERANCE) tap = null;
  }

  const eventOptions = { signal: listenerScope.signal };
  canvas.addEventListener('pointerdown', (event) => {
    const gestures = event.pointerType === 'touch' ? gestureSettings?.values : undefined;
    controls.enablePan = gestures?.pan ?? true;
    controls.enableZoom = gestures?.zoom ?? true;
    controls.enableRotate = gestures?.oneOrbit ?? true;
    activePointers.add(event.pointerId);
    tap = activePointers.size === 1 && event.isPrimary && event.button === 0
      ? { id: event.pointerId, x: event.clientX, y: event.clientY }
      : null;
  }, { ...eventOptions, capture: true });
  canvas.addEventListener('wheel', () => { controls.enableZoom = true; }, { ...eventOptions, capture: true });
  canvas.addEventListener('lostpointercapture', cancelTap, eventOptions);
  document.addEventListener('pointermove', moved, { ...eventOptions, capture: true });
  document.addEventListener('pointercancel', cancelTap, { ...eventOptions, capture: true });
  document.addEventListener('pointerup', (event) => {
    moved(event);
    const isTap = tap?.id === event.pointerId;
    cancelTap(event);
    if (!isTap) return;

    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    pointer.set(x * 2 - 1, 1 - y * 2);
    camera.updateMatrixWorld(true);
    scene.updateMatrixWorld(true);
    raycaster.setFromCamera(pointer, camera);
    const hit = cadVisibleRayHit(raycaster, [], bodies);
    const id = hit?.object.userData.rootId ?? null;
    const point = hit?.point.toArray() ?? null;
    const input = {additive: event.shiftKey || event.ctrlKey || event.metaKey, pointerType: event.pointerType};
    if (!topology?.kind) {
      onSelect(id, point, undefined, input);
      return;
    }
    if (!event.isTrusted) return;
    const faceIndex = hit ? cadFaceGroupAtTriangle(hit.object.geometry.userData.cadFaceGroups, hit.faceIndex) : null;
    const edgeToken = topology.kind === 'edge' ? pickTabletCadEdge(topology.edges, camera, bodies, rect, event, deflection) : null;
    onSelect(id, point, {faceIndex, edgeToken, quality: hit?.object.userData.quality}, input);
  }, { ...eventOptions, capture: true });

  return {
    projectPoint(point) {
      const rect = canvas.getBoundingClientRect();
      const projected = new THREE.Vector3(...point).project(camera);
      return {x: rect.left + (projected.x + 1) * rect.width / 2,
        y: rect.top + (1 - projected.y) * rect.height / 2, z: projected.z};
    },
    fit() { fit(); draw(); },
    setHiddenEdges(visible) {
      if (disposed) return;
      hiddenEdgesVisible = !!visible;
      rebuildHiddenEdges();
      draw();
    },
    getHiddenEdges() {
      return hiddenEdgesVisible;
    },
    setAlignmentPreview(moves) {
      if (!moves?.length && !alignmentPreview.children.length) return;
      alignmentPreview.clear();
      const deltas = new Map(moves?.map(({id, delta}) => [id, delta]));
      for (const body of bodies) {
        const delta = deltas.get(body.userData.rootId);
        if (!delta) continue;
        const ghost = new THREE.Mesh(body.geometry, alignmentMaterial);
        ghost.matrixAutoUpdate = false;
        ghost.matrix.makeTranslation(...delta).multiply(body.matrix);
        ghost.matrixWorldNeedsUpdate = true;
        alignmentPreview.add(ghost);
      }
      draw();
    },
    render({ meshes, attachment, pendingAttachment = false, selectedId = null, selectedIds,
      alignmentReferenceId, preserveCamera = false, preview = false, previewId = null, previewIds,
      topology: selection, sceneText, quality, displayDeflection, timing }) {
      if (disposed) return;
      const prepareStartedAt = timing ? performance.now() : 0;
      if (meshes !== display) setMeshes(meshes, preserveCamera || (sceneText !== undefined && sceneText === viewIdentity));
      viewIdentity = sceneText;
      deflection = displayDeflection;
      setSketch(attachment, pendingAttachment);
      setTopology(selection);
      for (const body of bodies) {
        const id = body.userData.rootId;
        body.userData.quality = quality?.(id);
        const isPreview = previewIds ? previewIds.has(id) : previewId !== null ? id === previewId : preview;
        const selected = selectedIds ? selectedIds.has(id) : id === selectedId;
        const highlight = isPreview ? (selected ? '#b86411' : '#d69442')
          : id === alignmentReferenceId ? '#7859ae' : selected ? '#1e708d' : null;
        const {baseColor, hasPartColor} = body.userData;
        body.material.color.set(hasPartColor ? baseColor : (highlight ?? baseColor));
        body.material.emissive.set(hasPartColor && highlight ? highlight : 0x000000);
        body.material.emissiveIntensity = 0.35;
      }
      resize();
      const submitStartedAt = timing ? performance.now() : 0;
      if (draw() && timing) {
        const submittedAt = performance.now();
        timing.frame = {
          prepareMs: submitStartedAt - prepareStartedAt,
          submitCpuMs: submittedAt - submitStartedAt,
          submittedAt,
          geometryCount: bodyGeometries.size,
          geometryBytes: [...bodyGeometries.values()].reduce((sum, geometry) => sum +
            geometry.getAttribute('position').array.byteLength + (geometry.getAttribute('normal')?.array.byteLength ?? 0) +
            (geometry.index?.array.byteLength ?? 0), 0),
          drawCalls: renderer.info.render.calls,
        };
      }
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      hiddenEdgesVisible = false;
      listenerScope.abort();
      observer.disconnect();
      controls.removeEventListener('change', draw);
      controls.dispose();
      alignmentPreview.clear();
      alignmentMaterial.dispose();
      releaseBodies();
      bodyGeometries.clear();
      clear([...sketchOutline.children]);
      clear([...topologyOutline.children]);
      clearHiddenEdges();
      bodies = [];
      display = undefined;
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
