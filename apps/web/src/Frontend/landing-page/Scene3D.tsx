/**
 * Decorative 3D objects for the landing page (three.js via react-three-fiber).
 * Loaded lazily by LandingPage, so three.js stays out of the main bundle.
 *
 * Lighting comes from a few glowing panels baked into an environment map once,
 * so nothing is fetched from the network (no HDR files).
 *
 * Performance notes
 * - Backdrop canvases cover only a box around their object; the camera's view
 *   offset crops the full-section view, so the picture is unchanged.
 * - Shaders are compiled as soon as a scene mounts (LandingPage mounts scenes
 *   while the browser is idle), so nothing compiles mid-scroll.
 * - Scroll position is read once per scroll event, not once per object per
 *   frame, so animation frames never force a layout.
 * - If a scene can't keep ~50fps, it lowers its own pixel ratio step by step.
 */
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react';
import type { ReactNode } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import {
  Color,
  DoubleSide,
  Mesh as ThreeMesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
} from 'three';
import type { Group, Mesh } from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import {
  BACKDROP_DEPTH,
  CAMERA_FOV,
  CAMERA_Z,
  WORLD_HEIGHT,
  backdropRadius,
  backdrops,
  isBackdrop,
} from './backdrops';
import type { BackdropFrame, BackdropKind, Finish, Shape } from './backdrops';

export type SceneKind = 'features' | 'final' | BackdropKind;

const reduced =
  typeof window !== 'undefined' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const MAX_DPR = 1.75;

/* Window-wide pointer position (-1..1), shared by every canvas through one
   listener. The canvases ignore pointer events so they never block the page. */
const pointer = { x: 0, y: 0 };
let pointerUsers = 0;
const onPointerMove = (e: PointerEvent) => {
  pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
  pointer.y = -((e.clientY / window.innerHeight) * 2 - 1);
};
function usePointer() {
  useEffect(() => {
    if (reduced) return;
    if (pointerUsers++ === 0) {
      window.addEventListener('pointermove', onPointerMove, { passive: true });
    }
    return () => {
      if (--pointerUsers === 0) window.removeEventListener('pointermove', onPointerMove);
    };
  }, []);
}

/* ------------------------------------------------------------------ */
/* Scroll progress                                                     */
/* ------------------------------------------------------------------ */

/** -1 when the tracked element is at the bottom of the viewport, +1 at the top. */
const ScrollProgress = createContext<{ current: number }>({ current: 0 });

/**
 * Tracks one element's position on scroll and resize only. Animation frames
 * read the cached value instead of measuring layout themselves.
 */
function ScrollTracker({ children }: { children: ReactNode }) {
  const canvas = useThree((s) => s.gl.domElement);
  const progress = useMemo(() => ({ current: 0 }), []);
  useEffect(() => {
    const measure = () => {
      const rect = canvas.getBoundingClientRect();
      progress.current = 1 - ((rect.top + rect.height / 2) / window.innerHeight) * 2;
    };
    measure();
    window.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
    };
  }, [canvas, progress]);
  return <ScrollProgress.Provider value={progress}>{children}</ScrollProgress.Provider>;
}

/* ------------------------------------------------------------------ */
/* Renderer helpers                                                    */
/* ------------------------------------------------------------------ */

/** Compiles every shader as soon as the scene mounts (off screen, while idle). */
function Warmup() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  useEffect(() => {
    // runs after the environment map is set, so the compiled programs match
    const id = requestAnimationFrame(() => {
      gl.compileAsync(scene, camera).catch(() => {});
    });
    return () => cancelAnimationFrame(id);
  }, [gl, scene, camera]);
  return null;
}

/**
 * Lowers the pixel ratio a step at a time (down to 1) if frames average
 * slower than ~50fps. On machines that keep up, nothing changes.
 */
function AdaptiveDpr() {
  const setDpr = useThree((s) => s.setDpr);
  const stats = useRef({
    time: 0,
    frames: 0,
    dpr: Math.min(MAX_DPR, Math.max(1, window.devicePixelRatio || 1)),
  });
  useFrame((_, delta) => {
    const s = stats.current;
    if (delta > 0.1) return; // resuming after a pause, not a slow frame
    s.time += delta;
    s.frames += 1;
    if (s.frames < 90) return;
    const average = s.time / s.frames;
    s.time = 0;
    s.frames = 0;
    if (average > 1 / 50 && s.dpr > 1) {
      s.dpr = Math.max(1, s.dpr - 0.25);
      setDpr(s.dpr);
    }
  });
  return null;
}

/**
 * Backdrops: the camera frames the whole section (as if the canvas covered
 * it) and renders only the box the canvas actually covers.
 */
