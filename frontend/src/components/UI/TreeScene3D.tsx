import { useEffect, useRef, useState, type CSSProperties, type MutableRefObject, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Box3, MOUSE, PerspectiveCamera, Scene, TOUCH, Vector3 } from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS3DObject, CSS3DRenderer } from "three/addons/renderers/CSS3DRenderer.js";

/** A node is either a heading (label) or HTML content; children are linked to it in the scene. */
export type SceneNode = {
    id: string;
    label?: string;
    content?: ReactNode;
    children: SceneNode[];
};

export type SceneController = {
    reset: () => void;
    /** Frames a branch, or moves close to a leaf. */
    focus: (id: string) => void;
};

export type TreeScene3DProps = {
    tree: SceneNode;
    backgroundStyle: CSSProperties;
    ariaLabel?: string;
    controllerRef?: MutableRefObject<SceneController | null>;
};

type SceneEntry = {
    id: string;
    element: HTMLDivElement;
    content: ReactNode;
};

type PositionedNode = {
    node: SceneNode;
    position: Vector3;
    children: PositionedNode[];
};

type NodeSize = { width: number; height: number };

function randomOffset(index: number, salt: number): number {
    const value = Math.sin(index * 127.1 + salt * 311.7) * 43758.5453;
    return value - Math.floor(value) - 0.5;
}

function treeSeed(id: string): number {
    return Array.from(id).reduce((seed, character) => (seed * 31 + character.charCodeAt(0)) >>> 0, 0);
}

// Content changes are rendered through portals; only a structural change rebuilds the scene.
function structureKey(node: SceneNode): string {
    return `${node.id}${node.label !== undefined ? `#${node.label}` : ""}(${node.children.map(structureKey).join(",")})`;
}

function flatten(node: SceneNode): SceneNode[] {
    return [node, ...node.children.flatMap(flatten)];
}

function findPositioned(branch: PositionedNode, id: string): PositionedNode | undefined {
    if (branch.node.id === id) return branch;
    for (const child of branch.children) {
        const found = findPositioned(child, id);
        if (found) return found;
    }
    return undefined;
}

function nodeBounds(node: SceneNode, position: Vector3, sizes: Map<string, NodeSize>): Box3 {
    const size = sizes.get(node.id) ?? { width: node.label ? 180 : 380, height: node.label ? 40 : 160 };
    const rotation = node.label !== undefined ? 0 : randomOffset(treeSeed(node.id), 5) * 0.18;
    const padding = new Vector3(
        size.width / 2 + 24,
        size.height / 2 + 24,
        Math.abs(Math.sin(rotation)) * size.width / 2 + 16,
    );
    return new Box3(position.clone().sub(padding), position.clone().add(padding));
}

function branchBounds(branch: PositionedNode, sizes: Map<string, NodeSize>): Box3[] {
    return [nodeBounds(branch.node, branch.position, sizes), ...branch.children.flatMap((child) => branchBounds(child, sizes))];
}

// Pack card footprints rather than enclosing spheres; shallow depth keeps the initial view readable.
function arrangeTree(node: SceneNode, sizes: Map<string, NodeSize>): PositionedNode {
    const children = node.children.map((child) => arrangeTree(child, sizes));
    const occupied = [nodeBounds(node, new Vector3(), sizes)];
    const seed = treeSeed(node.id);
    children.forEach((child, index) => {
        const height = 1 - 2 * (index + 0.5) / children.length;
        const angle = index * 2.399963 + randomOffset(seed, 1) * Math.PI * 2;
        const ringRadius = Math.sqrt(1 - height * height);
        const direction = new Vector3(Math.cos(angle) * ringRadius, height, Math.sin(angle) * ringRadius);
        direction.applyAxisAngle(new Vector3(0, 0, 1), randomOffset(seed, 2) * 0.8);
        const planarLength = Math.hypot(direction.x, direction.y);
        if (planarLength < 1e-6) direction.set(1, 0, 0);
        else direction.z *= planarLength * 0.05;
        direction.normalize();
        const moving = branchBounds(child, sizes);
        const blocked: { start: number; end: number }[] = [];
        for (const box of moving) {
            for (const fixed of occupied) {
                let start = 0;
                let end = Infinity;
                for (const axis of ["x", "y"] as const) {
                    const min = fixed.min[axis] - box.max[axis];
                    const max = fixed.max[axis] - box.min[axis];
                    const velocity = direction[axis];
                    if (Math.abs(velocity) < 1e-8) {
                        if (min > 0 || max < 0) end = -1;
                    } else {
                        start = Math.max(start, Math.min(min / velocity, max / velocity));
                        end = Math.min(end, Math.max(min / velocity, max / velocity));
                    }
                }
                if (start <= end) blocked.push({ start, end });
            }
        }
        let distance = 48;
        for (const interval of blocked.sort((a, b) => a.start - b.start)) {
            if (interval.start > distance) break;
            if (interval.end >= distance) distance = interval.end + 1;
        }
        const offset = direction.multiplyScalar(distance);
        const translate = (branch: PositionedNode) => {
            branch.position.add(offset);
            branch.children.forEach(translate);
        };
        translate(child);
        occupied.push(...moving.map((box) => box.translate(offset)));
    });
    return {
        node,
        position: new Vector3(),
        children,
    };
}

