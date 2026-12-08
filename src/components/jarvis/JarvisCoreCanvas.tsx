"use client";

/**
 * JARVIS hologram core — a faithful port of the user's reference
 * hologram_core.html: an 18k-particle sphere, four orbital wireframe rings
 * with nodes, an inner icosahedron, and cyan wave rings that appear while
 * talking. Vanilla three.js — one imperative scene, one RAF loop.
 *
 * Extensions over the reference:
 * - app voice states (idle/listening/thinking/executing/speaking/success/error)
 *   map onto the reference NORMAL/TALKING model
 * - dual theme: orange suit = gold core + cyan talk, blue suit = cyan core + gold talk
 * - real audio reactivity via the audio bus (mic while listening, TTS while speaking)
 */

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useJarvisStore } from "@/store/jarvis-store";
import { audioBus } from "@/lib/audio-bus";
import type { AppTheme } from "@/lib/theme";
import type { JarvisVisualState } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface JarvisCoreCanvasProps {
  state?: JarvisVisualState;
  interactive?: boolean;
  className?: string;
}

// ---------------------------------------------------------------------------
// state model — extends the reference NORMAL(1.0/0.2) / TALKING(3.2/1.0) switch
// ---------------------------------------------------------------------------

interface CoreStateConfig {
  /** rotation/motion speed target (reference: 1.0 normal, 3.2 talking) */
  speed: number;
  /** pulse intensity target (reference: 0.2 normal, 1.0 talking) */
  pulse: number;
  /** talking mode: wave rings on + accent color */
  talking: boolean;
  /** error mode: red tint */
  error: boolean;
  /** user is speaking — deform the core with the live mic level */
  mic: boolean;
}

const STATE_CONFIG: Record<JarvisVisualState, CoreStateConfig> = {
  idle:      { speed: 1.0,  pulse: 0.2,  talking: false, error: false, mic: false },
  listening: { speed: 1.35, pulse: 0.35, talking: false, error: false, mic: true },
  thinking:  { speed: 2.2,  pulse: 0.5,  talking: false, error: false, mic: false },
  executing: { speed: 2.6,  pulse: 0.7,  talking: true,  error: false, mic: false },
  speaking:  { speed: 3.2,  pulse: 1.0,  talking: true,  error: false, mic: false },
  success:   { speed: 1.4,  pulse: 0.65, talking: true,  error: false, mic: false },
  error:     { speed: 0.6,  pulse: 0.3,  talking: false, error: true,  mic: false },
};

// ---------------------------------------------------------------------------
// palettes — reference gold/cyan for the orange suit, mirrored cyan/gold for blue
// ---------------------------------------------------------------------------

interface HoloPalette {
  /** fog color matches the page void so additive glow blends into the bg */
  fog: number;
  /** normal-state particle color */
  particle: number;
  /** per-ring normal colors (reference uses four gold variants) */
  rings: [number, number, number, number];
  /** inner icosahedron normal color */
  ico: number;
  /** talking-state accent color */
  talk: number;
  error: number;
}

const PALETTES: Record<AppTheme, HoloPalette> = {
  orange: {
    fog: 0x0a0605,
    particle: 0xffb703,
    rings: [0xffb703, 0xffaa00, 0xff8c00, 0xffc300],
    ico: 0xffa000,
    talk: 0x00f0ff,
    error: 0xff2a4d,
  },
  blue: {
    fog: 0x04070f,
    particle: 0x00f0ff,
    rings: [0x00f0ff, 0x00c8ff, 0x0090e0, 0x7df9ff],
    ico: 0x00b8ff,
    talk: 0xffb703,
    error: 0xff2a4d,
  },
  red: {
    fog: 0x0c0307,
    particle: 0xff244f,
    rings: [0xff244f, 0xff1744, 0xd60032, 0xff7890],
    ico: 0xff3158,
    talk: 0xffb3c0,
    error: 0xff001e,
  },
};