function CroppedView({ frame }: { frame: BackdropFrame }) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  useLayoutEffect(() => {
    if (!(camera instanceof PerspectiveCamera)) return;
    camera.aspect = frame.width / frame.height;
    camera.setViewOffset(
      frame.width,
      frame.height,
      frame.left,
      frame.top,
      frame.size,
      frame.size
    );
    camera.updateProjectionMatrix();
  }, [camera, frame, size]);
  return null;
}

/* ------------------------------------------------------------------ */
/* Materials                                                           */
/* ------------------------------------------------------------------ */

function Glossy({ color = '#2563eb' }: { color?: string }) {
  return (
    <meshPhysicalMaterial
      color={color}
      roughness={0.16}
      metalness={0.1}
      clearcoat={1}
      clearcoatRoughness={0.08}
      envMapIntensity={1.4}
    />
  );
}

/* Glass that lets the page show through (real alpha, not transmission, which
   can't see the HTML behind the canvas). */
function Glass() {
  return (
    <meshPhysicalMaterial
      color="#93c5fd"
      transparent
      opacity={0.42}
      roughness={0.04}
      metalness={0.1}
      clearcoat={1}
      iridescence={0.7}
      iridescenceIOR={1.3}
      envMapIntensity={2}
      depthWrite={false}
    />
  );
}

function Chrome() {
  return (
    <meshStandardMaterial
      color="#dbeafe"
      metalness={1}
      roughness={0.1}
      envMapIntensity={1.3}
    />
  );
}

/* [colour, intensity, position, size] of each glowing panel in the studio */
const panels: [string, number, [number, number, number], [number, number]][] = [
  ['#7dd3fc', 4, [0, 5, 3], [10, 2]], // sky strip above
  ['#2563eb', 2.5, [-6, 0, 2], [8, 5]], // blue wall on the left
  ['#ffffff', 3, [5, 2, 4], [2, 2]], // small white key light
  ['#38bdf8', 1.5, [0, -5, -2], [12, 2]], // sky bounce from below
];

/** Bakes the panels into scene.environment once, for reflections. */
function Studio() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  useLayoutEffect(() => {
    const room = new Scene();
    const plane = new PlaneGeometry(1, 1);
    const materials = panels.map(([color, intensity, position, [w, h]]) => {
      const material = new MeshBasicMaterial({
        color: new Color(color).multiplyScalar(intensity),
        side: DoubleSide,
        toneMapped: false,
      });
      const panel = new ThreeMesh(plane, material);
      panel.position.set(...position);
      panel.scale.set(w, h, 1);
      panel.lookAt(0, 0, 0);
      room.add(panel);
      return material;
    });
    const pmrem = new PMREMGenerator(gl);
    const target = pmrem.fromScene(room, 0.02);
    scene.environment = target.texture;
    return () => {
      scene.environment = null;
      target.dispose();
      pmrem.dispose();
      plane.dispose();
      materials.forEach((m) => m.dispose());
    };
  }, [gl, scene]);
  return null;
}

function RoundedBox({
  size,
  radius,
  children,
}: {
  size: number;
  radius: number;
  children: ReactNode;
}) {
  const geometry = useMemo(
    () => new RoundedBoxGeometry(size, size, size, 6, radius),
    [size, radius]
  );
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh geometry={geometry}>{children}</mesh>;
}

/* ------------------------------------------------------------------ */
/* Motion                                                              */
/* ------------------------------------------------------------------ */

/** Tilts its children toward the cursor and turns them as the canvas scrolls by. */
function Rig({ children, strength = 1 }: { children: ReactNode; strength?: number }) {
  const ref = useRef<Group>(null);
  const progress = useContext(ScrollProgress);
  useFrame((_, delta) => {
    const group = ref.current;
    if (!group || reduced) return;
    const scroll = progress.current;
    const targetX = (-pointer.y * 0.25 + scroll * 0.2) * strength;
    const targetY = (pointer.x * 0.4 + scroll * 0.6) * strength;
    const ease = Math.min(1, delta * 3);
    group.rotation.x += (targetX - group.rotation.x) * ease;
    group.rotation.y += (targetY - group.rotation.y) * ease;
  });
  return <group ref={ref}>{children}</group>;
}

/** Slow constant spin on one object. */
function Spin({
  children,
  speed = [0.2, 0.3, 0],
}: {
  children: ReactNode;
  speed?: [number, number, number];
}) {
  const ref = useRef<Group>(null);
  useFrame((_, delta) => {
    const group = ref.current;
    if (!group || reduced) return;
    group.rotation.x += speed[0] * delta;
    group.rotation.y += speed[1] * delta;
    group.rotation.z += speed[2] * delta;
  });
  return <group ref={ref}>{children}</group>;
}

