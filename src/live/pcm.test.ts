import { describe, expect, it } from "vitest";
import { base64ToPcm16, float32ToPcm16, pcm16ToBase64, resampleFloat32 } from "./pcm";

describe("Live PCM helpers", () => {
  it("resamples 48 kHz input to 16 kHz and clamps PCM16", () => {
    const input = new Float32Array(480).fill(0.5);
    const resampled = resampleFloat32(input, 48_000, 16_000);
    expect(resampled).toHaveLength(160);
    expect(float32ToPcm16(new Float32Array([-2, 0, 2]))).toEqual(
      new Int16Array([-32768, 0, 32767]),
    );
  });

  it("round-trips little-endian PCM through base64", () => {
    const input = new Int16Array([-32768, -1, 0, 1, 32767]);
    expect(base64ToPcm16(pcm16ToBase64(input))).toEqual(input);
  });
});
