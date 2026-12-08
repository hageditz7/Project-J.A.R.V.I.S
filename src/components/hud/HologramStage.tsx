"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { Box, RotateCcw, X } from "lucide-react";

type ModelName = "tesseract" | "chair" | "table" | "tree" | "tv" | "phone" | "avengers-tower";
const LABELS: Record<ModelName, string> = {
  tesseract: "Tesseract",
  chair: "Chair",
  table: "Table",
  tree: "Tree",
  tv: "Television",
  phone: "Smartphone",
  "avengers-tower": "Avengers Tower",
};

function makeModel(kind: ModelName) {
  const root = new THREE.Group();
  const blue = new THREE.MeshStandardMaterial({ color: 0x39aaff, metalness: 0.72, roughness: 0.22, emissive: 0x0756bb, emissiveIntensity: 0.7 });
  const pale = new THREE.MeshStandardMaterial({ color: 0x9bdcff, metalness: 0.35, roughness: 0.3, emissive: 0x063d70, emissiveIntensity: 0.25 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x101c30, metalness: 0.55, roughness: 0.3 });
  const green = new THREE.MeshStandardMaterial({ color: 0x42c98b, roughness: 0.55 });
  const wood = new THREE.MeshStandardMaterial({ color: 0xb98a58, roughness: 0.65 });
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, pos: [number, number, number], scale?: [number, number, number]) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...pos);
    if (scale) mesh.scale.set(...scale);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
    return mesh;
  };
  const box = (pos: [number, number, number], size: [number, number, number], mat = blue) =>
    add(new THREE.BoxGeometry(...size), mat, pos);
  if (kind === "tesseract") {
    const wire = new THREE.LineBasicMaterial({ color: 0x58c7ff, transparent: true, opacity: 0.95 });
    const makeCube = (s: number, z: number) => {
      const g = new THREE.EdgesGeometry(new THREE.BoxGeometry(s, s, s));
      const mesh = new THREE.LineSegments(g, wire);
      mesh.position.z = z;
      root.add(mesh);
    };
    makeCube(2.35, 0);
    makeCube(1.15, 0.68);
    const a = [-1, 1];
    for (const x of a) for (const y of a) for (const z of a) {
      const line = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x * 1.175, y * 1.175, z * 1.175), new THREE.Vector3(x * 0.575, y * 0.575, 0.68 + z * 0.575)]);
      root.add(new THREE.Line(line, wire));
    }
    const glow = new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 16), new THREE.MeshBasicMaterial({ color: 0xb9efff }));
    root.add(glow);
  } else if (kind === "chair") {
    box([0, -0.05, 0], [1.35, 0.16, 1.25], pale);
    box([0, 0.72, -0.55], [1.35, 1.45, 0.16], blue);
    for (const x of [-0.52, 0.52]) for (const z of [-0.48, 0.48]) box([x, -0.7, z], [0.13, 1.25, 0.13], dark);
  } else if (kind === "table") {
    box([0, 0.48, 0], [2.25, 0.18, 1.45], wood);
    for (const x of [-0.92, 0.92]) for (const z of [-0.53, 0.53]) box([x, -0.32, z], [0.13, 1.42, 0.13], dark);
  } else if (kind === "tree") {
    add(new THREE.CylinderGeometry(0.14, 0.22, 1.5, 12), wood, [0, -0.45, 0]);
    add(new THREE.ConeGeometry(0.9, 1.55, 10), green, [0, 0.65, 0]);
    add(new THREE.ConeGeometry(0.68, 1.35, 10), new THREE.MeshStandardMaterial({ color: 0x53df9c, roughness: 0.6 }), [0, 1.25, 0]);
  } else if (kind === "tv") {
    box([0, 0.2, 0], [2.5, 1.55, 0.16], dark);
    box([0, 0.2, 0.095], [2.32, 1.36, 0.035], pale);
    box([0, -0.72, 0], [0.18, 0.42, 0.18], dark);
    box([0, -0.95, 0], [0.9, 0.1, 0.5], dark);
  } else if (kind === "avengers-tower") {
    const glass = new THREE.MeshStandardMaterial({ color: 0x183b58, metalness: 0.82, roughness: 0.18, emissive: 0x062b52, emissiveIntensity: 0.65 });
    const edge = new THREE.MeshBasicMaterial({ color: 0x43c8ff, wireframe: true, transparent: true, opacity: 0.72 });
    box([0, 0.15, 0], [1.8, 3.8, 1.25], glass);
    const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.9, 1.5, 8), glass);
    upper.position.y = 2.75; root.add(upper);
    const spire = new THREE.Mesh(new THREE.ConeGeometry(0.32, 1.65, 8), blue);
    spire.position.y = 4.25; root.add(spire);
    const outline = new THREE.Mesh(new THREE.BoxGeometry(1.84, 3.84, 1.29), edge);
    outline.position.y = 0.15; root.add(outline);
    for (let y = -1.35; y <= 1.65; y += 0.6) {
      for (let x of [-0.58, 0, 0.58]) {
        const windowLight = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.28, 0.025), new THREE.MeshBasicMaterial({ color: 0x80dcff }));
        windowLight.position.set(x, y, 0.64); root.add(windowLight);
      }
    }
    const base = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.5, 0.12, 48), dark);
    base.position.y = -1.9; root.add(base);
  } else {
    box([0, 0, 0], [1.05, 1.95, 0.13], dark);
    box([0, 0, 0.08], [0.91, 1.77, 0.025], pale);
    add(new THREE.CylinderGeometry(0.075, 0.075, 0.025, 24), blue, [0, -0.82, 0.105], [1, 1, 1]);
    add(new THREE.BoxGeometry(0.32, 0.035, 0.025), blue, [0, 0.82, 0.105]);
  }
  return root;
}

