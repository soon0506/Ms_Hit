// In-App QR Code Scanner (Native BarcodeDetector + jsQR Fallback for iOS Safari / PWA)

let jsQRLoadPromise = null;

/**
 * Lazy-loads the vendored MIT jsQR decoder on demand so initial page load stays zero-overhead.
 */
export function ensureJsQR() {
  if (typeof window !== 'undefined' && typeof window.jsQR === 'function') {
    return Promise.resolve(window.jsQR);
  }
  if (jsQRLoadPromise) return jsQRLoadPromise;

  jsQRLoadPromise = new Promise((resolve) => {
    if (typeof document === 'undefined') {
      resolve(null);
      return;
    }

    const existing = document.querySelector('script[src*="jsQR"]');
    if (existing) {
      if (typeof window.jsQR === 'function') {
        resolve(window.jsQR);
        return;
      }
      existing.addEventListener('load', () => resolve(window.jsQR || null), { once: true });
      existing.addEventListener('error', () => resolve(null), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = 'js/vendor/jsQR.min.js';
    script.async = true;
    script.onload = () => resolve(typeof window.jsQR === 'function' ? window.jsQR : null);
    script.onerror = () => {
      jsQRLoadPromise = null;
      resolve(null);
    };
    document.head.appendChild(script);
  });

  return jsQRLoadPromise;
}

/**
 * Decodes a QR code string from an HTMLVideoElement, ImageBitmap, HTMLImageElement, or HTMLCanvasElement.
 * Uses hardware BarcodeDetector when supported and falls back cleanly to jsQR (required on iOS Safari).
 */
export async function decodeQRFromCanvas(canvas, ctx, detector = null) {
  if (detector) {
    try {
      const codes = await detector.detect(canvas);
      if (Array.isArray(codes) && codes.length > 0 && codes[0].rawValue) {
        return codes[0].rawValue;
      }
    } catch {
      // Fall through to jsQR if native BarcodeDetector fails on this platform/frame
    }
  }

  const jsQR = await ensureJsQR();
  if (typeof jsQR !== 'function') return null;

  const { width, height } = canvas;
  if (!width || !height) return null;

  const imageData = ctx.getImageData(0, 0, width, height);
  const result = jsQR(imageData.data, width, height, {
    inversionAttempts: 'attemptBoth'
  });
  return result && result.data ? result.data : null;
}

/**
 * Decodes a QR code from a user-selected image file (camera capture or photo library screenshot).
 */
export async function decodeQRFromFile(file) {
  if (!file) return null;

  let source = null;
  let objectUrl = null;
  let srcW = 0;
  let srcH = 0;

  try {
    if (typeof createImageBitmap === 'function') {
      source = await createImageBitmap(file);
      srcW = source.width;
      srcH = source.height;
    } else {
      objectUrl = URL.createObjectURL(file);
      source = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = objectUrl;
      });
      srcW = source.naturalWidth || source.width;
      srcH = source.naturalHeight || source.height;
    }

    if (!srcW || !srcH) return null;

    const maxDim = 960;
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(srcW * scale));
    canvas.height = Math.max(1, Math.round(srcH * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);

    let detector = null;
    if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
      try {
        detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      } catch {
        detector = null;
      }
    }

    return await decodeQRFromCanvas(canvas, ctx, detector);
  } finally {
    if (source && typeof source.close === 'function') {
      try { source.close(); } catch {}
    }
    if (objectUrl) {
      try { URL.revokeObjectURL(objectUrl); } catch {}
    }
  }
}

export class QRScannerController {
  constructor({ videoEl, onDecode, onStateChange, onError }) {
    this.videoEl = videoEl;
    this.onDecode = onDecode;
    this.onStateChange = onStateChange;
    this.onError = onError;

    this.stream = null;
    this.rafId = null;
    this.active = false;
    this.isDecoding = false;
    this.lastScanAt = 0;
    this.detector = null;
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.boundVisibilityChange = null;
  }

