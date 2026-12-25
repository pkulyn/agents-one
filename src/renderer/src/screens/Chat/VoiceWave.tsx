import { useEffect, useRef } from "react";

const flat = "M0 0H128";

// A 64 ms window at 16 kHz. Gate the display only, never the ASR stream.
export function voicePath(samples: Float32Array): string {
  let energy = 0;
  let crossings = 0;
  for (let i = 0; i < samples.length; i++) {
    energy += samples[i] ** 2;
    if (i && samples[i] >= 0 !== samples[i - 1] >= 0) crossings++;
  }
  const rms = Math.sqrt(energy / samples.length);
  // Ignore quiet rooms, low-frequency hum and broadband hiss.
  if (rms < 0.006 || crossings < 9 || crossings > 400) return flat;

  let path = "M0 0";
  const gain = 1 / (0.04 + rms);
  for (let x = 1; x < 128; x++) {
    let sum = 0;
    for (let i = x * 8; i < x * 8 + 8; i++) sum += samples[i];
    const taper = Math.min(1, x / 12, (128 - x) / 12);
    const y = taper * 10 * Math.tanh((sum / 8) * gain);
    path += ` L${x} ${y.toFixed(1)}`;
  }
  return path + " L128 0";
}

export function VoiceWave({
  analyser,
}: {
  analyser: AnalyserNode | null;
}): React.JSX.Element {
  const line = useRef<SVGPathElement>(null);
  useEffect(() => {
    if (!analyser) return;
    const samples = new Float32Array(analyser.fftSize);
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const timer = window.setInterval(
      () => {
        analyser.getFloatTimeDomainData(samples);
        const path = voicePath(samples);
        line.current?.setAttribute(
          "d",
          reduced && path !== flat ? "M0 0H56l4 -4 4 8 4 -8 4 4H128" : path,
        );
      },
      reduced ? 150 : 50,
    );
    return () => window.clearInterval(timer);
  }, [analyser]);
  return (
    <svg
      className="chat-voice-wave"
      viewBox="0 -12 128 24"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path ref={line} d={flat} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
