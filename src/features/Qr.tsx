import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import QRCode from 'qrcode';

/** Shows the pairing QR for a limited time, then blanks it. */
export function QrShow({ text, seconds = 90, onExpire }: { text: string; seconds?: number; onExpire: () => void }) {
  const [url, setUrl] = useState('');
  const [left, setLeft] = useState(seconds);
  useEffect(() => { QRCode.toDataURL(text, { errorCorrectionLevel: 'M', margin: 2, scale: 8 }).then(setUrl); }, [text]);
  useEffect(() => {
    const t = setInterval(() => setLeft((l) => l - 1), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => { if (left <= 0) onExpire(); }, [left, onExpire]);
  useEffect(() => {
    const h = () => { if (document.visibilityState === 'hidden') onExpire(); };
    document.addEventListener('visibilitychange', h);
    return () => document.removeEventListener('visibilitychange', h);
  }, [onExpire]);
  return (
    <div style={{ textAlign: 'center' }}>
      {url && <img src={url} alt="Pairing QR code" style={{ width: '100%', maxWidth: 320, background: '#fff', borderRadius: 12 }} />}
      <p className="small muted">Hides in {left}s. Anyone who photographs this can open your books if they also have your cloud login, so only show it to your own phone.</p>
    </div>
  );
}

/** Camera scanner. Calls onResult once with the first QR text it reads. Camera is released on unmount. */
export function QrScan({ onResult, onError }: { onResult: (text: string) => void; onError: (msg: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [starting, setStarting] = useState(true);
  useEffect(() => {
    let stream: MediaStream | null = null;
    let raf = 0;
    let done = false;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot use the camera here.');
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        const v = video.current!;
        v.srcObject = stream;
        v.setAttribute('playsinline', 'true');
        await v.play();
        setStarting(false);
        const tick = () => {
          if (done) return;
          if (v.readyState >= 2 && v.videoWidth) {
            canvas.width = v.videoWidth; canvas.height = v.videoHeight;
            ctx.drawImage(v, 0, 0);
            const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const r = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
            if (r?.data) { done = true; onResult(r.data); return; }
          }
          raf = requestAnimationFrame(tick);
        };
        tick();
      } catch (e) {
        const n = (e as Error).name;
        onError(n === 'NotAllowedError' ? 'Camera permission was denied. Allow it in settings, or type your passphrase instead.' : (e as Error).message || 'Could not start the camera.');
      }
    })();
    return () => { done = true; cancelAnimationFrame(raf); stream?.getTracks().forEach((t) => t.stop()); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div>
      <video ref={video} muted playsInline style={{ width: '100%', borderRadius: 12, background: '#000', aspectRatio: '1', objectFit: 'cover' }} />
      {starting && <p className="muted small">Starting camera…</p>}
    </div>
  );
}
