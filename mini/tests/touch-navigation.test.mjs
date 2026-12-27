import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {installTouchNavigation} from '../src/touch-navigation.js';
import {createGestureSettings, gestureDefaults} from '../src/gesture-settings.js';
function fixture(mode='edit',pivot,settings=gestureDefaults){
  globalThis.window=new EventTarget();const canvas=new EventTarget();canvas.clientHeight=700;canvas.setPointerCapture=()=>{};canvas.hasPointerCapture=()=>false;
  const camera=new THREE.PerspectiveCamera(38,1,.1,20000);camera.up.set(0,0,1);camera.position.set(100,-100,100);camera.lookAt(0,0,0);
  const orbit={target:new THREE.Vector3(),minDistance:5,maxDistance:15000,update(){}};let cancelled=0;
  installTouchNavigation({canvas,camera,orbit,mode:()=>mode,enabled:()=>true,cancel:()=>cancelled++,draw(){},pivot:()=>pivot??orbit.target,settings:()=>settings,shortcuts:()=>true});
  function input(type,id,x,y){const event=new Event(type,{cancelable:true});Object.assign(event,{pointerId:id,pointerType:'touch',clientX:x,clientY:y});canvas.dispatchEvent(event);return event;}
  return {camera,orbit,input,cancelled:()=>cancelled};
}
test('second touch cancels editing, pinch changes distance and two-finger pan preserves orientation',()=>{
  const f=fixture();const initial=f.camera.position.clone();f.input('pointerdown',1,100,100);assert.equal(f.cancelled(),0);f.input('pointerdown',2,200,100);assert.equal(f.cancelled(),1);
  const quaternion=f.camera.quaternion.clone();f.input('pointermove',1,50,100);f.input('pointermove',2,250,100);assert.ok(f.camera.position.distanceTo(f.orbit.target)<initial.length());assert.ok(f.camera.quaternion.angleTo(quaternion)<1e-7);
  const distance=f.camera.position.distanceTo(f.orbit.target);f.input('pointermove',1,80,130);f.input('pointermove',2,280,130);assert.ok(f.orbit.target.length()>0);assert.ok(Math.abs(f.camera.position.distanceTo(f.orbit.target)-distance)<1e-7);
  f.input('pointerup',1,80,130);f.input('pointerup',2,280,130);const final=f.camera.position.clone();f.input('pointermove',2,400,400);assert.deepEqual(f.camera.position,final);
});
test('view mode rotates with one finger, retains target and distance, and pointercancel ends navigation',()=>{
  const f=fixture('view'),distance=f.camera.position.length(),before=f.camera.position.clone();assert.ok(f.input('pointerdown',1,100,100).defaultPrevented);f.input('pointermove',1,170,130);assert.ok(f.camera.position.distanceTo(before)>1);assert.ok(Math.abs(f.camera.position.length()-distance)<1e-7);assert.equal(f.orbit.target.length(),0);
  f.input('pointercancel',1,170,130);const final=f.camera.position.clone();f.input('pointermove',1,400,400);assert.deepEqual(f.camera.position,final);
});
test('opposing thumbs orbit an off-center workpiece without shifting its screen position',()=>{
  const pivot=new THREE.Vector3(22,14,7);
  const {camera,orbit,input}=fixture('edit',pivot);
  camera.updateMatrixWorld();
  const initialProjection=pivot.clone().project(camera);
  const initialDistance=camera.position.distanceTo(pivot);
  const initialPosition=camera.position.clone();
  input('pointerdown',1,100,350);
  input('pointerdown',2,500,350);
  input('pointermove',1,100,280);
  input('pointermove',2,500,420);
  const angle=Math.atan2(140,400);
  const expected=initialPosition.clone().sub(pivot).applyAxisAngle(camera.up,angle).add(pivot);
  assert.ok(camera.position.distanceTo(expected)<1e-7);
  assert.ok(Math.abs(camera.position.distanceTo(pivot)-initialDistance)<1e-7);
  camera.updateMatrixWorld();
  assert.ok(pivot.clone().project(camera).distanceTo(initialProjection)<1e-7);
  input('pointermove',1,100,420);
  input('pointermove',2,500,280);
  const reverse=initialPosition.clone().sub(pivot).applyAxisAngle(camera.up,-angle).add(pivot);
  assert.ok(camera.position.distanceTo(reverse)<1e-7);
  input('pointerup',1,100,420);
  const position=camera.position.clone(),target=orbit.target.clone();
  assert.ok(input('pointermove',2,440,360).defaultPrevented);
  input('pointerup',2,440,360);
  assert.deepEqual(camera.position,position);
  assert.deepEqual(orbit.target,target);
});
test('pan, zoom, twist and one-finger orbit each respect their switch',()=>{
  const cases=[
    ['pan','edit',[[100,350],[500,350]],[[100,410],[500,410]]],
    ['zoom','edit',[[100,350],[500,350]],[[60,350],[540,350]]],
    ['twist','edit',[[100,350],[500,350]],[[100,280],[500,420]]],
    ['oneOrbit','view',[[100,350]],[[160,380]]],
  ];
  for(const [name,mode,from,to] of cases){
    const f=fixture(mode,undefined,{...gestureDefaults,[name]:false});
    const initialPosition=f.camera.position.clone(),initialTarget=f.orbit.target.clone();
    from.forEach(([x,y],i)=>f.input('pointerdown',i+1,x,y));
    to.forEach(([x,y],i)=>f.input('pointermove',i+1,x,y));
    assert.ok(f.camera.position.distanceTo(initialPosition)<1e-7,name+' camera');
    assert.ok(f.orbit.target.distanceTo(initialTarget)<1e-7,name+' target');
    to.forEach(([x,y],i)=>f.input('pointerup',i+1,x,y));
  }
});
test('three fingers tilt from top to front and back at constant zoom and target',()=>{
  const f=fixture();
  f.camera.position.set(0,-.001,100);
  f.camera.lookAt(f.orbit.target);
  const radius=f.camera.position.length();
  const initial=f.camera.position.clone();
  const xs=[110,310,510];
  const event=(type,y)=>xs.forEach((x,i)=>f.input(type,i+1,x,y));
  event('pointerdown',450);
  f.input('pointermove',1,110,250);
  assert.deepEqual(f.camera.position,initial);
  event('pointermove',340);
  assert.ok(f.camera.position.z>0&&f.camera.position.z<90);
  event('pointermove',240);
  const front=f.camera.position.clone();
  assert.ok(Math.abs(front.x)<1e-7&&front.y< -99.99&&Math.abs(front.z)<1e-7);
  f.input('pointerup',1,110,240);
  f.input('pointermove',2,370,170);
  f.input('pointermove',3,540,270);
  assert.deepEqual(f.camera.position,front);
  event('pointerup',240);
  event('pointerdown',220);
  event('pointermove',440);
  event('pointerup',440);
  assert.ok(f.camera.position.z>99.99);
  assert.ok(Math.abs(f.camera.position.length()-radius)<1e-7);
  assert.equal(f.orbit.target.length(),0);
});
test('three-finger tilt ignores a sideways swipe and respects its switch',()=>{
  for(const enabled of [true,false]){
    const f=fixture('view',undefined,{...gestureDefaults,tilt:enabled});
    const initial=f.camera.position.clone();
    const xs=[100,300,500];
    xs.forEach((x,i)=>f.input('pointerdown',i+1,x,250));
    xs.forEach((x,i)=>f.input('pointermove',i+1,x+90,enabled?250:100));
    assert.deepEqual(f.camera.position,initial);
    xs.forEach((x,i)=>f.input('pointerup',i+1,x+90,enabled?250:100));
  }
});

