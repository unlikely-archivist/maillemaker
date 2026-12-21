// three.js E4-1 preview: InstancedMesh of tori (3D PBR metal) or flat discs (2D chart mode), orthographic top-down camera.
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { e41Ring, type E41Layout } from "../core/e41-solver.ts";
import { forEachJoin, isJapanese, joinEndsPresent, joinTarget, smallColor, smallRingPlacement, smallSizeId, smallsPerSlot } from "../core/japanese.ts";
import { EMPTY, rowLength, type Pattern, type RingRef } from "../core/pattern.ts";
import { findRingSize, type RingSize } from "../core/ring-sizes.ts";
import type { BackdropMode, ViewMode } from "./state.ts";

/** A ring under the pointer: a large/E4-1 ring, or with `small` set a Japanese small ring. */
export type RingHit = RingRef;

/** Which rings a click can land on in a Japanese weave. */
export type PickTarget = "any" | "large" | "small";

const BACKDROPS: Record<BackdropMode, string> = {
  dark: "#000000",
  slate: "#202020",
  light: "#d4d4d4",
};

export class Preview {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -100, 100);
  private mesh?: THREE.InstancedMesh;
  private smallMesh?: THREE.InstancedMesh;
  private smallOfInstance: { r: number; c: number; k: number }[] = [];
  private smallPlaceOfInstance: { pos: THREE.Vector3; q: THREE.Quaternion; center: THREE.Vector2 }[] = [];
  private smallSize?: RingSize;
  private slotOfInstance: number[] = [];
  private placeOfInstance: { pos: THREE.Vector3; q: THREE.Quaternion }[] = [];
  private instanceOfSlot = new Map<number, number>();
  private material3d: THREE.MeshStandardMaterial;
  private material2d: THREE.MeshBasicMaterial;
  private pattern?: Pattern;
  private layout?: E41Layout;
  private size?: RingSize;
  private viewMode: ViewMode = "3d";
  private backdrop: BackdropMode = "dark";
  private highlightedRow: number | null = null;
  private dirty = true;
  private viewHeightMm = 100; // world height visible at zoom 1
  private guides?: THREE.Group;
  private guidesOn = false;
  private overlay?: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private hoverGroup?: THREE.Group;
  private rowBand?: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private cameraListeners: (() => void)[] = [];

  constructor(private container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    container.appendChild(this.renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.background = new THREE.Color(BACKDROPS[this.backdrop]);

    const key = new THREE.DirectionalLight(0xffffff, 1.35);
    key.position.set(-45, 65, 110);
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0xffffff, 0.55);
    rim.position.set(55, -50, 75);
    this.scene.add(rim);

    this.material3d = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.92, roughness: 0.30 });
    this.material2d = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    this.camera.position.set(0, 0, 50);

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    const loop = () => {
      if (this.dirty) {
        this.renderer.render(this.scene, this.camera);
        this.dirty = false;
      }
      requestAnimationFrame(loop);
    };
    loop();
  }

  onCameraChange(fn: () => void): void {
    this.cameraListeners.push(fn);
  }

  private emitCameraChange(): void {
    for (const fn of this.cameraListeners) fn();
  }

  setViewMode(mode: ViewMode): void {
    if (this.viewMode === mode) return;
    this.viewMode = mode;
    if (this.pattern && this.layout && this.size) {
      this.build();
      this.updateColors();
    }
    this.dirty = true;
  }

  setBackdrop(mode: BackdropMode): void {
    this.backdrop = mode;
    this.scene.background = new THREE.Color(BACKDROPS[mode]);
    this.dirty = true;
  }

  setHighlightedRow(row: number | null): void {
    this.highlightedRow = row;
    this.updateRowBand();
    this.updateColors();
  }

  /** Rebuild geometry and placement (ring size, layout or grid shape changed). */
  setPattern(p: Pattern, layout: E41Layout, size: RingSize, fit = false): void {
    const shapeChanged =
      !this.pattern || !this.size || this.size !== size || this.layout !== layout ||
      this.pattern.cols !== p.cols || this.pattern.rows !== p.rows || this.pattern.rowMode !== p.rowMode ||
      (this.pattern.weave ?? "e41") !== (p.weave ?? "e41") || smallSizeId(this.pattern) !== smallSizeId(p);
    this.pattern = p;
    if (shapeChanged) {
      this.layout = layout;
      this.size = size;
      this.build();
    }
    this.updateRowBand();
    this.updateColors();
    if (fit) this.fit();
    this.dirty = true;
  }

  private build(): void {
    const p = this.pattern!, layout = this.layout!, size = this.size!;
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.mesh.geometry.dispose();
      this.mesh.dispose();
    }
    const bigR = (size.idMm + size.wireMm) / 2;
    const is2d = this.viewMode === "2d";
    const jp = isJapanese(p);
    // Japanese charts shrink the large-ring dots so the small rings between them show
    const geom = is2d
      ? new THREE.CircleGeometry(Math.min(layout.sx, layout.sy) * (jp ? 0.32 : 0.44), 24)
      : new THREE.TorusGeometry(bigR, size.wireMm / 2, 10, 32);

    this.slotOfInstance = [];
    this.placeOfInstance = [];
    this.instanceOfSlot.clear();
    for (let r = 0; r < p.rows; r++) {
      for (let c = 0; c < rowLength(p, r); c++) {
        this.instanceOfSlot.set(r * p.cols + c, this.slotOfInstance.length);
        this.slotOfInstance.push(r * p.cols + c);
      }
    }
    const mesh = new THREE.InstancedMesh(geom, is2d ? this.material2d : this.material3d, this.slotOfInstance.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
    const zAxis = new THREE.Vector3(0, 0, 1);
    const flatQ = new THREE.Quaternion();
    this.slotOfInstance.forEach((slot, i) => {
      const row = Math.floor(slot / p.cols), col = slot % p.cols;
      const { center, normal } = e41Ring(row, col, layout);
      pos.set(center[0], -center[1], is2d ? 0 : center[2]);
      if (is2d) {
        q.copy(flatQ);
      } else {
        q.setFromUnitVectors(zAxis, new THREE.Vector3(normal[0], normal[1], normal[2]));
      }
      this.placeOfInstance[i] = { pos: pos.clone(), q: q.clone() };
      mesh.setMatrixAt(i, m.compose(pos, q, one));
    });
    mesh.instanceMatrix.needsUpdate = true;
    this.mesh = mesh;
    this.scene.add(mesh);
    this.buildSmallRings();
    this.buildGuides();
  }

  /** Japanese weaves: one instance per small ring, standing across its join (3D) or a short bar across it (2D chart). */
  private buildSmallRings(): void {
    const p = this.pattern!, layout = this.layout!;
    if (this.smallMesh) {
      this.scene.remove(this.smallMesh);
      this.smallMesh.geometry.dispose();
      this.smallMesh.dispose();
      this.smallMesh = undefined;
    }
    this.smallOfInstance = [];
    this.smallPlaceOfInstance = [];
    if (!isJapanese(p)) return;
    const small = (this.smallSize = findRingSize(smallSizeId(p)));
    const is2d = this.viewMode === "2d";
    const doubled = smallsPerSlot(p) === 6;
    const geom = is2d
      ? new THREE.PlaneGeometry(layout.sx * 0.3, layout.sx * (doubled ? 0.085 : 0.13))
      : new THREE.TorusGeometry((small.idMm + small.wireMm) / 2, small.wireMm / 2, 8, 24);
    forEachJoin(p, (r, c, k) => this.smallOfInstance.push({ r, c, k }));
    const mesh = new THREE.InstancedMesh(geom, is2d ? this.material2d : this.material3d, Math.max(1, this.smallOfInstance.length));
    mesh.count = this.smallOfInstance.length;
    const m = new THREE.Matrix4(), one = new THREE.Vector3(1, 1, 1), zAxis = new THREE.Vector3(0, 0, 1), xAxis = new THREE.Vector3(1, 0, 0);
    this.smallOfInstance.forEach(({ r, c, k }, i) => {
      const { center, normal, dir } = smallRingPlacement(p, r, c, k, layout, small);
      const q = new THREE.Quaternion();
      let pos: THREE.Vector3;
      if (is2d) {
        // a bar along the join, the pair side by side across it
        // the pair sits close together across the join, so both bars fit in the gap between the large-ring dots
        const side = doubled ? (k % 2 === 0 ? 1 : -1) : 0;
        const px = -dir[1], py = dir[0];
        const [tr, tc] = joinTarget(r, c, Math.floor(k / (doubled ? 2 : 1)));
        const mx = (c + tc) * layout.sx / 2 + ((r % 2) + (tr % 2)) * layout.sx / 4 + px * side * layout.sx * 0.05;
        const my = (r + tr) * layout.sy / 2 + py * side * layout.sx * 0.05;
        pos = new THREE.Vector3(mx, -my, 1);
        q.setFromUnitVectors(xAxis, new THREE.Vector3(dir[0], -dir[1], 0).normalize());
      } else {
        pos = new THREE.Vector3(center[0], -center[1], center[2]);
        q.setFromUnitVectors(zAxis, new THREE.Vector3(normal[0], -normal[1], normal[2]).normalize());
      }
      this.smallPlaceOfInstance[i] = { pos, q, center: new THREE.Vector2(pos.x, pos.y) };
      mesh.setMatrixAt(i, m.compose(pos, q, one));
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.renderOrder = 2;
    this.smallMesh = mesh;
    this.scene.add(mesh);
  }

  /** Show or hide the grid (every 5 rings), center lines and quarter lines. */
  toggleGuides(): boolean {
    this.guidesOn = !this.guidesOn;
    if (this.guides) this.guides.visible = this.guidesOn;
    this.dirty = true;
    return this.guidesOn;
  }

  private buildGuides(): void {
    const p = this.pattern!, layout = this.layout!;
    if (this.guides) {
      this.scene.remove(this.guides);
      this.guides.traverse((o) => o instanceof THREE.LineSegments && (o.geometry.dispose(), (o.material as THREE.Material).dispose()));
    }
    const x = (c: number) => e41Ring(0, c, layout).center[0], y = (r: number) => -e41Ring(r, 0, layout).center[1];
    const pad = 4, x0 = x(0) - pad, x1 = x(p.cols - 1) + pad, y0 = y(0) + pad, y1 = y(p.rows - 1) - pad;
    const between = (f: (i: number) => number, i: number) => (f(i - 1) + f(i)) / 2;
    const lines = (xs: number[], ys: number[], color: string, opacity: number, dashed = false) => {
      const pts: number[] = [];
      for (const v of xs) pts.push(v, y0, 25, v, y1, 25);
      for (const v of ys) pts.push(x0, v, 25, x1, v, 25);
      const g = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
      const opts = { color, transparent: true, opacity, depthTest: false, toneMapped: false };
      const seg = new THREE.LineSegments(g, dashed ? new THREE.LineDashedMaterial({ ...opts, dashSize: 3, gapSize: 2 }) : new THREE.LineBasicMaterial(opts));
      if (dashed) seg.computeLineDistances();
      seg.renderOrder = 20;
      return seg;
    };
    const every5 = (n: number, f: (i: number) => number) => Array.from({ length: Math.floor((n - 1) / 5) }, (_, k) => between(f, (k + 1) * 5));
    const midX = (x(0) + x(p.cols - 1)) / 2, midY = (y(0) + y(p.rows - 1)) / 2;
    const q = (a: number, b: number) => [a + (b - a) / 4, a + (3 * (b - a)) / 4];
    this.guides = new THREE.Group();
    this.guides.add(
      lines(every5(p.cols, x), every5(p.rows, y), "#ffffff", 0.35),
      lines(q(x(0), x(p.cols - 1)), q(y(0), y(p.rows - 1)), "#38bdf8", 0.9, true),
      lines([midX], [midY], "#ffffff", 0.95),
    );
    this.guides.visible = this.guidesOn;
    this.scene.add(this.guides);
  }

  private updateRowBand(): void {
    if (this.rowBand) {
      this.scene.remove(this.rowBand);
      this.rowBand.geometry.dispose();
      this.rowBand.material.dispose();
      this.rowBand = undefined;
    }
    const p = this.pattern, l = this.layout;
    if (!p || !l || this.highlightedRow === null || this.highlightedRow < 0 || this.highlightedRow >= p.rows) {
      this.dirty = true;
      return;
    }
    const b = this.bounds();
    const w = b.max.x - b.min.x + l.sx;
    const h = l.sy * 1.12;
    const cy = -this.highlightedRow * l.sy;
    const mat = new THREE.MeshBasicMaterial({ color: "#c81d36", transparent: true, opacity: 0.22, depthTest: false, toneMapped: false });
    this.rowBand = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    this.rowBand.position.set((b.min.x + b.max.x) / 2, cy, 12);
    this.rowBand.renderOrder = 8;
    this.scene.add(this.rowBand);
    this.dirty = true;
  }

  /** Subtle ring cursor showing which ring(s) will be painted on click/drag. */
  setHoverRings(hits: RingHit[]): void {
    if (this.hoverGroup) {
      this.scene.remove(this.hoverGroup);
      this.hoverGroup.traverse((o) => {
        if (o instanceof THREE.LineLoop) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
      });
      this.hoverGroup = undefined;
    }
    const l = this.layout, s = this.size;
    if (!hits.length || !l || !s) {
      this.dirty = true;
      return;
    }
    const r = Math.min(l.sx, l.sy) * 0.48;
    const segs = 24;
    const pts: number[] = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pts.push(Math.cos(a) * r, Math.sin(a) * r, 0);
    }
    const geom = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    const mat = new THREE.LineBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.85, depthTest: false, toneMapped: false });
    this.hoverGroup = new THREE.Group();
    for (const h of hits) {
      const loop = new THREE.LineLoop(geom, mat);
      if (h.small !== undefined) {
        const at = this.smallCenter(h);
        if (!at) continue;
        loop.scale.setScalar(0.34);
        loop.position.set(at.x, at.y, 28);
        loop.renderOrder = 25;
        this.hoverGroup.add(loop);
        continue;
      }
      const { center } = e41Ring(h.row, h.col, l);
      loop.position.set(center[0], -center[1], 28);
      loop.renderOrder = 25;
      this.hoverGroup.add(loop);
    }
    this.scene.add(this.hoverGroup);
    this.dirty = true;
  }

  /** Where a small ring shows on screen, in world mm (y up). */
  private smallCenter(h: RingHit): THREE.Vector2 | null {
    const i = this.smallOfInstance.findIndex((s) => s.r === h.row && s.c === h.col && s.k === h.small);
    return i < 0 ? null : this.smallPlaceOfInstance[i].center;
  }

  private updateSmallColors(cache: THREE.Color[], dimColor: THREE.Color, hideGaps = false): void {
    const p = this.pattern, mesh = this.smallMesh;
    if (!p || !mesh) return;
    const color = new THREE.Color();
    const m = new THREE.Matrix4(), full = new THREE.Vector3(1, 1, 1), small = new THREE.Vector3(0.2, 0.2, 0.2), zero = new THREE.Vector3(0, 0, 0);
    const hl = this.highlightedRow;
    this.smallOfInstance.forEach(({ r, c, k }, i) => {
      const at = this.smallPlaceOfInstance[i];
      const ends = joinEndsPresent(p, r, c, k);
      const idx = smallColor(p, r, c, k);
      // a join whose large rings are gone isn't there at all; a small ring left out of a join shows as a pinpoint
      const scale = !ends ? zero : idx === EMPTY ? (hideGaps ? zero : small) : full;
      if (idx === EMPTY) color.set(this.backdrop === "light" ? "#aaaaaa" : "#262626");
      else color.copy(cache[idx] ?? color.set("#f0f"));
      if (hl !== null && r !== hl) color.lerp(dimColor, 0.62);
      mesh.setColorAt(i, color);
      mesh.setMatrixAt(i, m.compose(at.pos, at.q, scale));
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.instanceMatrix.needsUpdate = true;
  }

  updateColors(): void {
    const p = this.pattern, mesh = this.mesh;
    if (!p || !mesh) return;
    const color = new THREE.Color();
    const dimColor = new THREE.Color(BACKDROPS[this.backdrop]);
    const cache = p.palette.map((c) => new THREE.Color(c.hex));
    // a gap (no ring) shows as a subtle tiny pinpoint so empty cut-outs stay clean but can still be painted back
    const m = new THREE.Matrix4(), full = new THREE.Vector3(1, 1, 1), small = new THREE.Vector3(0.14, 0.14, 0.14);
    const hl = this.highlightedRow;
    this.slotOfInstance.forEach((slot, i) => {
      const row = Math.floor(slot / p.cols);
      const idx = p.rings[slot], at = this.placeOfInstance[i];
      if (idx === EMPTY) {
        color.set(this.backdrop === "light" ? "#aaaaaa" : "#262626");
      } else {
        color.copy(cache[idx] ?? color.set("#f0f"));
      }
      if (hl !== null && row !== hl) {
        color.lerp(dimColor, 0.62);
      }
      mesh.setColorAt(i, color);
      mesh.setMatrixAt(i, m.compose(at.pos, at.q, idx === EMPTY ? small : full));
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.instanceMatrix.needsUpdate = true;
    this.updateSmallColors(cache, dimColor);
    this.dirty = true;
  }

  /** Show a tracing image above the rings, covering the world rect (top-left x0,y0; size w×h mm), or hide it with null. */
  setOverlay(image: HTMLCanvasElement | null, rect?: { x0: number; y0: number; w: number; h: number }, opacity = 0.5, crisp = false): void {
    if (this.overlay) {
      this.scene.remove(this.overlay);
      this.overlay.material.map?.dispose();
      this.overlay.material.dispose();
      this.overlay.geometry.dispose();
      this.overlay = undefined;
    }
    if (image && rect) {
      const tex = new THREE.CanvasTexture(image);
      tex.colorSpace = THREE.SRGBColorSpace;
      if (crisp) {
        tex.magFilter = THREE.NearestFilter;
        tex.minFilter = THREE.NearestFilter;
        tex.generateMipmaps = false;
      }
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity, depthTest: false, toneMapped: false });
      this.overlay = new THREE.Mesh(new THREE.PlaneGeometry(rect.w, rect.h), mat);
      this.overlay.position.set(rect.x0 + rect.w / 2, rect.y0 - rect.h / 2, 20);
      this.overlay.renderOrder = 10;
      this.scene.add(this.overlay);
    }
    this.dirty = true;
  }

  /** Sheet bounds in world mm. */
  bounds(): THREE.Box2 {
    const p = this.pattern!, l = this.layout!, s = this.size!;
    const pad = (s.idMm + 2 * s.wireMm) / 2;
    const maxX = (p.cols - 1) * l.sx + (p.rowMode === "equal" && p.rows > 1 ? l.sx / 2 : 0);
    return new THREE.Box2(new THREE.Vector2(-pad, -(p.rows - 1) * l.sy - pad), new THREE.Vector2(maxX + pad, pad));
  }

  fit(): void {
    if (!this.pattern) return;
    const b = this.bounds();
    const { width, height } = this.viewSize();
    const aspect = width / height;
    const w = b.max.x - b.min.x, h = b.max.y - b.min.y;
    // Reserve breathing room at top so the toolbar (and optional overlay bar) never obscures the first rows
    const ovBar = document.getElementById("image-overlay-bar");
    const hasOverlayBar = Boolean(ovBar && !ovBar.hidden);
    const hPad = hasOverlayBar ? 1.40 : 1.28;
    this.viewHeightMm = Math.max(h * hPad, (w / aspect) * 1.14);
    this.camera.zoom = 1;
    const topShift = this.viewHeightMm * (hasOverlayBar ? 0.085 : 0.045);
    this.camera.position.set((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2 + topShift, 50);
    this.updateCamera();
  }

  getZoomPercent(): number {
    return Math.round(this.camera.zoom * 100);
  }

  zoomBy(factor: number): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.zoomAt(factor, rect.left + rect.width / 2, rect.top + rect.height / 2);
  }

  /** Zoom by factor, keeping the world point under (clientX, clientY) fixed. */
  zoomAt(factor: number, clientX: number, clientY: number): void {
    const before = this.toWorld(clientX, clientY);
    this.camera.zoom = THREE.MathUtils.clamp(this.camera.zoom * factor, 0.1, 80);
    this.updateCamera();
    const after = this.toWorld(clientX, clientY);
    this.camera.position.x += before.x - after.x;
    this.camera.position.y += before.y - after.y;
    this.updateCamera();
  }

  panPixels(dx: number, dy: number): void {
    const { height } = this.viewSize();
    const mmPerPx = this.viewHeightMm / this.camera.zoom / height;
    this.camera.position.x -= dx * mmPerPx;
    this.camera.position.y += dy * mmPerPx;
    this.updateCamera();
  }

  toWorld(clientX: number, clientY: number): THREE.Vector2 {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector3(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1, 0);
    ndc.unproject(this.camera);
    return new THREE.Vector2(ndc.x, ndc.y);
  }

  /** Project a world (x, y) point in mm to container-local CSS pixels. */
  worldToLocal(wx: number, wy: number): { x: number; y: number } {
    const v = new THREE.Vector3(wx, wy, 0).project(this.camera);
    const { width, height } = this.viewSize();
    return { x: ((v.x + 1) / 2) * width, y: ((1 - v.y) / 2) * height };
  }

  /**
   * Nearest existing ring to the screen point, if the point is over a ring. In Japanese weaves a point near a join
   * picks its small ring (the nearer of a doubled pair), unless `target` limits picking to one kind of ring.
   */
  pick(clientX: number, clientY: number, target: PickTarget = "any"): RingHit | null {
    const p = this.pattern, l = this.layout, s = this.size;
    if (!p || !l || !s) return null;
    const w = this.toWorld(clientX, clientY);
    if (isJapanese(p) && target !== "large" && this.smallOfInstance.length) {
      let best = -1, bestD = Infinity;
      this.smallOfInstance.forEach((_, i) => {
        const d = this.smallPlaceOfInstance[i].center.distanceTo(w);
        if (d < bestD) { bestD = d; best = i; }
      });
      // a join is "near" inside the gap between two large rings; elsewhere the large ring wins
      const reach = target === "small" ? l.sx * 0.6 : l.sx * 0.17;
      if (best >= 0 && bestD <= reach) {
        const { r, c, k } = this.smallOfInstance[best];
        return { row: r, col: c, small: k };
      }
      if (target === "small") return null;
    }
    const x = w.x, y = -w.y;
    const r0 = Math.round(y / l.sy);
    let best: RingHit | null = null, bestD = Infinity;
    for (let r = r0 - 1; r <= r0 + 1; r++) {
      if (r < 0 || r >= p.rows) continue;
      const c = Math.round((x - (r % 2) * (l.sx / 2)) / l.sx);
      if (c < 0 || c >= rowLength(p, r)) continue;
      const cx = c * l.sx + (r % 2) * (l.sx / 2), cy = r * l.sy;
      const d = Math.hypot(x - cx, y - cy);
      if (d < bestD) { bestD = d; best = { row: r, col: c }; }
    }
    return bestD <= Math.max((s.idMm + s.wireMm) / 2, l.sx * 0.52) ? best : null;
  }

  /** The ring spot under a screen point, even past the sheet's edge (where the row or column may not exist). */
  slotAt(clientX: number, clientY: number): { row: number; col: number } | null {
    const l = this.layout;
    if (!l) return null;
    const w = this.toWorld(clientX, clientY);
    const row = Math.round(-w.y / l.sy);
    return { row, col: Math.round(w.x / l.sx - Math.abs(row % 2) / 2) };
  }

  /** PNG data URL of the whole pattern as 3D rings from the current camera, optionally with transparent background. Leaves out overlays, guides, gap markers and weaving-row dimming. */
  toPNG(transparent = false): string {
    const was2d = this.viewMode === "2d", prevRow = this.highlightedRow;
    if (was2d) {
      this.viewMode = "3d";
      this.build();
    }
    this.highlightedRow = null;
    this.updateColors();
    const prevBg = this.scene.background;
    const prevHover = this.hoverGroup?.visible;
    const prevBand = this.rowBand?.visible;
    const prevGuides = this.guides?.visible;
    const prevOverlay = this.overlay?.visible;
    if (this.hoverGroup) this.hoverGroup.visible = false;
    if (this.rowBand) this.rowBand.visible = false;
    if (this.guides) this.guides.visible = false;
    if (this.overlay) this.overlay.visible = false;
    // Hide gap placeholder markers during PNG export so cut-outs are truly empty
    const p = this.pattern, mesh = this.mesh;
    if (p && mesh) {
      const m = new THREE.Matrix4(), zero = new THREE.Vector3(0, 0, 0);
      this.slotOfInstance.forEach((slot, i) => {
        if (p.rings[slot] === EMPTY) {
          const at = this.placeOfInstance[i];
          mesh.setMatrixAt(i, m.compose(at.pos, at.q, zero));
        }
      });
      mesh.instanceMatrix.needsUpdate = true;
      this.updateSmallColors(p.palette.map((c) => new THREE.Color(c.hex)), new THREE.Color(BACKDROPS[this.backdrop]), true);
    }
    if (transparent) {
      this.scene.background = null;
      this.renderer.setClearColor(0x000000, 0);
    }
    this.renderer.render(this.scene, this.camera);
    const url = this.renderer.domElement.toDataURL("image/png");
    this.scene.background = prevBg;
    if (this.hoverGroup && prevHover !== undefined) this.hoverGroup.visible = prevHover;
    if (this.rowBand && prevBand !== undefined) this.rowBand.visible = prevBand;
    if (this.guides && prevGuides !== undefined) this.guides.visible = prevGuides;
    if (this.overlay && prevOverlay !== undefined) this.overlay.visible = prevOverlay;
    this.highlightedRow = prevRow;
    if (was2d) {
      this.viewMode = "2d";
      this.build();
    }
    this.updateColors();
    this.dirty = true;
    return url;
  }

  private viewSize(): { width: number; height: number } {
    return { width: Math.max(1, this.container.clientWidth), height: Math.max(1, this.container.clientHeight) };
  }

  private resize(): void {
    const { width, height } = this.viewSize();
    this.renderer.setSize(width, height);
    this.updateCamera();
  }

  private updateCamera(): void {
    const { width, height } = this.viewSize();
    const halfH = this.viewHeightMm / 2, halfW = halfH * (width / height);
    Object.assign(this.camera, { left: -halfW, right: halfW, top: halfH, bottom: -halfH });
    this.camera.updateProjectionMatrix();
    this.dirty = true;
    this.emitCameraChange();
  }
}
