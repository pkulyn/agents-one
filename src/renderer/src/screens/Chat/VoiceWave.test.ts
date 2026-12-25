import { expect, it } from "vitest";
import { voicePath } from "./VoiceWave";

it("returns to a flat line after voice-band input and rejects quiet noise and hum", () => {
  const tone = (hz: number, amplitude: number): Float32Array =>
    Float32Array.from(
      { length: 1024 },
      (_, i) => amplitude * Math.sin((2 * Math.PI * hz * i) / 16000),
    );
  const silent = voicePath(new Float32Array(1024));
  expect(silent).toBe("M0 0H128");
  expect(voicePath(tone(180, 0.04))).not.toBe(silent);
  expect(voicePath(tone(180, 0.12))).not.toBe(voicePath(tone(180, 0.04)));
  expect(voicePath(tone(180, 0.002))).toBe(silent);
  expect(voicePath(tone(50, 0.03))).toBe(silent);
  expect(voicePath(tone(5000, 0.03))).toBe(silent);
});
