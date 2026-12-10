import { DesktopMobileCatalog } from "../src/main/mobile-control/desktop-catalog";
import { describe, expect, it, vi } from "vitest";
import {
  DesktopTaskSelectionCatalog,
  desktopTaskInput,
} from "../src/main/mobile-control/desktop-task-selection";
import type { AgentRuntimeDefinition } from "../src/shared/agent-runtimes";
import type { DesktopExecutionPolicyCatalog } from "../src/main/mobile-control/desktop-execution";

const runtime = (
  id: string,
  kind: AgentRuntimeDefinition["kind"] = "codex",
): AgentRuntimeDefinition => ({
  id,
  name: id,
  kind,
  enabled: true,
  managed: "user",
  location: "local",
  config: { model: "original-model" },
});
type Fixture = {
  runtimes: AgentRuntimeDefinition[];
  projects: { id: string; identity: string }[];
  legacy: DesktopExecutionPolicyCatalog;
  source: {
    guard: ReturnType<typeof vi.fn>;
    runtimes(): AgentRuntimeDefinition[];
    projects(): { id: string; identity: string }[];
  };
  catalog: DesktopTaskSelectionCatalog;
};
function fixture(): Fixture {
  const runtimes = [runtime("codex-1"), runtime("claude-1", "claude-code")];
  const projects = [{ id: "project-1", identity: "private-original-root" }];
  const legacy: DesktopExecutionPolicyCatalog = {
    list: vi.fn(() => []),
    authorize: vi.fn(() => {
      throw Error("old-proof-required");
    }),
  };
  const source = {
    guard: vi.fn(),
    runtimes: () => runtimes,
    projects: () => projects,
  };
  const catalog = new DesktopTaskSelectionCatalog(source, legacy);
  return { runtimes, projects, legacy, source, catalog };
}
describe("desktop task-time selections", () => {
  it("offers all configured agents and independent project/mode choices without storing approvals", () => {
    const value = fixture(),
      before = JSON.stringify(value.runtimes);
    const policies = value.catalog.list();
    expect(policies).toHaveLength(12);
    for (const runtime of value.runtimes) {
      expect(
        policies
          .filter((row) => row.runtimeId === runtime.id)
          .map((row) => [row.projectId, row.mode]),
      ).toEqual([
        [undefined, "desktop_analysis"],
        [undefined, "desktop_auto"],
        [undefined, "desktop_full_access"],
        ["project-1", "desktop_analysis"],
        ["project-1", "desktop_auto"],
        ["project-1", "desktop_full_access"],
      ]);
    }
    expect(
      policies
        .filter((row) => row.mode !== "desktop_full_access")
        .every((row) => row.enforced && row.unattendedApproved),
    ).toBe(true);
    expect(
      policies
        .filter((row) => row.mode === "desktop_full_access")
        .every((row) => row.enforced && !row.unattendedApproved),
    ).toBe(true);
    expect(
      policies.every((row) => /^desktop-task-[a-f0-9]{64}$/.test(row.id)),
    ).toBe(true);
    expect(JSON.stringify(policies)).not.toContain("private-original-root");
    expect(JSON.stringify(value.runtimes)).toBe(before);
    expect(value.legacy.authorize).not.toHaveBeenCalled();
  });
  it("invalidates selected identities on runtime configuration or project identity changes", () => {
    const value = fixture(),
      selected = value.catalog
        .list()
        .find((row) => row.mode === "desktop_auto" && row.projectId)!;
    expect(value.catalog.authorize(selected.id)).toEqual(selected);
    value.runtimes[0].name = "Renamed";
    expect(value.catalog.authorize(selected.id).id).toBe(selected.id);
    value.projects[0].identity = "replaced-root";
    expect(() => value.catalog.authorize(selected.id)).toThrow(
      "unverified_policy",
    );
    const next = value.catalog
      .list()
      .find((row) => row.mode === "desktop_auto" && row.projectId)!;
    value.runtimes[0].config.model = "changed-model";
    expect(() => value.catalog.authorize(next.id)).toThrow("unverified_policy");
  });
  it("authorizes projectless automatic and explicitly confirmed full access without assigning a project", () => {
    const value = fixture();
    const automatic = value.catalog
      .list()
      .find(
        (row) =>
          row.runtimeId === "codex-1" &&
          !row.projectId &&
          row.mode === "desktop_auto",
      )!;
    const fullAccess = value.catalog
      .list()
      .find(
        (row) =>
          row.runtimeId === "codex-1" &&
          !row.projectId &&
          row.mode === "desktop_full_access",
      )!;
    expect(value.catalog.authorize(automatic.id)).toMatchObject({
      projectId: undefined,
      mode: "desktop_auto",
    });
    expect(value.catalog.authorize(fullAccess.id)).toMatchObject({
      projectId: undefined,
      mode: "desktop_full_access",
      unattendedApproved: false,
    });
    expect(
      desktopTaskInput("desktop_analysis", runtime("codex-1"), undefined),
    ).toEqual({ mode: "analysis" });
    expect(
      desktopTaskInput("desktop_auto", runtime("codex-1"), undefined),
    ).toEqual({ mode: "safe_write" });
    expect(
      desktopTaskInput("desktop_full_access", runtime("codex-1"), undefined),
    ).toEqual({ mode: "full_access", fullAccessConfirmed: true });
  });
  it("projects a large catalogue without reauthorizing each generated policy or trusting a copied row", () => {
    const value = fixture();
    value.runtimes.push(
      ...Array.from({ length: 6 }, (_, i) => runtime(`runtime-${i}`)),
    );
    value.projects.push(
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `scope-${i}`,
        identity: `scope-identity-${i}`,
      })),
    );
    const runtimes = vi.spyOn(value.source, "runtimes");
    const authorize = vi.fn(() => {
      throw Error("Must use real authorization when mutating");
    });
    const catalog = new DesktopMobileCatalog(
      {
        ...value.source,
        projects: () => value.projects.map((p) => ({ ...p, name: p.id })),
        policies: () => value.catalog.list(),
      },
      {
        describeListed: value.catalog.describeListed,
        authorize,
        start: vi.fn(),
        get: vi.fn(),
        cancel: vi.fn(),
      },
    );
    expect(
      catalog.readSnapshot().policies.filter((row) => row.enforced),
    ).toHaveLength(192);
    expect(catalog.readSnapshot(true).policies).toHaveLength(192);
    expect(runtimes).toHaveBeenCalledTimes(2);
    expect(authorize).not.toHaveBeenCalled();
    const row = value.catalog.list()[0];
    expect(
      value.catalog.describeListed({ ...row }, value.runtimes[0]),
    ).toBeUndefined();
  });
  it("distinguishes the Automatic display selection from a remote transport that enforces analysis", () => {
    const value = fixture();
    value.runtimes[0].location = "remote";
    value.runtimes[0].kind = "web-agent";
    const row = value.catalog
      .list()
      .find(
        (p) =>
          p.runtimeId === value.runtimes[0].id &&
          !p.projectId &&
          p.mode === "desktop_auto",
      )!;
    expect(value.catalog.describeListed(row, value.runtimes[0])).toMatchObject({
      selectedAccessMode: "auto",
      task: { mode: "analysis" },
    });
  });
  it("refuses disabled, removed, reauthorization and inactive sources", () => {
    const value = fixture(),
      selected = value.catalog.list()[0];
    value.runtimes[0].enabled = false;
    expect(() => value.catalog.authorize(selected.id)).toThrow(
      "unverified_policy",
    );
    value.runtimes[0].enabled = true;
    value.runtimes[0].needsReauthorization = true;
    expect(() => value.catalog.authorize(selected.id)).toThrow(
      "unverified_policy",
    );
    value.runtimes.shift();
    expect(() => value.catalog.authorize(selected.id)).toThrow(
      "unverified_policy",
    );
    value.source.guard.mockImplementation(() => {
      throw Error("profile_inactive");
    });
    expect(() => value.catalog.list()).toThrow("profile_inactive");
  });
  it("continues to delegate old identifiers to their original proof checks", () => {
    const value = fixture();
    expect(() => value.catalog.authorize("policy-original")).toThrow(
      "old-proof-required",
    );
    expect(value.legacy.authorize).toHaveBeenCalledWith("policy-original");
    expect(() => value.catalog.authorize("desktop-task-forged")).toThrow(
      "unverified_policy",
    );
  });
});