/** Gentle bob and sway. Each instance starts at a random phase. */
function Floating({ children, speed = 1.6 }: { children: ReactNode; speed?: number }) {
  const ref = useRef<Group>(null);
  const phase = useMemo(() => Math.random() * 100, []);
  useFrame(({ clock }) => {
    const group = ref.current;
    if (!group || reduced) return;
    const t = clock.elapsedTime * speed * 0.5 + phase;
    group.position.y = Math.sin(t) * 0.12;
    group.rotation.x = Math.cos(t * 0.8) * 0.08;
    group.rotation.z = Math.sin(t * 0.6) * 0.06;
  });
  return <group ref={ref}>{children}</group>;
}

/** Moves its children up a little as the section scrolls up the screen. */
function Parallax({ children, amount }: { children: ReactNode; amount: number }) {
  const ref = useRef<Group>(null);
  const progress = useContext(ScrollProgress);
  useFrame(() => {
    const group = ref.current;
    if (!group || reduced) return;
    group.position.y += (progress.current * amount - group.position.y) * 0.1;
  });
  return <group ref={ref}>{children}</group>;
}

/* ------------------------------------------------------------------ */
/* Scenes                                                              */
/* ------------------------------------------------------------------ */

/** Features: an abstract lens — a glossy ring around a chrome pupil. */
function LensScene() {
  const pupil = useRef<Mesh>(null);
  useFrame(() => {
    // the pupil looks toward the cursor inside its ring
    const p = pupil.current;
    if (!p || reduced) return;
    p.position.x += (pointer.x * 0.22 - p.position.x) * 0.08;
    p.position.y += (pointer.y * 0.22 - p.position.y) * 0.08;
  });
  return (
    <Rig>
      <Floating>
        <group rotation={[0.35, -0.45, 0.1]}>
          <mesh>
            <torusGeometry args={[1.15, 0.34, 40, 112]} />
            <Glossy />
          </mesh>
          <mesh ref={pupil}>
            <sphereGeometry args={[0.52, 48, 48]} />
            <Chrome />
          </mesh>
        </group>
      </Floating>
      <Floating speed={2.2}>
        <group position={[1.75, 1.05, -0.4]}>
          <Spin speed={[0.35, 0.45, 0]}>
            <RoundedBox size={0.62} radius={0.14}>
              <Glass />
            </RoundedBox>
          </Spin>
        </group>
      </Floating>
      <Floating speed={1.9}>
        <mesh position={[-1.7, -1.05, 0.3]}>
          <sphereGeometry args={[0.24, 32, 32]} />
          <Glossy color="#38bdf8" />
        </mesh>
      </Floating>
    </Rig>
  );
}

/**
 * Final call to action: shapes at the top-left and bottom-right corners of
 * the box. The canvas is larger than the box (see .lp-3d-final in the CSS);
 * the box's corners are found from that inset so each shape is placed in
 * pixels relative to a corner, with room around it so it is never clipped.
 * Each cluster tilts around its own centre, not the canvas centre, so the
 * tilt doesn't swing the shapes out of the canvas.
 */
