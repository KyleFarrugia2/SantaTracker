import * as THREE from 'three';
import { PALETTE } from '../ui/icons';

/**
 * Procedural Santa + sleigh + reindeer, built from the same side profile as the 2D icon
 * (src/ui/icons.ts): sleigh body with a curled runner, Santa in red with his sack behind,
 * a lantern on a pole at the front, and reindeer leaping ahead on a harness.
 * Local axes: +X forward, +Y up, +Z to the right. Overall length is about 3 units.
 */
export interface SleighModel {
  group: THREE.Group;
  /** Lantern world-space anchor (for the glow sprite). */
  lantern: THREE.Object3D;
  /** Santa's head (the follow camera aims at his face). */
  head: THREE.Object3D;
  /** Leg pivots per reindeer: [frontL, frontR, backL, backR]. */
  legs: THREE.Object3D[][];
  deer: THREE.Object3D[];
  dispose(): void;
}

const S = 1 / 40; // SVG units -> model units

export function buildSleigh(): SleighModel {
  const group = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const mat = (color: string | number, extra: THREE.MeshStandardMaterialParameters = {}) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0.05, ...extra });
    disposables.push(m);
    return m;
  };
  const geo = <G extends THREE.BufferGeometry>(g: G) => (disposables.push(g), g);

  const lacquer = mat('#b23a2a', { roughness: 0.45 });
  const gold = mat(PALETTE.lanternSoft, { metalness: 0.6, roughness: 0.35 });
  const red = mat(PALETTE.ember);
  const white = mat('#f4f1ea');
  const skin = mat('#f3d7bf');
  const sackM = mat('#9c6e45');
  const fur = mat('#8a5a3c');
  const furDark = mat('#5e3b27');
  const antlerM = mat('#e8d9c0');
  const lanternM = mat(PALETTE.lantern, { emissive: PALETTE.lantern, emissiveIntensity: 2.2 });

  // --- Sleigh body: side profile from the icon, extruded across.
  const p = (x: number, y: number) => new THREE.Vector2(x * S, -y * S);
  const shape = new THREE.Shape();
  shape.moveTo(p(5, 8.6).x, p(5, 8.6).y);
  const pts: [number, number][] = [
    [2.8, 11.2], [4, 20.6], [6, 23.6], [9.6, 24.6], [37.6, 24.6], [42.6, 22.6], [45.6, 18.4], [46, 16.8],
    [39.4, 16.8], [37.6, 19], [34.8, 19.8], [12.2, 19.8], [9.4, 18.6], [8.8, 16.6], [8.2, 10.4], [6.8, 8.8],
  ];
  for (const [x, y] of pts) shape.lineTo(p(x, y).x, p(x, y).y);
  shape.closePath();
  const bodyGeo = geo(new THREE.ExtrudeGeometry(shape, { depth: 0.5, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 2 }));
  bodyGeo.translate(0, 0, -0.25);
  const body = new THREE.Mesh(bodyGeo, lacquer);
  group.add(body);

  // Gold trim along the rim.
  const trim = new THREE.Mesh(geo(new THREE.BoxGeometry(27 * S, 0.03, 0.54)), gold);
  trim.position.set(23.5 * S, -19.8 * S, 0);
  group.add(trim);

  // Runners (curled at the front) and struts.
  const runnerCurve = new THREE.CatmullRomCurve3(
    [[3.4, 30], [20, 30], [40.8, 30], [46.4, 28.4], [48.4, 25], [47, 22], [45.4, 22.4]].map(([x, y]) => new THREE.Vector3(x * S, -y * S, 0)),
  );
  const runnerGeo = geo(new THREE.TubeGeometry(runnerCurve, 40, 0.025, 6, false));
  for (const z of [-0.22, 0.22]) {
    const r = new THREE.Mesh(runnerGeo, gold);
    r.position.z = z;
    group.add(r);
    for (const x of [10.4, 23, 35.6]) {
      const strut = new THREE.Mesh(geo(new THREE.CylinderGeometry(0.018, 0.018, 5.4 * S, 5)), gold);
      strut.position.set(x * S, -27.3 * S, z);
      group.add(strut);
    }
  }

  // Sack (behind Santa).
  const sack = new THREE.Mesh(geo(new THREE.SphereGeometry(1, 14, 10)), sackM);
  sack.scale.set(6.4 * S, 8 * S, 0.2);
  sack.position.set(15 * S, -14 * S, 0);
  group.add(sack);

  // Santa.
  const torso = new THREE.Mesh(geo(new THREE.SphereGeometry(1, 16, 12)), red);
  torso.scale.set(5.6 * S, 6 * S, 0.16);
  torso.position.set(25 * S, -15.5 * S, 0);
  group.add(torso);
  const head = new THREE.Mesh(geo(new THREE.SphereGeometry(2.8 * S, 14, 10)), skin);
  head.position.set(26.6 * S, -9.2 * S, 0);
  group.add(head);
  const beard = new THREE.Mesh(geo(new THREE.SphereGeometry(2.6 * S, 12, 8, 0, Math.PI * 2, Math.PI * 0.45, Math.PI * 0.55)), white);
  beard.position.set(27.6 * S, -9.6 * S, 0);
  group.add(beard);
  const hat = new THREE.Mesh(geo(new THREE.ConeGeometry(2.8 * S, 5 * S, 12)), red);
  hat.position.set(26.2 * S, -5.6 * S, 0);
  hat.rotation.z = -0.5;
  group.add(hat);
  const brim = new THREE.Mesh(geo(new THREE.TorusGeometry(2.6 * S, 0.7 * S, 6, 14)), white);
  brim.rotation.x = Math.PI / 2;
  brim.position.set(26.4 * S, -7.8 * S, 0);
  group.add(brim);
  // Face (seen when the follow camera zooms in): eyes, rosy nose and cheeks.
  const eyeM = mat('#2a1d18', { roughness: 0.3 });
  const rosy = mat('#e88a7a');
  const eyeG = geo(new THREE.SphereGeometry(0.38 * S, 8, 6));
  for (const z of [-1.05, 1.05]) {
    const eye = new THREE.Mesh(eyeG, eyeM);
    eye.position.set(29.15 * S, -8.85 * S, z * S);
    group.add(eye);
    const cheek = new THREE.Mesh(geo(new THREE.SphereGeometry(0.55 * S, 8, 6)), rosy);
    cheek.position.set(28.9 * S, -9.35 * S, z * 1.55 * S);
    group.add(cheek);
  }
  const nose = new THREE.Mesh(geo(new THREE.SphereGeometry(0.62 * S, 10, 8)), rosy);
  nose.position.set(30.0 * S, -9.0 * S, 0);
  group.add(nose);
  const pom = new THREE.Mesh(geo(new THREE.SphereGeometry(1.1 * S, 8, 6)), white);
  pom.position.set(28.4 * S, -3.6 * S, 0);
  group.add(pom);

  // Lantern pole and lantern.
  const pole = new THREE.Mesh(geo(new THREE.CylinderGeometry(0.012, 0.012, 8 * S, 5)), gold);
  pole.position.set(47 * S, -15.2 * S, 0);
  pole.rotation.z = -0.6;
  group.add(pole);
  const lantern = new THREE.Mesh(geo(new THREE.BoxGeometry(3.2 * S, 4.4 * S, 3.2 * S)), lanternM);
  lantern.position.set(50 * S, -13.4 * S, 0);
  group.add(lantern);

  // Reindeer: two rows of two, leaping ahead.
  const legs: THREE.Object3D[][] = [];
  const deer: THREE.Object3D[] = [];
  const bodyG = geo(new THREE.CapsuleGeometry(0.11, 0.34, 4, 10));
  const neckG = geo(new THREE.CylinderGeometry(0.045, 0.06, 0.26, 7));
  const headG = geo(new THREE.CapsuleGeometry(0.05, 0.1, 3, 8));
  const legG = geo(new THREE.CylinderGeometry(0.022, 0.016, 0.28, 5));
  legG.translate(0, -0.14, 0); // pivot at the hip
  const antlerG = geo(new THREE.CylinderGeometry(0.008, 0.012, 0.16, 4));
  const tailG = geo(new THREE.SphereGeometry(0.03, 6, 4));
  const harnessM = new THREE.LineBasicMaterial({ color: PALETTE.frostDim });
  disposables.push(harnessM);

  const makeDeer = (x: number, y: number, z: number): void => {
    const d = new THREE.Group();
    d.position.set(x, y, z);
    const b = new THREE.Mesh(bodyG, fur);
    b.rotation.z = Math.PI / 2 - 0.12;
    d.add(b);
    const neck = new THREE.Mesh(neckG, fur);
    neck.position.set(0.26, 0.12, 0);
    neck.rotation.z = -0.75;
    d.add(neck);
    const h = new THREE.Mesh(headG, furDark);
    h.position.set(0.38, 0.22, 0);
    h.rotation.z = Math.PI / 2 + 0.25;
    d.add(h);
    for (const side of [-1, 1]) {
      const a = new THREE.Mesh(antlerG, antlerM);
      a.position.set(0.34, 0.33, side * 0.04);
      a.rotation.set(side * 0.4, 0, 0.35);
      d.add(a);
      const tine = new THREE.Mesh(antlerG, antlerM);
      tine.scale.setScalar(0.6);
      tine.position.set(0.39, 0.33, side * 0.06);
      tine.rotation.set(side * 0.2, 0, -0.5);
      d.add(tine);
    }
    const t = new THREE.Mesh(tailG, white);
    t.position.set(-0.27, 0.06, 0);
    d.add(t);
    const set: THREE.Object3D[] = [];
    for (const [lx, lz] of [[0.16, -0.06], [0.16, 0.06], [-0.16, -0.06], [-0.16, 0.06]]) {
      const pivot = new THREE.Group();
      pivot.position.set(lx, -0.06, lz);
      pivot.add(new THREE.Mesh(legG, fur));
      d.add(pivot);
      set.push(pivot);
    }
    legs.push(set);
    deer.push(d);
    group.add(d);
    // Harness line back to the sleigh front.
    const hg = geo(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(46 * S, -19 * S, z * 0.4), new THREE.Vector3(x - 0.2, y, z)]));
    group.add(new THREE.Line(hg, harnessM));
  };
  for (const [x, y] of [[1.75, -0.42], [2.55, -0.36]]) for (const z of [-0.14, 0.14]) makeDeer(x, y, z);

  // Centre the model on its middle and scale it down to globe units in the view.
  const box = new THREE.Box3().setFromObject(group);
  const c = box.getCenter(new THREE.Vector3());
  for (const ch of group.children) ch.position.sub(c);

  return {
    group,
    lantern,
    head,
    legs,
    deer,
    dispose: () => disposables.forEach((d) => d.dispose()),
  };
}