function connect(scene: Scene, from: Vector3, to: Vector3) {
    const direction = to.clone().sub(from);
    const element = document.createElement("div");
    element.className = "pointer-events-none bg-white/20";
    element.style.width = `${direction.length()}px`;
    element.style.height = "1px";
    element.setAttribute("aria-hidden", "true");
    const line = new CSS3DObject(element);
    element.style.pointerEvents = "none";
    line.position.copy(from).add(to).multiplyScalar(0.5);
    line.quaternion.setFromUnitVectors(new Vector3(1, 0, 0), direction.normalize());
    scene.add(line);
    return line;
}

/** Full-viewport CSS3D tree. Nodes remain HTML; camera controls use empty scene space. */
export default function TreeScene3D({ tree: sourceTree, backgroundStyle, ariaLabel = "Scène 3D", controllerRef }: TreeScene3DProps) {
    const viewportRef = useRef<HTMLDivElement>(null);
    const resetRef = useRef<() => void>(() => {});
    const focusRef = useRef<(id: string) => void>(() => {});
    const [entries, setEntries] = useState<SceneEntry[]>([]);

    const layoutKey = structureKey(sourceTree);
    const treeRef = useRef(sourceTree);
    useEffect(() => {
        treeRef.current = sourceTree;
    }, [sourceTree]);

    useEffect(() => {
        if (!controllerRef) return;
        controllerRef.current = {
            reset: () => resetRef.current(),
            focus: (id) => focusRef.current(id),
        };
        return () => { controllerRef.current = null; };
    }, [controllerRef]);

    useEffect(() => {
        const viewport = viewportRef.current;
        if (!viewport) return;

        const scene = new Scene();
        const camera = new PerspectiveCamera(50, 1, 0.1, 1e9);
        const renderer = new CSS3DRenderer();
        renderer.domElement.className = "absolute inset-0";
        viewport.appendChild(renderer.domElement);
        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.dampingFactor = 0.08;
        controls.enableZoom = false;
        controls.maxPolarAngle = Math.PI * 0.85;
        // "Mouse 3" can mean middle or right depending on the convention, so both rotate.
        controls.mouseButtons = { LEFT: MOUSE.PAN, MIDDLE: MOUSE.ROTATE, RIGHT: MOUSE.ROTATE };
        controls.touches = { ONE: TOUCH.PAN, TWO: TOUCH.DOLLY_ROTATE };

        const initialTree = treeRef.current;
        const nextEntries: SceneEntry[] = [];
        const sizes = new Map<string, NodeSize>();
        const objects = new Map<string, CSS3DObject>();
        const links: { object: CSS3DObject; parent: string; child: string }[] = [];
        let tree = arrangeTree(initialTree, sizes);
        const boundsFor = (branch: PositionedNode): Box3 => {
            const bounds = new Box3();
            branchBounds(branch, sizes).forEach((box) => bounds.union(box));
            return bounds;
        };
        const renderBranch = (branch: PositionedNode, parent?: PositionedNode) => {
            const { node, position } = branch;
            if (parent) links.push({
                object: connect(scene, parent.position, position),
                parent: parent.node.id,
                child: node.id,
            });
            if (node.label !== undefined) {
                const heading = document.createElement("div");
                heading.className = "futura select-none whitespace-nowrap border border-white/30 bg-black/80 px-5 py-2 text-xl uppercase text-white";
                heading.textContent = node.label;
                heading.dataset.sampleRoot = node.id;
                const object = new CSS3DObject(heading);
                object.position.copy(position);
                scene.add(object);
                objects.set(node.id, object);
            } else {
                const element = document.createElement("div");
                element.className = "futura select-none [&_img]:pointer-events-none [&_img]:[-webkit-user-drag:none] [&_video]:pointer-events-none";
                element.dataset.sampleNode = node.id;
                element.dataset.sampleParent = parent?.node.id;
                const object = new CSS3DObject(element);
                object.position.copy(position);
                object.rotation.y = randomOffset(treeSeed(node.id), 5) * 0.18;
                scene.add(object);
                objects.set(node.id, object);
                nextEntries.push({ id: node.id, element, content: node.content });
            }
            branch.children.forEach((child) => renderBranch(child, branch));
        };
        renderBranch(tree);
        setEntries(nextEntries);
        let layoutFrame = 0;
        let hasNavigated = false;
        const applyLayout = () => {
            tree = arrangeTree(initialTree, sizes);
            const move = (branch: PositionedNode) => {
                objects.get(branch.node.id)?.position.copy(branch.position);
                branch.children.forEach(move);
            };
            move(tree);
            for (const link of links) {
                const from = objects.get(link.parent);
                const to = objects.get(link.child);
                if (!from || !to) continue;
                const direction = to.position.clone().sub(from.position);
                link.object.element.style.width = `${direction.length()}px`;
                link.object.position.copy(from.position).add(to.position).multiplyScalar(0.5);
                link.object.quaternion.setFromUnitVectors(new Vector3(1, 0, 0), direction.normalize());
            }
            if (!hasNavigated && sizes.size === objects.size) reset(false);
        };
        const nodeObserver = new ResizeObserver((observations) => {
            let changed = false;
            for (const observation of observations) {
                const element = observation.target;
                if (!(element instanceof HTMLElement)) continue;
                const id = element.dataset.sampleNode ?? element.dataset.sampleRoot;
                if (!id || !element.offsetWidth || !element.offsetHeight) continue;
                const size = { width: element.offsetWidth, height: element.offsetHeight };
                const previous = sizes.get(id);
                if (previous?.width === size.width && previous.height === size.height) continue;
                sizes.set(id, size);
                changed = true;
            }
            if (changed) {
                cancelAnimationFrame(layoutFrame);
                layoutFrame = requestAnimationFrame(applyLayout);
            }
        });
        objects.forEach((object) => nodeObserver.observe(object.element));

        let transition: {
            startedAt: number;
            fromPosition: Vector3;
            fromTarget: Vector3;
            toPosition: Vector3;
            toTarget: Vector3;
        } | null = null;
        const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
        const placeCamera = (target: Vector3, offset: Vector3, animated = true) => {
            if (animated) hasNavigated = true;
            controls.enableDamping = false;
            controls.update();
            const toTarget = target.clone();
            const toPosition = target.clone().add(offset);
            if (animated && !reducedMotion.matches) {
                transition = {
                    startedAt: performance.now(),
                    fromPosition: camera.position.clone(),
                    fromTarget: controls.target.clone(),
                    toPosition,
                    toTarget,
                };
            } else {
                transition = null;
                controls.target.copy(toTarget);
                camera.position.copy(toPosition);
                controls.update();
            }
            controls.enableDamping = true;
        };
        const frameBranch = (branch: PositionedNode, animated = true) => {
            const bounds = boundsFor(branch);
            const center = bounds.getCenter(new Vector3());
            const size = bounds.getSize(new Vector3());
            const halfHeight = Math.max(size.y / 2, size.x / (2 * Math.max(camera.aspect, 0.25)));
            const distance = halfHeight / Math.tan(camera.fov * Math.PI / 360) * 1.2 + size.z / 2 + 300;
            placeCamera(center, new Vector3(0, 0, distance), animated);
        };
        const approach = (position: Vector3) => {
            placeCamera(position, new Vector3(0, 0, Math.max(900, 700 / camera.aspect)));
        };
        const reset = (animated = true) => frameBranch(tree, animated);
        resetRef.current = reset;
        focusRef.current = (id) => {
            const branch = findPositioned(tree, id);
            if (!branch) return;
            if (branch.children.length) frameBranch(branch);
            else approach(branch.position);
        };
        const resize = () => {
            const { width, height } = viewport.getBoundingClientRect();
            if (!width || !height) return;
            camera.aspect = width / height;
            camera.updateProjectionMatrix();
            renderer.setSize(width, height);
        };
        resize();
        reset(false);
        const observer = new ResizeObserver(resize);
        observer.observe(viewport);

        // Translate camera and orbit target together so forward travel never stops at the target.
        const travel = (delta: number) => {
            if (!controls.enabled) return;
            hasNavigated = true;
            transition = null;
            const nearest = Math.min(...Array.from(objects.values(), (object) => camera.position.distanceTo(object.position)));
            const offset = camera.getWorldDirection(new Vector3())
                .multiplyScalar(-delta * Math.max(120, nearest) * 0.0015);
            camera.position.add(offset);
            controls.target.add(offset);
            controls.update();
        };
        const wheelTravel = (event: WheelEvent) => {
            if (!controls.enabled || event.defaultPrevented) return;
            event.preventDefault();
            const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
                : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? viewport.clientHeight : 1;
            travel(event.deltaY * unit);
        };
        const touchPoints = new Map<number, { x: number; y: number }>();
        const pinchTravel = (event: PointerEvent) => {
            if (event.pointerType !== "touch" || !touchPoints.has(event.pointerId)) return;
            const distance = () => {
                const [first, second] = Array.from(touchPoints.values());
                return first && second ? Math.hypot(first.x - second.x, first.y - second.y) : 0;
            };
            const previous = distance();
            touchPoints.set(event.pointerId, { x: event.clientX, y: event.clientY });
            const current = distance();
            if (previous > 0 && current > 0) travel(Math.log(previous / current) * 600);
        };
        // Only interactive controls inside nodes block camera drags; text and media pan the scene.
        const stopNodeDrag = (event: PointerEvent) => {
            hasNavigated = true;
            transition = null;
            if (event.pointerType === "touch") touchPoints.set(event.pointerId, { x: event.clientX, y: event.clientY });
            if (event.target instanceof Element && event.target.closest("[data-sample-node] :is(button, input, select, textarea, a, label)")) {
                controls.enabled = false;
            }
        };
        const resumeNavigation = (event: PointerEvent) => {
            touchPoints.delete(event.pointerId);
            controls.enabled = true;
        };
        renderer.domElement.addEventListener("pointerdown", stopNodeDrag, true);
        renderer.domElement.addEventListener("pointermove", pinchTravel, true);
        renderer.domElement.addEventListener("wheel", wheelTravel, { passive: false });
        document.addEventListener("pointerup", resumeNavigation);
        document.addEventListener("pointercancel", resumeNavigation);
        const focusNode = (event: MouseEvent) => {
            if (!(event.target instanceof Element) || event.target.closest("button, input, select, video, a")) return;
            const element = event.target.closest<HTMLElement>("[data-sample-node]");
            const object = scene.children.find((child) => child instanceof CSS3DObject && child.element === element);
            if (!object) return;
            approach(object.position);
        };
        renderer.domElement.addEventListener("dblclick", focusNode);
        const preventNativeDrag = (event: DragEvent) => event.preventDefault();
        renderer.domElement.addEventListener("dragstart", preventNativeDrag);
        let frame = 0;
        const animate = () => {
            if (transition) {
                const progress = Math.min(1, (performance.now() - transition.startedAt) / 1000);
                const eased = progress * progress * (3 - 2 * progress);
                camera.position.lerpVectors(transition.fromPosition, transition.toPosition, eased);
                controls.target.lerpVectors(transition.fromTarget, transition.toTarget, eased);
                if (progress === 1) transition = null;
            }
            controls.update();
            renderer.render(scene, camera);
            frame = requestAnimationFrame(animate);
        };
        animate();

        return () => {
            cancelAnimationFrame(frame);
            cancelAnimationFrame(layoutFrame);
            nodeObserver.disconnect();
            observer.disconnect();
            renderer.domElement.removeEventListener("pointerdown", stopNodeDrag, true);
            renderer.domElement.removeEventListener("pointermove", pinchTravel, true);
            renderer.domElement.removeEventListener("wheel", wheelTravel);
            document.removeEventListener("pointerup", resumeNavigation);
            document.removeEventListener("pointercancel", resumeNavigation);
            renderer.domElement.removeEventListener("dblclick", focusNode);
            renderer.domElement.removeEventListener("dragstart", preventNativeDrag);
            controls.dispose();
            scene.clear();
            renderer.domElement.remove();
            resetRef.current = () => {};
            focusRef.current = () => {};
        };
    }, [layoutKey]);

    const currentContent = new Map<string, ReactNode>(flatten(sourceTree).map((node) => [node.id, node.content] as const));

    return (
        <div className="fixed inset-0 z-40 overflow-hidden" style={{ ...backgroundStyle, backgroundImage: "none" }}>
            <div
                ref={viewportRef}
                aria-label={ariaLabel}
                className="absolute inset-0 cursor-grab active:cursor-grabbing"
            />
            {entries.map((entry) => createPortal(currentContent.get(entry.id) ?? entry.content, entry.element, entry.id))}
        </div>
    );
}