  async start() {
    this.stop();
    this.active = true;

    if (this.onStateChange) {
      this.onStateChange('starting', '카메라를 준비하는 중...');
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      this.active = false;
      if (this.onError) {
        this.onError(
          '이 환경에서는 실시간 카메라를 열 수 없습니다. HTTPS(ms-hit.vercel.app)에서 열거나 아래 [사진에서 QR 읽기]를 이용해주세요.'
        );
      }
      return false;
    }

    // Preload decoder in parallel with camera startup
    const jsQRPromise = ensureJsQR();
    if ('BarcodeDetector' in window) {
      try {
        const supported =
          typeof window.BarcodeDetector.getSupportedFormats === 'function'
            ? await window.BarcodeDetector.getSupportedFormats()
            : ['qr_code'];
        if (supported.includes('qr_code')) {
          this.detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        }
      } catch {
        this.detector = null;
      }
    }

    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        },
        audio: false
      });
    } catch (primaryErr) {
      // Fallback for laptops/devices where rear-camera constraint fails
      if (primaryErr && (primaryErr.name === 'OverconstrainedError' || primaryErr.name === 'NotFoundError')) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        } catch (fallbackErr) {
          this.handleCameraError(fallbackErr);
          return false;
        }
      } else {
        this.handleCameraError(primaryErr);
        return false;
      }
    }

    // If modal was closed while awaiting permission prompt, release tracks immediately!
    if (!this.active) {
      stream.getTracks().forEach((t) => t.stop());
      return false;
    }

    await jsQRPromise;
    if (!this.active) {
      stream.getTracks().forEach((t) => t.stop());
      return false;
    }

    this.stream = stream;
    if (this.videoEl) {
      this.videoEl.setAttribute('playsinline', 'true');
      this.videoEl.playsInline = true;
      this.videoEl.muted = true;
      this.videoEl.autoplay = true;
      this.videoEl.srcObject = stream;
      try {
        await this.videoEl.play();
      } catch (playErr) {
        this.handleCameraError(playErr);
        return false;
      }
    }

    if (!this.active) {
      this.stop();
      return false;
    }

    this.boundVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        this.stop();
      }
    };
    document.addEventListener('visibilitychange', this.boundVisibilityChange);

    if (this.onStateChange) {
      this.onStateChange('scanning', '상대방 화면의 방 QR을 네모 안에 비춰주세요.');
    }

    this.lastScanAt = 0;
    this.scheduleNextFrame();
    return true;
  }

  handleCameraError(err) {
    this.stop();
    const name = err?.name || '';
    let message = '카메라를 시작하지 못했습니다. 아래 [사진에서 QR 읽기]를 이용해주세요.';

    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      message =
        '카메라 권한이 거부되었습니다. 브라우저 설정에서 카메라를 허용하거나 아래 [사진에서 QR 읽기]를 이용해주세요.';
    } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      message = '사용 가능한 카메라를 찾지 못했습니다. 아래 [사진에서 QR 읽기]로 QR 이미지를 선택해주세요.';
    } else if (name === 'NotReadableError' || name === 'TrackStartError') {
      message = '다른 앱에서 카메라를 사용 중입니다. 잠시 후 다시 시도하거나 [사진에서 QR 읽기]를 이용해주세요.';
    }

    if (this.onError) {
      this.onError(message);
    }
  }

  scheduleNextFrame() {
    if (!this.active) return;
    this.rafId = requestAnimationFrame((now) => this.tick(now));
  }

  async tick(now) {
    if (!this.active) return;

    if (!this.isDecoding && now - this.lastScanAt >= 110) {
      const video = this.videoEl;
      if (video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0 && this.ctx) {
        this.isDecoding = true;
        this.lastScanAt = now;
        try {
          const maxDim = 640;
          const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
          const w = Math.max(1, Math.round(video.videoWidth * scale));
          const h = Math.max(1, Math.round(video.videoHeight * scale));
          if (this.canvas.width !== w || this.canvas.height !== h) {
            this.canvas.width = w;
            this.canvas.height = h;
          }
          this.ctx.drawImage(video, 0, 0, w, h);

          const rawValue = await decodeQRFromCanvas(this.canvas, this.ctx, this.detector);
          if (rawValue && this.active && this.onDecode) {
            const accepted = this.onDecode(rawValue);
            if (accepted) {
              this.stop();
              return;
            }
          }
        } catch {
          // Ignore transient frame read errors
        } finally {
          this.isDecoding = false;
        }
      }
    }

    this.scheduleNextFrame();
  }

  stop() {
    this.active = false;
    this.isDecoding = false;

    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    if (this.boundVisibilityChange) {
      document.removeEventListener('visibilitychange', this.boundVisibilityChange);
      this.boundVisibilityChange = null;
    }

    if (this.stream) {
      try {
        this.stream.getTracks().forEach((track) => track.stop());
      } catch {}
      this.stream = null;
    }

    if (this.videoEl) {
      try {
        this.videoEl.pause();
        this.videoEl.srcObject = null;
      } catch {}
    }
  }
}
