import { expect, it } from "vitest";
import { takeInvitation } from "./invitation";

it("discards ambiguous invite fragments without changing the path or query", () => {
  window.history.replaceState(
    { state: "kept" },
    "",
    "/mobile-web/?x=1#invite=one&invite=two",
  );
  expect(takeInvitation(window.location, window.history)).toBeUndefined();
  expect(
    window.location.pathname + window.location.search + window.location.hash,
  ).toBe("/mobile-web/?x=1");
  expect(window.history.state).toEqual({ state: "kept" });
});