function CornerScene() {
  const viewport = useThree((s) => s.viewport);
  const size = useThree((s) => s.size);
  const canvas = useThree((s) => s.gl.domElement);

  // How far the canvas extends past the box on each side, in px
  // (read only when the canvas is resized, not per frame)
  const [outX, outY] = useMemo(() => {
    const slot = canvas.closest('.lp-3d');
    if (!slot) return [0, 0];
    const style = getComputedStyle(slot);
    return [-parseFloat(style.left) || 0, -parseFloat(style.top) || 0];
  }, [canvas, size]);

  const u = viewport.height / size.height; // world units per px
  const s = Math.min(1, size.width / 1300); // smaller shapes on small screens
  const left = -viewport.width / 2 + outX * u;
  const right = viewport.width / 2 - outX * u;
  const top = viewport.height / 2 - outY * u;
  const bottom = -viewport.height / 2 + outY * u;

  return (
    <>
      {/* top-left corner: cube sits on the corner, a chrome ball inside */}
      <group position={[left + 30 * u, top - 10 * u, 0]} scale={s}>
        <Rig strength={0.5}>
          <Floating>
            <Spin speed={[0.25, 0.35, 0]}>
              <RoundedBox size={0.9} radius={0.2}>
                <Glossy />
              </RoundedBox>
            </Spin>
          </Floating>
        </Rig>
      </group>
      <group position={[left + 150 * u * s, top - 140 * u * s, 0.4]} scale={s}>
        <Floating speed={2.3}>
          <mesh>
            <sphereGeometry args={[0.22, 32, 32]} />
            <Chrome />
          </mesh>
        </Floating>
      </group>

      {/* bottom-right corner: glass ring on the corner, a gem beside it */}
      <group position={[right - 40 * u, bottom + 20 * u, 0]} scale={s}>
        <Rig strength={0.5}>
          <Floating speed={1.4}>
            <group rotation={[0.9, 0.3, 0]}>
              <Spin speed={[0, 0.3, 0.2]}>
                <mesh>
                  <torusGeometry args={[0.6, 0.22, 32, 96]} />
                  <Glass />
                </mesh>
              </Spin>
            </group>
          </Floating>
        </Rig>
      </group>
      <group position={[right - 190 * u * s, bottom - 10 * u, 0.3]} scale={s}>
        <Floating speed={2}>
          <Spin speed={[0.3, 0.4, 0]}>
            <mesh>
              <icosahedronGeometry args={[0.26, 0]} />
              <Glossy color="#38bdf8" />
            </mesh>
          </Spin>
        </Floating>
      </group>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Section backdrops                                                   */
/* ------------------------------------------------------------------ */

function BigShape({ shape, r }: { shape: Shape; r: number }) {
  switch (shape) {
    case 'knot':
      return <torusKnotGeometry args={[r * 0.55, r * 0.2, 192, 32]} />;
    case 'sphere':
      return <sphereGeometry args={[r, 64, 64]} />;
    case 'torus':
      return <torusGeometry args={[r * 0.7, r * 0.28, 48, 128]} />;
    case 'capsule':
      return <capsuleGeometry args={[r * 0.4, r * 1.05, 16, 48]} />;
    case 'gem':
      return <icosahedronGeometry args={[r * 0.85, 0]} />;
  }
}

function BigFinish({ finish }: { finish: Finish }) {
  if (finish === 'glass') return <Glass />;
  if (finish === 'chrome') return <Chrome />;
  return <Glossy color={finish === 'sky' ? '#0ea5e9' : '#2563eb'} />;
}

/** The big object, laid out against the whole section (see CroppedView). */
function BackdropScene({ kind, frame }: { kind: BackdropKind; frame: BackdropFrame }) {
  const { shape, finish, x, y, tilt } = backdrops[kind];
  const u = WORLD_HEIGHT / frame.height; // world units per px
  const half = Math.min(560, (frame.width - 48) / 2) * u; // .lp-container half-width
  const r = backdropRadius(frame.width, frame.height) * u;
  return (
    <group position={[x * half, y * WORLD_HEIGHT, -BACKDROP_DEPTH]}>
      <Parallax amount={r * 0.15}>
        <Rig strength={0.35}>
          <Floating speed={0.7}>
            <group rotation={tilt}>
              <Spin speed={shape === 'sphere' ? [0, 0.15, 0] : [0.06, 0.12, 0]}>
                <mesh>
                  <BigShape shape={shape} r={r} />
                  <BigFinish finish={finish} />
                </mesh>
              </Spin>
            </group>
          </Floating>
        </Rig>
      </Parallax>
    </group>
  );
}

export default function Scene3D({
  kind,
  active,
  frame,
}: {
  kind: SceneKind;
  active: boolean;
  /** Backdrops only: the section and the box this canvas covers in it */
  frame?: BackdropFrame;
}) {
  usePointer();
  const backdrop = isBackdrop(kind) && frame ? kind : null;
  // stable object, so the Canvas never recreates its camera on re-render
  const camera = useMemo(
    () => ({ position: [0, 0, CAMERA_Z] as [number, number, number], fov: CAMERA_FOV, manual: !!backdrop }),
    [backdrop]
  );
  return (
    <Canvas
      frameloop={active ? 'always' : 'never'}
      dpr={[1, MAX_DPR]}
      camera={camera}
      gl={{ alpha: true, antialias: true }}
      fallback={null}
      // the Canvas wraps <canvas> in its own div, which would catch clicks
      style={{ pointerEvents: 'none' }}
    >
      <ambientLight intensity={0.3} />
      <directionalLight position={[3, 5, 4]} intensity={1.2} />
      <Studio />
      <AdaptiveDpr />
      {/* tracks the canvas box, which stays put when the section's content
          grows (an FAQ answer opening), so the object doesn't drift */}
      <ScrollTracker>
        {backdrop && frame ? (
          <>
            <CroppedView frame={frame} />
            <BackdropScene kind={backdrop} frame={frame} />
          </>
        ) : kind === 'features' ? (
          <LensScene />
        ) : (
          <CornerScene />
        )}
      </ScrollTracker>
      <Warmup />
    </Canvas>
  );
}
