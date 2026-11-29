import { useEffect, useRef } from "react";

const CELL_SIZE = 10;
const GLYPHS = [".", ":", "-", "+", "u", "n", "#", "M"];
const CURSOR_RADIUS = 140;
const RIPPLE_DURATION = 1050;

type GridCell = {
  x: number;
  y: number;
  shape: number;
  offsetX: number;
  offsetY: number;
  velocityX: number;
  velocityY: number;
  density: number;
};

type Ripple = { x: number; y: number; startedAt: number };

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function smoothstep(edge0: number, edge1: number, value: number) {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function proceduralSilhouette(x: number, y: number) {
  const rightEdge = 0.66 - y * 0.1 + Math.sin(y * 13) * 0.075 + Math.sin(y * 31) * 0.022;
  const rightFade = smoothstep(-0.02, 0.08, y) * (1 - smoothstep(0.9, 1, y));
  const rightShape = smoothstep(rightEdge - 0.12, rightEdge + 0.08, x) * rightFade;

  const cloudDistance = ((x - 0.51) / 0.2) ** 2 + ((y - 0.13) / 0.085) ** 2;
  const topCloud = Math.exp(-cloudDistance * 1.7) * 0.5;

  const waveY = 0.24 + Math.sin(x * 8) * 0.08 + Math.sin(x * 19) * 0.025;
  const waveDistance = ((y - waveY) / 0.055) ** 2;
  const sweepingWave = Math.exp(-waveDistance * 1.4) * smoothstep(0.37, 0.53, x) * 0.34;

  return clamp(Math.max(rightShape, topCloud, sweepingWave), 0, 1);
}

/** A page-wide, pointer-reactive text-grid layer that stays behind the portfolio UI. */
export function InteractiveAsciiBackground({
  imageSrc,
  isTyping = false,
}: {
  imageSrc?: string;
  isTyping?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const candidateContext = canvas.getContext("2d");
    if (!candidateContext) return;
    const drawingContext: CanvasRenderingContext2D = candidateContext;

    const root = document.documentElement;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let motionAllowed = !reducedMotion.matches;
    let width = 0;
    let height = 0;
    let cells: GridCell[] = [];
    let pointerX = -1000;
    let pointerY = -1000;
    let ripple: Ripple | null = null;
    let frameId = 0;
    let previousFrame = 0;
    let disposed = false;
    let imageReady = false;
    let imagePixels: Uint8ClampedArray | null = null;
    const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
    const sampleCanvas = document.createElement("canvas");
    const sampleContext = sampleCanvas.getContext("2d", { willReadFrequently: true });
    const image = imageSrc ? new Image() : null;

    const activate = () => {
      if (frameId || disposed) return;
      frameId = window.requestAnimationFrame(renderFrame);
    };

    const buildGrid = () => {
      const columns = Math.ceil(width / CELL_SIZE);
      const rows = Math.ceil(height / CELL_SIZE);
      imagePixels = null;

      if (imageReady && image && sampleContext) {
        sampleCanvas.width = columns;
        sampleCanvas.height = rows;
        sampleContext.clearRect(0, 0, columns, rows);
        try {
          const scale = Math.min(columns / image.naturalWidth, rows / image.naturalHeight) * 0.82;
          const imageWidth = image.naturalWidth * scale;
          const imageHeight = image.naturalHeight * scale;
          sampleContext.drawImage(image, (columns - imageWidth) / 2, (rows - imageHeight) / 2, imageWidth, imageHeight);
          imagePixels = sampleContext.getImageData(0, 0, columns, rows).data;
        } catch {
          imagePixels = null;
        }
      }

      cells = [];
      for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < columns; column += 1) {
          let shape = proceduralSilhouette((column + 0.5) / columns, (row + 0.5) / rows);
          if (imagePixels) {
            const pixelIndex = (row * columns + column) * 4;
            const red = imagePixels[pixelIndex] ?? 0;
            const green = imagePixels[pixelIndex + 1] ?? 0;
            const blue = imagePixels[pixelIndex + 2] ?? 0;
            const alpha = (imagePixels[pixelIndex + 3] ?? 0) / 255;
            const luminance = (red * 0.2126 + green * 0.7152 + blue * 0.0722) / 255;
            shape = clamp(alpha * (0.25 + (1 - luminance) * 0.75), 0, 1);
          }

          const texture = 0.65 + Math.sin(column * 0.37 + row * 0.19) * 0.2 + Math.cos(row * 0.13) * 0.15;
          cells.push({
            x: column * CELL_SIZE + CELL_SIZE / 2,
            y: row * CELL_SIZE + CELL_SIZE / 2,
            shape: clamp(shape * texture, 0, 1),
            offsetX: 0,
            offsetY: 0,
            velocityX: 0,
            velocityY: 0,
            density: Math.round(shape * (GLYPHS.length - 1)),
          });
        }
      }
      activate();
    };

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      drawingContext.setTransform(dpr, 0, 0, dpr, 0, 0);
      buildGrid();
    };

    function renderFrame(now: number) {
      frameId = 0;
      if (disposed) return;

      const elapsed = previousFrame === 0 ? 1 : clamp((now - previousFrame) / 16.67, 0.5, 1.8);
      previousFrame = now;
      drawingContext.clearRect(0, 0, width, height);
      drawingContext.font = "9px ui-monospace, SFMono-Regular, Menlo, monospace";
      drawingContext.textAlign = "center";
      drawingContext.textBaseline = "middle";

      const styles = window.getComputedStyle(root);
      const dotColor = styles.getPropertyValue("--ascii-dot").trim();
      const inkColor = styles.getPropertyValue("--ascii-ink").trim();
      const scannerColor = styles.getPropertyValue("--ascii-scanner").trim();
      drawingContext.fillStyle = dotColor;
      let shouldContinue = motionAllowed && isTyping;
      const pulse = isTyping && motionAllowed ? (Math.sin(now * 0.004) + 1) / 2 : 0;
      const rippleAge = ripple ? now - ripple.startedAt : RIPPLE_DURATION;
      const rippleProgress = clamp(rippleAge / RIPPLE_DURATION, 0, 1);
      const rippleRadius = rippleProgress * Math.hypot(width, height) * 0.74;

      for (const cell of cells) {
        const dx = cell.x - pointerX;
        const dy = cell.y - pointerY;
        const distance = Math.hypot(dx, dy);
        const proximity = motionAllowed && distance < CURSOR_RADIUS
          ? (1 - distance / CURSOR_RADIUS) ** 2
          : 0;
        const angleX = distance > 0.001 ? dx / distance : 0;
        const angleY = distance > 0.001 ? dy / distance : -1;
        const targetX = proximity * angleX * 13;
        const targetY = proximity * angleY * 13;

        cell.velocityX = (cell.velocityX + (targetX - cell.offsetX) * 0.16 * elapsed) * 0.72;
        cell.velocityY = (cell.velocityY + (targetY - cell.offsetY) * 0.16 * elapsed) * 0.72;
        cell.offsetX += cell.velocityX * elapsed;
        cell.offsetY += cell.velocityY * elapsed;
        if (Math.abs(cell.velocityX) > 0.025 || Math.abs(cell.velocityY) > 0.025 ||
          Math.abs(targetX - cell.offsetX) > 0.08 || Math.abs(targetY - cell.offsetY) > 0.08) {
          shouldContinue = true;
        }

        const x = cell.x + cell.offsetX;
        const y = cell.y + cell.offsetY;
        drawingContext.fillStyle = dotColor;
        drawingContext.globalAlpha = 0.35;
        drawingContext.fillRect(x - 0.5, y - 0.5, 1, 1);

        if (cell.shape < 0.04 && proximity < 0.08) continue;

        let rippleStrength = 0;
        let rippleDistance = 0;
        if (ripple && rippleAge < RIPPLE_DURATION) {
          rippleDistance = Math.abs(Math.hypot(cell.x - ripple.x, cell.y - ripple.y) - rippleRadius);
          rippleStrength = (1 - rippleProgress) * Math.exp(-rippleDistance / 28);
          if (rippleStrength > 0.025) shouldContinue = true;
        }

        const alpha = clamp(cell.shape * (0.28 + proximity * 0.25 + pulse * 0.06) + rippleStrength * 0.38, 0, 0.9);
        if (alpha < 0.025) continue;

        let glyphIndex = clamp(cell.density + Math.floor(proximity * 3), 0, GLYPHS.length - 1);
        if (rippleStrength > 0.12) {
          glyphIndex = (Math.floor(now / 70 + rippleDistance / 10) + cell.density) % GLYPHS.length;
        }
        drawingContext.fillStyle = proximity > 0.03 ? scannerColor : inkColor;
        drawingContext.globalAlpha = alpha;
        drawingContext.fillText(GLYPHS[glyphIndex] ?? ".", x, y);
      }

      drawingContext.globalAlpha = 1;
      drawingContext.fillStyle = inkColor;
      if (ripple && rippleAge < RIPPLE_DURATION) shouldContinue = true;
      else if (ripple) ripple = null;
      if (shouldContinue) activate();
    }

    const onMouseMove = (event: MouseEvent) => {
      pointerX = event.clientX;
      pointerY = event.clientY;
      activate();
    };
    const onMouseLeave = () => {
      pointerX = -1000;
      pointerY = -1000;
      activate();
    };
    const onClick = (event: MouseEvent) => {
      if (!motionAllowed) return;
      ripple = { x: event.clientX, y: event.clientY, startedAt: performance.now() };
      activate();
    };
    const onMotionPreferenceChange = (event: MediaQueryListEvent) => {
      motionAllowed = !event.matches;
      if (!motionAllowed) {
        ripple = null;
        pointerX = -1000;
        pointerY = -1000;
        for (const cell of cells) {
          cell.offsetX = 0;
          cell.offsetY = 0;
          cell.velocityX = 0;
          cell.velocityY = 0;
        }
      }
      activate();
    };

    if (image && imageSrc) {
      image.crossOrigin = "anonymous";
      image.onload = () => {
        imageReady = true;
        resize();
      };
      image.onerror = () => {
        imageReady = false;
        resize();
      };
      image.src = imageSrc;
    }

    resize();
    window.addEventListener("resize", resize, { passive: true });
    window.addEventListener("mousemove", onMouseMove, { passive: true });
    window.addEventListener("blur", onMouseLeave);
    window.addEventListener("click", onClick);
    reducedMotion.addEventListener("change", onMotionPreferenceChange);

    return () => {
      disposed = true;
      if (frameId) window.cancelAnimationFrame(frameId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("blur", onMouseLeave);
      window.removeEventListener("click", onClick);
      reducedMotion.removeEventListener("change", onMotionPreferenceChange);
      if (image) {
        image.onload = null;
        image.onerror = null;
      }
    };
  }, [imageSrc, isTyping]);

  return <canvas ref={canvasRef} aria-hidden="true" className="interactive-ascii-canvas pointer-events-none fixed inset-0 h-screen w-screen -z-[5]" />;
}