test('gestureDefaults enthält die neuen Optionen mit sicheren Standardwerten', () => {
  assert.equal(gestureDefaults.tapUndoRedo, false);
  assert.equal(gestureDefaults.angleGuide45, true);
});

let speicher = {};
function speicherMock() {
  speicher = {};
  return {
    getItem: key => speicher[key] ?? null,
    setItem: (key, value) => { speicher[key] = String(value); },
    removeItem: key => { delete speicher[key]; },
  };
}
function leeren() {
  Object.keys(speicher).forEach(key => delete speicher[key]);
}

test('gespeicherte Einstellungen werden geladen, fehlende Schlüssel behalten sichere Defaults', () => {
  globalThis.localStorage = speicherMock();
  leeren();
  const leer = createGestureSettings();
  assert.equal(leer.values.tapUndoRedo, false);
  assert.equal(leer.values.angleGuide45, true);
  assert.equal(leer.values.pan, true);

  const erste = createGestureSettings();
  erste.set('tapUndoRedo', true);
  erste.set('angleGuide45', false);

  const zweite = createGestureSettings();
  assert.equal(zweite.values.tapUndoRedo, true);
  assert.equal(zweite.values.angleGuide45, false);
  assert.equal(zweite.values.pan, true);
});

test('reset() stellt die Defaults inklusive neuer Schlüssel wieder her', () => {
  globalThis.localStorage = speicherMock();
  leeren();
  const s = createGestureSettings();
  s.set('tapUndoRedo', true);
  s.set('angleGuide45', false);
  s.set('pan', false);
  s.reset();
  assert.equal(s.values.tapUndoRedo, false);
  assert.equal(s.values.angleGuide45, true);
  assert.equal(s.values.pan, true);
});