export function HologramStage() {
  const host = useRef<HTMLDivElement>(null);
  const modelRef = useRef<THREE.Group | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const [model, setModel] = useState<ModelName | null>(null);
  const [label, setLabel] = useState("");

  useEffect(() => {
    const onShow = (event: Event) => {
      const detail = (event as CustomEvent<{ model: ModelName }>).detail;
      if (detail?.model && detail.model in LABELS) {
        setModel(detail.model);
        setLabel(LABELS[detail.model]);
      }
    };
    window.addEventListener("jarvis-show-model", onShow);
    return () => window.removeEventListener("jarvis-show-model", onShow);
  }, []);

  useEffect(() => {
    const el = host.current;
    if (!el || !model) return;
    const scene = new THREE.Scene();
    scene.background = null;
    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
    camera.position.set(3.7, 2.7, 5.5);
    camera.lookAt(0, 0, 0);
    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(el.clientWidth, el.clientHeight);
    el.appendChild(renderer.domElement);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    const group = makeModel(model);
    scene.add(group);
    modelRef.current = group;
    sceneRef.current = scene;
    rendererRef.current = renderer;
    scene.add(new THREE.HemisphereLight(0xb9e6ff, 0x101a35, 2.0));
    const key = new THREE.DirectionalLight(0x80cfff, 3);
    key.position.set(3, 5, 4);
    scene.add(key);
    const rim = new THREE.PointLight(0x168dff, 18, 12);
    rim.position.set(-3, 1, -2);
    scene.add(rim);
    const floor = new THREE.GridHelper(8, 24, 0x2479b5, 0x14314f);
    (floor.material as THREE.Material).transparent = true;
    (floor.material as THREE.Material).opacity = 0.28;
    floor.position.y = -1.35;
    scene.add(floor);
    let dragging = false, px = 0, py = 0, raf = 0;
    const down = (e: PointerEvent) => { dragging = true; px = e.clientX; py = e.clientY; renderer.domElement.setPointerCapture(e.pointerId); };
    const move = (e: PointerEvent) => { if (!dragging) return; group.rotation.y += (e.clientX-px)*0.008; group.rotation.x += (e.clientY-py)*0.008; px=e.clientX; py=e.clientY; };
    const up = () => { dragging = false; };
    renderer.domElement.addEventListener("pointerdown", down);
    renderer.domElement.addEventListener("pointermove", move);
    renderer.domElement.addEventListener("pointerup", up);
    renderer.domElement.addEventListener("pointercancel", up);
    const hand = (event: Event) => {
      const d = (event as CustomEvent<{dx:number;dy:number;scaleRatio:number;angleDelta:number}>).detail;
      if (!d) return;
      group.rotation.y += d.dx;
      group.rotation.x += d.dy;
      group.rotation.z += d.angleDelta;
      const s = THREE.MathUtils.clamp(group.scale.x*d.scaleRatio, 0.65, 1.65);
      group.scale.setScalar(s);
    };
    window.addEventListener("jarvis-hand-transform", hand);
    const resize = new ResizeObserver(() => {
      const w = Math.max(1, el.clientWidth), h = Math.max(1, el.clientHeight);
      camera.aspect = w/h; camera.updateProjectionMatrix(); renderer.setSize(w,h);
    });
    resize.observe(el);
    const animate = () => {
      raf = requestAnimationFrame(animate);
      if (!dragging) group.rotation.y += 0.003;
      renderer.render(scene, camera);
    };
    animate();
    return () => {
      cancelAnimationFrame(raf); resize.disconnect();
      window.removeEventListener("jarvis-hand-transform", hand);
      renderer.domElement.removeEventListener("pointerdown", down);
      renderer.domElement.removeEventListener("pointermove", move);
      renderer.domElement.removeEventListener("pointerup", up);
      renderer.domElement.removeEventListener("pointercancel", up);
      scene.traverse((o) => { const m=o as THREE.Mesh; m.geometry?.dispose(); if (Array.isArray(m.material)) m.material.forEach(x=>x.dispose()); else m.material?.dispose(); });
      renderer.dispose();
      if (renderer.domElement.parentElement===el) el.removeChild(renderer.domElement);
      modelRef.current=null; sceneRef.current=null; rendererRef.current=null;
    };
  }, [model]);

  if (!model) return null;
  return (
    <section className="pointer-events-none absolute inset-x-0 bottom-[160px] top-12 z-[5] overflow-hidden">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_48%,rgba(53,163,255,.10),transparent_58%)]" />
      <div className="glass clip-corner-sm pointer-events-auto absolute left-1/2 top-3 z-10 flex -translate-x-1/2 items-center gap-2 px-3 py-1.5 font-tech text-[10px] uppercase tracking-[0.2em] text-holo/90">
        <Box className="h-3.5 w-3.5" /> Holographic projection · {label}
      </div>
      <div ref={host} className="pointer-events-auto absolute inset-0 cursor-grab active:cursor-grabbing" />
      <div className="glass pointer-events-none absolute bottom-2 left-1/2 z-10 -translate-x-1/2 rounded-full px-3 py-1.5 font-tech text-[9px] uppercase tracking-[0.12em] text-holo/65">One hand: pinch + move · closer/farther to zoom · mouse drag also works</div>
      <div className="pointer-events-auto absolute right-3 top-3 z-20 flex gap-2">
        <button onClick={() => { if (modelRef.current) { modelRef.current.rotation.set(0,0,0); modelRef.current.scale.setScalar(1); } }} className="flex h-9 w-9 items-center justify-center glass border border-holo/20 text-holo/90 hover:bg-holo/10" aria-label="Reset model"><RotateCcw className="h-4 w-4"/></button>
        <button onClick={() => setModel(null)} className="flex h-9 w-9 items-center justify-center glass border border-holo/20 text-holo/90 hover:bg-holo/10" aria-label="Close model"><X className="h-4 w-4"/></button>
      </div>
    </section>
  );
}
