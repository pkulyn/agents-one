import { describe, expect, it } from "vitest";
import {
  AGENT_IDENTITY_COLORS,
  PROFILE_COLORS,
  TRANSPARENT_IDENTITY_COLOR,
} from "./profileColors";

describe("Agent identity colors", () => {
  it("offers ten distinct accent colors with no repeated hue", () => {
    expect(AGENT_IDENTITY_COLORS).toHaveLength(10);
    expect(new Set(AGENT_IDENTITY_COLORS).size).toBe(10);
    expect(AGENT_IDENTITY_COLORS).not.toContain(TRANSPARENT_IDENTITY_COLOR);
    for (const color of AGENT_IDENTITY_COLORS) {
      expect(color).toMatch(/^#[0-9A-F]{6}$/i);
      expect(PROFILE_COLORS).toContain(color);
    }
  });

  it("keeps transparent as the explicit no-paint value", () => {
    expect(TRANSPARENT_IDENTITY_COLOR).toBe("transparent");
  });
});
