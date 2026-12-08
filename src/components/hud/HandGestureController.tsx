"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, CameraOff, Hand } from "lucide-react";
import { cn } from "@/lib/utils";

type GestureState = "starting" | "ready" | "tracking" | "denied" | "unsupported" | "off" | "error";
type Point = { x: number; y: number; z: number };
type HandLandmarkerResult = { landmarks: Point[][] };
type PreviousGesture = {
  mode: "one" | "two";
  midpoint: { x: number; y: number };
  distance: number;
  angle: number;
};

const WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const MODEL_URL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

function distance(a: Point, b: Point) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function HandGestureController() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const landmarkerRef = useRef<{ detectForVideo: (video: HTMLVideoElement, timestamp: number) => HandLandmarkerResult; close: () => void } | null>(null);
  const frameRef = useRef<number>(0);
  const generationRef = useRef(0);
  const previousRef = useRef<PreviousGesture | null>(null);
  const [state, setState] = useState<GestureState>("starting");
  const [enabled, setEnabled] = useState(true);
  const [message, setMessage] = useState("Requesting camera access…");

  const stopCamera = useCallback(() => {
    generationRef.current++;
    if (frameRef.current) cancelAnimationFrame(frameRef.current);
    frameRef.current = 0;
    landmarkerRef.current?.close();
    landmarkerRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    previousRef.current = null;
    setState("off");
    setMessage("Hand control paused");
  }, []);

  const startCamera = useCallback(async () => {
    const generation = ++generationRef.current;
    if (!navigator.mediaDevices?.getUserMedia) {
      setState("unsupported");
      setMessage("Camera access requires HTTPS and a supported browser");
      return;
    }
    setState("starting");
    setMessage("Waiting for camera permission…");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      if (generation !== generationRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      const vision = await import("@mediapipe/tasks-vision");
      const fileset = await vision.FilesetResolver.forVisionTasks(WASM_URL);
      const options = {
        baseOptions: { modelAssetPath: MODEL_URL },
        runningMode: "VIDEO" as const,
        numHands: 2,
        minHandDetectionConfidence: 0.58,
        minHandPresenceConfidence: 0.55,
        minTrackingConfidence: 0.55,
      };
      let landmarker;
      try {
        landmarker = await vision.HandLandmarker.createFromOptions(fileset, {
          ...options,
          baseOptions: { ...options.baseOptions, delegate: "GPU" },
        });
      } catch {
        landmarker = await vision.HandLandmarker.createFromOptions(fileset, options);
      }
      if (generation !== generationRef.current || !streamRef.current) {
        landmarker.close();
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      landmarkerRef.current = landmarker;
      setState("ready");
      setMessage("One hand is enough · pinch and move to rotate");

      const detect = () => {
        const video = videoRef.current;
        const tracker = landmarkerRef.current;
        if (!video || !tracker || video.readyState < 2) {
          frameRef.current = requestAnimationFrame(detect);
          return;
        }
        const hands = tracker.detectForVideo(video, performance.now()).landmarks.slice(0, 2);
        const pinchedHands = hands.filter((points) => distance(points[4], points[8]) < 0.09);

        if (pinchedHands.length >= 2) {
          const left = pinchedHands[0][9];
          const right = pinchedHands[1][9];
          const midpoint = { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 };
          const span = Math.max(0.08, distance(left, right));
          const angle = Math.atan2(right.y - left.y, right.x - left.x);
          const previous = previousRef.current;
          if (previous?.mode === "two") {
            window.dispatchEvent(new CustomEvent("jarvis-hand-transform", {
              detail: {
                dx: (midpoint.x - previous.midpoint.x) * 5,
                dy: (midpoint.y - previous.midpoint.y) * 5,
                scaleRatio: Math.max(0.94, Math.min(1.06, span / previous.distance)),
                angleDelta: Math.atan2(Math.sin(angle - previous.angle), Math.cos(angle - previous.angle)),
              },
            }));
          }
          previousRef.current = { mode: "two", midpoint, distance: span, angle };
          setState("tracking");
          setMessage("Two hands active · move, twist and spread");
        } else if (pinchedHands.length === 1) {
          const points = pinchedHands[0];
          const anchor = points[9];
          const midpoint = { x: anchor.x, y: anchor.y };
          // Palm size changes as the hand moves closer to or farther from the camera.
          const palmSize = Math.max(0.04, distance(points[0], points[9]));
          const angle = Math.atan2(points[17].y - points[5].y, points[17].x - points[5].x);
          const previous = previousRef.current;
          if (previous?.mode === "one") {
            window.dispatchEvent(new CustomEvent("jarvis-hand-transform", {
              detail: {
                dx: (midpoint.x - previous.midpoint.x) * 5,
                dy: (midpoint.y - previous.midpoint.y) * 5,
                scaleRatio: Math.max(0.96, Math.min(1.04, palmSize / previous.distance)),
                angleDelta: Math.atan2(Math.sin(angle - previous.angle), Math.cos(angle - previous.angle)),
              },
            }));
          }
          previousRef.current = { mode: "one", midpoint, distance: palmSize, angle };
          setState("tracking");
          setMessage("One-hand control active · move to rotate, move closer to zoom");
        } else {
          previousRef.current = null;
          setState("ready");
          setMessage(hands.length ? "Pinch thumb + index finger on one hand to grab" : "Show one hand and pinch to grab");
        }
        frameRef.current = requestAnimationFrame(detect);
      };
      frameRef.current = requestAnimationFrame(detect);
    } catch (error) {
      if (generation !== generationRef.current) return;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      const name = (error as Error)?.name;
      setState(name === "NotAllowedError" || name === "SecurityError" ? "denied" : "error");
      setMessage(name === "NotAllowedError" || name === "SecurityError"
        ? "Camera permission was blocked — enable it in browser site settings"
        : "Could not start hand tracking. Check camera access and reload.");
      console.error("[hand-gestures]", error);
    }
  }, []);

  useEffect(() => {
    void startCamera();
    return () => {
      generationRef.current++;
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
      landmarkerRef.current?.close();
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
  }, [startCamera]);

  const toggle = () => {
    if (enabled) {
      setEnabled(false);
      stopCamera();
    } else {
      setEnabled(true);
      void startCamera();
    }
  };

  return (
    <>
      <video ref={videoRef} className="pointer-events-none fixed -left-[2px] -top-[2px] h-px w-px opacity-0" muted playsInline aria-hidden="true" />
      <div className="glass clip-corner-sm absolute left-3 top-14 z-20 flex max-w-[min(330px,calc(100vw-1.5rem))] items-center gap-2 px-3 py-2 shadow-lg">
        <span className={cn("h-2 w-2 shrink-0 rounded-full", state === "tracking" ? "bg-emerald-400 animate-pulse" : state === "ready" ? "bg-holo/70" : "bg-amber-400")} />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 font-tech text-[9px] uppercase tracking-[0.18em] text-holo/80">
            <Hand className="h-3 w-3" /> {state === "tracking" ? "Gesture control active" : "Hand tracking"}
          </p>
          <p className="truncate text-[10px] text-foreground/65">{message}</p>
        </div>
        <button type="button" onClick={toggle} aria-label={enabled ? "Disable camera hand tracking" : "Enable camera hand tracking"} title={enabled ? "Pause camera" : "Enable camera"} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-holo/20 text-holo/80 transition hover:bg-holo/10">
          {enabled ? <Camera className="h-4 w-4" /> : <CameraOff className="h-4 w-4" />}
        </button>
      </div>
    </>
  );
}
