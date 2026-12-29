import * as THREE from 'three';
import { CSS3DObject } from 'three/examples/jsm/renderers/CSS3DRenderer.js';

function drawCSSLine(scene: THREE.Scene, start: THREE.Vector3, end: THREE.Vector3, color = 'white') {
    // First line (original)
    const div1 = document.createElement('div');
    div1.style.position = 'absolute';
    div1.style.width = '1px';
    div1.style.height = '2px';
    div1.style.background = color;
    div1.style.pointerEvents = 'none';

    const bar1 = new CSS3DObject(div1);
    const group = new THREE.Object3D();

    const mid = new THREE.Vector3().addVectors(start, end).multiplyScalar(0.5);
    group.position.copy(mid);

    const dir = new THREE.Vector3().subVectors(end, start).normalize();
    group.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir);

    const length = start.distanceTo(end);

    bar1.position.set(length / 2, 0, 0);
    bar1.scale.set(length, 1, 1);

    group.add(bar1);

    // Second line (perpendicular)
    const div2 = document.createElement('div');
    div2.style.position = 'absolute';
    div2.style.width = '1px';
    div2.style.height = '2px';
    div2.style.background = color;
    div2.style.pointerEvents = 'none';

    const bar2 = new CSS3DObject(div2);

    // Perpendicular direction: rotate 90 degrees around the bond axis (X)
    bar2.position.set(length / 2, 0, 0);
    bar2.scale.set(length, 1, 1);
    bar2.rotation.x = Math.PI / 2; // 90 degrees

    group.add(bar2);

    scene.add(group);

    return group;
}

function divToCSS3DObject(div: HTMLDivElement, position: THREE.Vector3, rotation: THREE.Euler): CSS3DObject {
      div.style.position = 'absolute';
      const cssObject = new CSS3DObject(div);
      cssObject.position.copy(position);
      cssObject.rotation.copy(rotation);
      return cssObject;
}

export { drawCSSLine, divToCSS3DObject };