/** Orbital ring layout — copied verbatim from hologram_core.html. */
const RING_SPECS = [
  { radius: 4.8, width: 0.05, segments: 120, rotSpeed: 0.006, rotAxis: new THREE.Vector3(1, 0.3, 0) },
  { radius: 5.5, width: 0.08, segments: 90, rotSpeed: -0.009, rotAxis: new THREE.Vector3(0.2, 1, 0.4) },
  { radius: 6.3, width: 0.04, segments: 64, rotSpeed: 0.005, rotAxis: new THREE.Vector3(0.8, -0.5, 1) },
  { radius: 7.1, width: 0.06, segments: 120, rotSpeed: -0.004, rotAxis: new THREE.Vector3(0, 1, 0.2) },
].map((s) => ({ ...s, rotAxis: s.rotAxis.clone().normalize() }));

const CORE_RADIUS = 3.6;
const WAVE_RING_COUNT = 3;

export default function JarvisCoreCanvas({
  state = "idle",
  interactive = true,
  className,
}: JarvisCoreCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null!);
  const theme = useJarvisStore((s) => s.theme);

  // latest props for the render loop (no scene rebuilds on prop change)
  const propsRef = useRef({ state, interactive, theme });
  propsRef.current = { state, interactive, theme };

  // particle budget tuned for smoother performance on everyday laptops
  const particleCount = useMemo(() => {
    if (typeof window === "undefined") return 12000;
    const small = window.innerWidth < 640;
    const cores = navigator.hardwareConcurrency ?? 4;
    return small || cores <= 4 ? 6000 : 12000;
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const disposables: Array<THREE.BufferGeometry | THREE.Material> = [];
    const track = <T extends THREE.BufferGeometry | THREE.Material>(x: T): T => {
      disposables.push(x);
      return x;
    };

    // ------------------------------------------------------------------
    // scene / camera / renderer (reference: fov 50, z 18, alpha, fog)
    // ------------------------------------------------------------------
    const scene = new THREE.Scene();
    const initialPalette = PALETTES[propsRef.current.theme];
    scene.fog = new THREE.FogExp2(initialPalette.fog, 0.025);

    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
    camera.position.set(0, 0, 18);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const canvas = renderer.domElement;
    canvas.style.position = "absolute";
    canvas.style.inset = "0";
    canvas.style.display = "block";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.touchAction = "none"; // drag must not scroll the page
    container.appendChild(canvas);

    const coreGroup = new THREE.Group();
    scene.add(coreGroup);

    // ------------------------------------------------------------------
    // particle sphere (reference: createParticleSphere)
    // ------------------------------------------------------------------
    const particlePositions = new Float32Array(particleCount * 3);
    const originalPositions = new Float32Array(particleCount * 3);
    const particleColors = new Float32Array(particleCount * 3);
    {
      const c = new THREE.Color(initialPalette.particle);
      for (let i = 0; i < particleCount; i++) {
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        const r = CORE_RADIUS * (0.3 + 0.7 * Math.pow(Math.random(), 0.5));
        const x = r * Math.sin(phi) * Math.cos(theta);
        const y = r * Math.sin(phi) * Math.sin(theta);
        const z = r * Math.cos(phi);
        particlePositions[i * 3] = originalPositions[i * 3] = x;
        particlePositions[i * 3 + 1] = originalPositions[i * 3 + 1] = y;
        particlePositions[i * 3 + 2] = originalPositions[i * 3 + 2] = z;
        particleColors[i * 3] = c.r;
        particleColors[i * 3 + 1] = c.g;
        particleColors[i * 3 + 2] = c.b;
      }
    }
    const particleGeo = track(new THREE.BufferGeometry());
    particleGeo.setAttribute("position", new THREE.BufferAttribute(particlePositions, 3));
    particleGeo.setAttribute("color", new THREE.BufferAttribute(particleColors, 3));
    const particleMat = track(
      new THREE.PointsMaterial({
        size: 0.075,
        vertexColors: true,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const particleCloud = new THREE.Points(particleGeo, particleMat);
    coreGroup.add(particleCloud);

    // ------------------------------------------------------------------
    // orbital rings + 6 nodes each (reference: createOrbitalRings)
    // ------------------------------------------------------------------
    const orbitalRings: THREE.Group[] = [];
    const ringMaterials: THREE.MeshBasicMaterial[] = [];
    const nodeGeo = track(new THREE.SphereGeometry(0.08, 8, 8));
    const nodeMat = track(
      new THREE.MeshBasicMaterial({ color: 0xffffff, blending: THREE.AdditiveBlending })
    );
    RING_SPECS.forEach((spec, specIndex) => {
      const group = new THREE.Group();

      const ringGeo = track(
        new THREE.RingGeometry(spec.radius - spec.width, spec.radius + spec.width, spec.segments)
      );
      const ringMat = track(
        new THREE.MeshBasicMaterial({
          color: initialPalette.rings[specIndex],
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.65,
          wireframe: true,
          blending: THREE.AdditiveBlending,
        })
      );
      ringMaterials.push(ringMat);
      group.add(new THREE.Mesh(ringGeo, ringMat));

      for (let i = 0; i < 6; i++) {
        const angle = (i / 6) * Math.PI * 2;
        const node = new THREE.Mesh(nodeGeo, nodeMat);
        node.position.set(Math.cos(angle) * spec.radius, Math.sin(angle) * spec.radius, 0);
        group.add(node);
      }

      group.rotation.x = Math.random() * Math.PI;
      group.rotation.y = Math.random() * Math.PI;
      orbitalRings.push(group);
      coreGroup.add(group);
    });

    // ------------------------------------------------------------------
    // inner icosahedron (reference: createNodeStructure)
    // ------------------------------------------------------------------
    const icoGeo = track(new THREE.IcosahedronGeometry(2.8, 2));
    const icoMat = track(
      new THREE.MeshBasicMaterial({
        color: initialPalette.ico,
        wireframe: true,
        transparent: true,
        opacity: 0.25,
        blending: THREE.AdditiveBlending,
      })
    );
    const innerNodes = new THREE.Mesh(icoGeo, icoMat);
    coreGroup.add(innerNodes);

    // ------------------------------------------------------------------
    // talking wave rings (reference: createAudioWaveRings)
    // ------------------------------------------------------------------
    const waveRings: THREE.LineLoop[] = [];
    const waveMaterials: THREE.LineBasicMaterial[] = [];
    for (let i = 0; i < WAVE_RING_COUNT; i++) {
      const radius = CORE_RADIUS + i * 0.9;
      const pointsCount = 120;
      const positions = new Float32Array(pointsCount * 3);
      for (let j = 0; j < pointsCount; j++) {
        const angle = (j / pointsCount) * Math.PI * 2;
        positions[j * 3] = Math.cos(angle) * radius;
        positions[j * 3 + 1] = Math.sin(angle) * radius;
        positions[j * 3 + 2] = 0;
      }
      const geo = track(new THREE.BufferGeometry());
      geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      const mat = track(
        new THREE.LineBasicMaterial({
          color: initialPalette.talk,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
        })
      );
      waveMaterials.push(mat);
      const waveRing = new THREE.LineLoop(geo, mat);
      waveRings.push(waveRing);
      coreGroup.add(waveRing);
    }

    // lights (kept for parity with the reference — basic materials ignore them)
    const ambientLight = new THREE.AmbientLight(initialPalette.particle, 1.5);
    const pointLight = new THREE.PointLight(initialPalette.particle, 3, 50);
    scene.add(ambientLight, pointLight);

    // ------------------------------------------------------------------
    // sizing — renderer follows the container, camera frames the whole core
    // ------------------------------------------------------------------
    const fit = () => {
      const w = container.clientWidth || 1;
      const h = container.clientHeight || 1;
      camera.aspect = w / h;
      // pull the camera back on narrow containers so the outer ring stays in frame
      const halfFovTan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      camera.position.z = Math.max(18, 8.8 / (halfFovTan * Math.max(camera.aspect, 0.1)));
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(container);

    // ------------------------------------------------------------------
    // drag rotation (reference: setupDragRotation, unified pointer events)
    // ------------------------------------------------------------------
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    const setCursor = () => {
      canvas.style.cursor = propsRef.current.interactive ? (dragging ? "grabbing" : "grab") : "default";
    };
    const onPointerDown = (e: PointerEvent) => {
      if (!propsRef.current.interactive) return;
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      setCursor();
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      coreGroup.rotation.y += (e.clientX - lastX) * 0.005;
      coreGroup.rotation.x += (e.clientY - lastY) * 0.005;
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onPointerUp = () => {
      dragging = false;
      setCursor();
    };
    canvas.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    setCursor();

    const onHandTransform = (event: Event) => {
      const detail = (event as CustomEvent<{ dx: number; dy: number; scaleRatio: number; angleDelta: number }>).detail;
      if (!detail) return;
      coreGroup.rotation.y += detail.dx;
      coreGroup.rotation.x += detail.dy;
      coreGroup.rotation.z += detail.angleDelta;
      const nextScale = THREE.MathUtils.clamp(coreGroup.scale.x * detail.scaleRatio, 0.62, 1.55);
      coreGroup.scale.setScalar(nextScale);
    };
    window.addEventListener("jarvis-hand-transform", onHandTransform);


    // ------------------------------------------------------------------
    // animation loop (reference: animate, delta-normalized to 60fps)
    // ------------------------------------------------------------------
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const motionScale = reducedMotion ? 0.25 : 1;

    let time = 0;
    let currentSpeed = 1.0;
    let currentPulse = 0.2;
    let raf = 0;
    let lastFrame = performance.now();

    // scratch targets (allocated once — never per frame)
    const targetColor = new THREE.Color();
    const ringTargets = RING_SPECS.map(() => new THREE.Color());
    const talkColor = new THREE.Color();
    const icoTarget = new THREE.Color();
    const lightColor = new THREE.Color();

    // adaptive perf governor: sustained slow frames → fewer particles → dpr 1
    let ftAcc = 0;
    let ftFrames = 0;
    let perfLevel = 0;
    let perfCooldown = 0;

    const animate = () => {
      raf = requestAnimationFrame(animate);
      const now = performance.now();
      const rawDelta = Math.min((now - lastFrame) / 1000, 0.25);
      lastFrame = now;
      const delta = Math.min(rawDelta, 0.05);
      const step = delta * 60; // frame-rate normalization (reference assumed 60fps)

      const { state: appState, theme } = propsRef.current;
      const cfg = STATE_CONFIG[appState] ?? STATE_CONFIG.idle;
      const palette = PALETTES[theme];

      time += 0.015 * step;

      // smooth interpolation toward the state targets (reference rates)
      currentSpeed += (cfg.speed - currentSpeed) * (1 - Math.pow(0.95, step));
      currentPulse += (cfg.pulse - currentPulse) * (1 - Math.pow(0.92, step));

      // audio simulation blended with the real audio bus
      const realTts = audioBus.source === "tts" ? Math.min(1, audioBus.level) : 0;
      const realMic = audioBus.source === "mic" ? Math.min(1, audioBus.level) : 0;
      let audioSim: number;
      if (cfg.talking) {
        const base = Math.sin(time * 12.0) * 0.4 + Math.cos(time * 23.0) * 0.3 + 0.3;
        audioSim = (base * 0.45 + realTts * 1.05) * currentPulse;
      } else {
        audioSim = Math.sin(time * 2.0) * 0.05 + (cfg.mic ? realMic * 0.55 : 0);
      }

      // resolve this frame's target colors
      if (cfg.error) targetColor.setHex(palette.error);
      else if (cfg.talking) targetColor.setHex(palette.talk);
      else targetColor.setHex(palette.particle);
      talkColor.setHex(palette.talk);
      lightColor.copy(targetColor);
      ringTargets.forEach((c, i) => {
        if (cfg.error) c.setHex(palette.error);
        else if (cfg.talking) c.setHex(palette.talk);
        else c.setHex(palette.rings[i]);
      });
      if (cfg.error) icoTarget.setHex(palette.error);
      else if (cfg.talking) icoTarget.setHex(palette.talk);
      else icoTarget.setHex(palette.ico);
      (scene.fog as THREE.FogExp2).color.setHex(palette.fog);

      // ---- deform particles + interpolate colors (reference math) ----
      const positions = particleGeo.attributes.position.array as Float32Array;
      const colors = particleGeo.attributes.color.array as Float32Array;
      const colorLerp = 1 - Math.pow(0.95, step);
      const drawCount = particleGeo.drawRange.count === Infinity
        ? particleCount
        : Math.min(particleGeo.drawRange.count, particleCount);
      for (let i = 0; i < drawCount; i++) {
        const ix = i * 3;
        const ox = originalPositions[ix];
        const oy = originalPositions[ix + 1];
        const oz = originalPositions[ix + 2];
        const factor = 1.0 + Math.sin(time * 4.0 + ox * 2.0) * audioSim * 0.15;
        positions[ix] = ox * factor;
        positions[ix + 1] = oy * factor;
        positions[ix + 2] = oz * factor;
        colors[ix] += (targetColor.r - colors[ix]) * colorLerp;
        colors[ix + 1] += (targetColor.g - colors[ix + 1]) * colorLerp;
        colors[ix + 2] += (targetColor.b - colors[ix + 2]) * colorLerp;
      }
      particleGeo.attributes.position.needsUpdate = true;
      particleGeo.attributes.color.needsUpdate = true;

      // ---- ambient core rotation ----
      if (!dragging) {
        coreGroup.rotation.y += 0.0025 * currentSpeed * motionScale * step;
        coreGroup.rotation.x += 0.0008 * currentSpeed * motionScale * step;
      }

      // ---- orbital rings ----
      orbitalRings.forEach((ring, idx) => {
        const spec = RING_SPECS[idx];
        ring.rotateOnAxis(spec.rotAxis, spec.rotSpeed * currentSpeed * motionScale * step);
        const pulseScale = 1.0 + Math.sin(time * 3.0 + idx) * 0.03 * currentPulse;
        ring.scale.set(pulseScale, pulseScale, pulseScale);
        ringMaterials[idx].color.lerp(ringTargets[idx], colorLerp);
      });

      // ---- inner icosahedron ----
      innerNodes.rotation.x -= 0.004 * currentSpeed * motionScale * step;
      innerNodes.rotation.y -= 0.006 * currentSpeed * motionScale * step;
      icoMat.opacity = 0.32 + audioSim * 0.4;
      icoMat.color.lerp(icoTarget, colorLerp);

      // ---- talking wave rings ----
      waveRings.forEach((wRing, i) => {
        const mat = waveMaterials[i];
        if (cfg.talking) {
          mat.opacity = Math.min(0.85, audioSim * 1.4);
          const waveScale = 1.0 + audioSim * 0.3 * (i + 1);
          wRing.scale.set(waveScale, waveScale, waveScale);
          wRing.rotation.z += 0.01 * (i + 1) * step;
        } else {
          mat.opacity += (0 - mat.opacity) * (1 - Math.pow(0.9, step));
        }
        mat.color.lerp(talkColor, colorLerp);
      });

      // ---- lights follow the state color ----
      ambientLight.color.lerp(lightColor, colorLerp);
      pointLight.color.lerp(lightColor, colorLerp);

      // ---- perf governor ----
      ftAcc += rawDelta;
      ftFrames++;
      if (ftAcc >= 1.5) {
        const avg = ftAcc / ftFrames;
        ftAcc = 0;
        ftFrames = 0;
        if (avg > 0.033 && perfCooldown <= 0) {
          perfLevel++;
          perfCooldown = 3;
          if (perfLevel === 1) {
            particleGeo.setDrawRange(0, Math.floor(particleCount / 2));
          } else if (perfLevel === 2) {
            renderer.setPixelRatio(1);
          }
        }
      }
      if (perfCooldown > 0) perfCooldown -= delta;

      renderer.render(scene, camera);
    };
    animate();

    // ------------------------------------------------------------------
    // teardown — full disposal (StrictMode-safe across double mounts)
    // ------------------------------------------------------------------
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      canvas.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("jarvis-hand-transform", onHandTransform);
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      if (canvas.parentElement === container) container.removeChild(canvas);
    };
  }, [particleCount]);

  return (
    <div
      ref={containerRef}
      className={cn("relative select-none", className)}
      role="img"
      aria-label="JARVIS holographic core"
    />
  );
}
