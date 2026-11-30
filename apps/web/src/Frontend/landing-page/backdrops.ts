/**
 * Placement of the big section-backdrop objects. Shared by LandingPage (which
 * sizes each canvas to a box around its object) and Scene3D (which draws the
 * object). Kept free of three.js so the main bundle doesn't pull it in.
 */

export type BackdropKind = 'workflow' | 'roles' | 'institutions' | 'privacy' | 'faq';
export type Shape = 'knot' | 'sphere' | 'torus' | 'capsule' | 'gem';
export type Finish = 'glossy' | 'sky' | 'glass' | 'chrome';

/**
 * One big object per section. `x` is measured in container half-widths from
 * the centre (1 = the content's right edge, where cards end), so each object
 * sits half behind the cards and half outside them. `y` is a fraction of the
 * section height from its centre (positive = up).
 */
export const backdrops: Record<
  BackdropKind,
  { shape: Shape; finish: Finish; x: number; y: number; tilt: [number, number, number] }
> = {
  workflow: { shape: 'knot', finish: 'glossy', x: 1.15, y: 0.1, tilt: [0.4, 0.2, 0] },
  roles: { shape: 'sphere', finish: 'glass', x: -0.95, y: -0.1, tilt: [0, 0, 0] },
  institutions: { shape: 'torus', finish: 'sky', x: 0.95, y: -0.12, tilt: [1.1, 0.35, 0] },
  privacy: { shape: 'capsule', finish: 'glossy', x: 0, y: -0.12, tilt: [0, 0, 1.05] },
  faq: { shape: 'gem', finish: 'chrome', x: 0.62, y: 0.08, tilt: [0.3, 0.5, 0] },
};

export const isBackdrop = (kind: string): kind is BackdropKind => kind in backdrops;

/* Camera shared by every scene */
export const CAMERA_Z = 7;
export const CAMERA_FOV = 35;
/** World units visible top-to-bottom at z = 0 */
export const WORLD_HEIGHT = 2 * CAMERA_Z * Math.tan(((CAMERA_FOV / 2) * Math.PI) / 180);
/** Backdrop objects sit this far behind z = 0 */
export const BACKDROP_DEPTH = 0.5;

/** The section a backdrop is drawn for, and the box its canvas covers (px). */
export type BackdropFrame = {
  width: number; // section
  height: number;
  left: number; // canvas box, relative to the section
  top: number;
  size: number;
};

/** Object radius in px for a section of the given size. */
export function backdropRadius(width: number, height: number) {
  return Math.min(0.24 * height, 0.22 * width);
}

/**
 * Square box around the object as it appears on screen, with room for its
 * spin, float, parallax and perspective, so the object is never clipped.
 */
export function backdropFrame(kind: BackdropKind, width: number, height: number): BackdropFrame {
  const { x, y } = backdrops[kind];
  const half = Math.min(560, (width - 48) / 2); // .lp-container half-width
  const depth = CAMERA_Z / (CAMERA_Z + BACKDROP_DEPTH); // on-screen shrink
  const cx = width / 2 + x * half * depth;
  const cy = height / 2 - y * height * depth;
  const size = Math.ceil(backdropRadius(width, height) * depth * 3.6);
  return {
    width,
    height,
    left: Math.round(cx - size / 2),
    top: Math.round(cy - size / 2),
    size,
  };
}
