import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fixtures from "../../../contracts/mobile-control/v1/fixtures.json";
import { MobileWeb } from "./MobileWeb";
import { takeInvitation } from "./invitation";
import type { Receipt, Session } from "./mobile-api";

const { objects: data } = fixtures;
const root = "/mobile-web/api/v1";
const owner = {
  ownerId: "computer:one",
  spaceId: "space-one",
  label: "My computer",
};
const prefix = `${root}/owners/computer%3Aone/spaces/space-one/`;
const scopes = [
  "conversation:read",
  "conversation:create",
  "conversation:advance",
];
const active: Session = {
  state: "active",
  owner,
  csrfToken: "test-csrf-token",
  scopes,
};
const oldTask = {
  ...data.Conversation,
  id: "original:task",
  title: "Original task",
  runtimeId: "runtime-1",
  projectId: "project-1",
  activeRunIds: [] as string[],
  allowedActions: ["read", "advance"],
};
const newTask = {
  ...oldTask,
  id: "new-task",
  title: "Separate task",
  runtimeId: "runtime-2",
  projectId: null,
};
const limits = {
  ...data.Bootstrap.limits,
  maxPageSize: 50,
  maxTextCharacters: 30_000,
  maxRequestBytes: 100_000,
};
const ok = (value: unknown, status = 200): Response =>
  new Response(JSON.stringify(value), { status });
const denied = (code: string, status: number): Response =>
  ok({ error: { code } }, status);
const page = (
  items: unknown[],
): { items: unknown[]; nextCursor: null; snapshotRevision: string } => ({
  snapshotRevision: "1",
  nextCursor: null,
  items,
});

interface Call {
  path: string;
  method: string;
  headers: Headers;
  query: URLSearchParams;
  body: unknown;
  options?: RequestInit;
}
interface TestServer {
  calls: Call[];
  custom: Map<string, (call: Call) => Response | Promise<Response>>;
  receipts: Map<string, Receipt>;
  setSession: (value: Session) => void;
  setEpoch: (value: string) => void;
  setTask: (value: typeof oldTask) => void;
}

function server(
  initialSession: Session = active,
  protocolFeatures: string[] = [],
): TestServer {
  let session = initialSession;
  let epoch = "epoch-1";
  let task = oldTask;
  const calls: Call[] = [];
  const receipts = new Map<string, Receipt>();
  const custom = new Map<
    string,
    (call: Call) => Response | Promise<Response>
  >();
  const scope = (action: string): boolean | undefined =>
    session.scopes?.includes(action);
  const fetch = vi.fn(async (url: string, options?: RequestInit) => {
    const { pathname: path, searchParams: query } = new URL(
      url,
      "https://fixture.invalid",
    );
    const call = {
      path,
      query,
      method: options?.method ?? "GET",
      headers: new Headers(options?.headers),
      body: options?.body && JSON.parse(String(options.body)),
      options,
    };
    calls.push(call);
    const handler = custom.get(`${call.method} ${path}`);
    if (handler) return handler(call);
    if (path === `${root}/session`) return ok(session);
    if (path === `${root}/pairing`) {
      session = {
        state: "pending",
        csrfToken: active.csrfToken,
        verificationPhrase: "maple harbor",
        owner,
      };
      return ok(session, 201);
    }
    if (path === `${root}/pairing/complete`) {
      session = active;
      return ok(session);
    }
    if (path === `${root}/logout`) {
      session = { state: "unpaired" };
      return ok(session);
    }
    if (!path.startsWith(prefix)) throw new Error(`Unexpected URL ${path}`);
    if (session.state !== "active") return denied("revoked", 401);
    const relative = decodeURIComponent(path.slice(prefix.length));
    switch (relative) {
      case "bootstrap":
        return ok({
          ...data.Bootstrap,
          protocolVersion: "mobile-control/1.0",
          dataEpoch: epoch,
          limits,
          capabilities: session.scopes,
          protocolFeatures,
          ownerSpace: {
            ...data.Bootstrap.ownerSpace,
            ...owner,
            ...session.owner,
            online: true,
            executionAvailable: true,
            dataEpoch: epoch,
          },
        });
      case "projects":
        return ok(
          page([
            {
              id: "project-1",
              name: "Existing project",
              allowedExecutionPolicyIds: ["policy-original"],
            },
          ]),
        );
      case "runtimes":
        return ok(
          page(
            ["runtime-1", "runtime-2"].map((id, index) => ({
              ...data.Runtime,
              id,
              name: `Runtime ${index + 1}`,
              allowedActions: ["read", "create", "advance"],
            })),
          ),
        );
      case "execution-policies":
        return ok(
          page([
            {
              ...data.ExecutionPolicy,
              id: "policy-original",
              runtimeId: "runtime-1",
              projectId: "project-1",
              mode: "desktop_analysis",
              enforced: true,
              allowedActions: ["create", "advance"],
            },
            {
              ...data.ExecutionPolicy,
              id: "policy-separate",
              runtimeId: "runtime-2",
              projectId: null,
              mode: "desktop_auto",
              enforced: true,
              allowedActions: ["create", "advance"],
            },
            {
              ...data.ExecutionPolicy,
              id: "unverified",
              runtimeId: "runtime-1",
              projectId: "project-1",
              enforced: false,
            },
          ]),
        );
      case "conversations":
        return ok(page([task]));
      case "conversations/original:task":
        return ok({
          ...task,
          allowedActions: scope("conversation:advance")
            ? task.allowedActions
            : ["read"],
        });
      case "conversations/new-task":
        return ok(newTask);
      case "conversations/original:task/messages":
        return ok({
          ...data.MessagePage,
          items: [
            {
              ...data.MessagePage.items[0],
              id: "message-1",
              conversationId: task.id,
              visibleToUser: true,
              content: "Old message",
            },
            {
              ...data.MessagePage.items[0],
              id: "message-2",
              conversationId: task.id,
              visibleToUser: false,
              content: "Internal message",
            },
          ],
        });
      case "conversations/new-task/messages":
        return ok({ ...data.MessagePage, items: [] });
      case "runs/active-run":
        return ok({
          ...data.Run,
          runId: "active-run",
          conversationId: task.id,
          runtimeId: task.runtimeId,
          status: "running",
          artifacts: [],
          allowedActions: ["read", "cancel"],
        });
      case "operations": {
        const receipt = receipts.get(query.get("clientMutationId") ?? "");
        return ok(page(receipt ? [receipt] : []));
      }
      default:
        throw new Error(`Unexpected API path ${relative}`);
    }
  });
  vi.stubGlobal("fetch", fetch);
  return {
    calls,
    custom,
    receipts,
    setSession: (view: Session) => {
      session = view;
    },
    setEpoch: (value: string) => {
      epoch = value;
    },
    setTask: (updated: typeof oldTask) => {
      task = updated;
    },
  };
}

function makeReceipt(
  call: Call,
  action: Receipt["action"],
  extra: Partial<Receipt> = {},
): Receipt {
  const key = call.headers.get("Idempotency-Key")!;
  return {
    ...data.OperationReceipt,
    clientMutationId: key,
    operationId: `receipt-${key}`,
    status: "applied",
    action,
    ...extra,
  };
}
const click = (name: string | RegExp): boolean =>
  fireEvent.click(screen.getByRole("button", { name }));
const change = (label: string, value: string): boolean =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const posts = (calls: Call[]): Call[] =>
  calls.filter(({ method }) => method === "POST");

async function selectComputer(name = owner.label): Promise<void> {
  fireEvent.click(
    await screen.findByRole("button", { name: new RegExp(name) }),
  );
}

async function openOriginal(): Promise<void> {
  await selectComputer();
  const row = await screen.findByRole("button", { name: /Original task/ });
  fireEvent.click(row);
  await screen.findByText("Old message");
}

function expectMutation(
  call: Call,
  body: object,
  revision?: string,
): string | null {
  const key = call.headers.get("Idempotency-Key");
  expect(key).toMatch(/^[\da-f-]{36}$/);
  expect(call.headers.get("X-Client-Mutation-Id")).toBe(key);
  expect(call.headers.get("X-Mobile-Web-CSRF")).toBe(active.csrfToken);
  expect(call.headers.get("If-Match")).toBe(revision ? `"${revision}"` : null);
  expect(call.headers.has("Authorization")).toBe(false);
  expect(call.body).toEqual({ ...body, clientMutationId: key });
  return key;
}

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() {
      return values.size;
    },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe("MobileWeb", () => {
  it("renders structured delivery metadata without exposing a file link or duplicating the receipt", async () => {
    const api = server();
    api.custom.set(`GET ${prefix}conversations/original%3Atask`, (call) => {
      if (call.query.has("previewHash")) {
        expect(call.query.get("previewMessage")).toBe("inline-message");
        return ok({
          ...oldTask,
          documentPreview: {
            messageId: "inline-message",
            sha256: "a".repeat(64),
            text: "Readable evidence only",
            truncated: false,
          },
        });
      }
      expect(call.query.get("deliveries")).toBe("true");
      expect(call.query.get("recentMessages")).toBe("true");
      return ok({
        ...oldTask,
        recentMessages: {
          hasMoreBefore: false,
          items: [
            {
              ...data.MessagePage.items[0],
              id: "inline-message",
              conversationId: oldTask.id,
              visibleToUser: true,
              kind: "assistant",
              content: `Inline transcript\n[交付物]\n路径：D:/test/report.docx\nSHA-256：${"a".repeat(64)}\n变更摘要：测试`,
              deliveries: [
                {
                  name: "report.docx",
                  size: 36970,
                  sha256: "a".repeat(64),
                  source: "Office",
                  path: "test/report.docx",
                  summary: "测试",
                },
              ],
            },
          ],
        },
      });
    });
    render(<MobileWeb />);
    await selectComputer();
    fireEvent.click(
      await screen.findByRole("button", { name: /Original task/ }),
    );
    expect(await screen.findByText("report.docx")).toBeTruthy();
    expect(screen.getByText("Inline transcript")).toBeTruthy();
    expect(screen.queryByText(/交付物/)).toBeNull();
    const card = screen.getByText("report.docx").closest("details")!;
    fireEvent.click(card.querySelector("summary")!);
    expect(card.open).toBe(true);
    expect(card.textContent).toContain("a".repeat(64));
    expect(card.querySelector("a")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Read document" }));
    expect(await screen.findByText("Readable evidence only")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close document" }));
    expect(screen.queryByText("Readable evidence only")).toBeNull();
    expect(api.calls.some((call) => call.path.endsWith("/messages"))).toBe(
      false,
    );
  });
  it("cold-opens an authorized combined transcript without an extra message request", async () => {
    const api = server();
    api.custom.set(`GET ${prefix}conversations/original%3Atask`, (call) => {
      expect(call.query.get("recentMessages")).toBe("true");
      return ok({
        ...oldTask,
        recentMessages: {
          hasMoreBefore: false,
          items: [
            {
              ...data.MessagePage.items[0],
              id: "inline-message",
              conversationId: oldTask.id,
              visibleToUser: true,
              content: "Inline transcript",
            },
          ],
        },
      });
    });
    render(<MobileWeb />);
    await selectComputer();
    fireEvent.click(
      await screen.findByRole("button", { name: /Original task/ }),
    );
    expect(await screen.findByText("Inline transcript")).toBeTruthy();
    expect(api.calls.some((call) => call.path.endsWith("/messages"))).toBe(
      false,
    );
  });
  it("warms a recent transcript without restoring send authority or retaining it after denial", async () => {
    const api = server();
    render(<MobileWeb />);
    await openOriginal();
    click("Tasks");
    let failRead!: (value: Response) => void;
    api.custom.set(
      `GET ${prefix}conversations/original%3Atask`,
      () =>
        new Promise((resolve) => {
          failRead = resolve;
        }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: /Original task/ }),
    );
    expect(screen.getByText("Old message")).toBeTruthy();
    expect(
      (
        screen.getByRole("button", {
          name: "Send to original task",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(screen.queryByRole("timer")).toBeNull();
    await waitFor(() => expect(failRead).toBeDefined());
    failRead(denied("scope_denied", 403));
    await waitFor(() => expect(screen.queryByText("Old message")).toBeNull());
    click("Tasks");
    fireEvent.click(
      await screen.findByRole("button", { name: /Original task/ }),
    );
    expect(screen.queryByText("Old message")).toBeNull();
    expect(posts(api.calls)).toHaveLength(0);
  });

  it("shows live tool progress for desktop turns and collapses duplicate saved replies, without refetching the run", async () => {
    const api = server();
    api.custom.set(`GET ${prefix}conversations/original%3Atask`, (call) => {
      expect(call.query.get("live")).toBe("true");
      return ok({
        ...oldTask,
        activeRunIds: ["active-run"],
        activity: "active",
        liveRun: {
          ...data.Run,
          runId: "active-run",
          runtimeId: oldTask.runtimeId,
          conversationId: oldTask.id,
          status: "running",
          startedAt: new Date().toISOString(),
          allowedActions: ["read"],
          artifacts: [],
          activity: [
            {
              eventId: "read",
              type: "tool_call",
              toolName: "read_report",
              createdAt: new Date().toISOString(),
              summary: "Tool call",
            },
          ],
        },
        recentMessages: {
          hasMoreBefore: false,
          items: ["previous", "previous", "distinct"].map((runId, i) => ({
            ...data.MessagePage.items[0],
            kind: "assistant",
            visibleToUser: true,
            id: `message-${i}`,
            messageSeq: String(i + 1),
            runId,
            conversationId: oldTask.id,
            content: "Same body",
          })),
        },
      });
    });
    render(<MobileWeb />);
    await selectComputer();
    fireEvent.click(
      await screen.findByRole("button", { name: /Original task/ }),
    );
    expect(await screen.findByText(/read_report/)).toBeTruthy();
    expect(screen.getAllByText("Same body")).toHaveLength(2);
    expect(api.calls.some((c) => c.path.endsWith("runs/active-run"))).toBe(
      false,
    );
  });
  it("paints confirmed transcript while the Run activity request is stalled", async () => {
    const api = server();
    api.setTask({
      ...oldTask,
      activeRunIds: ["active-run"],
      activity: "active",
    });
    api.custom.set(`GET ${prefix}runs/active-run`, () => new Promise(() => {}));
    render(<MobileWeb />);
    await openOriginal();
    expect(screen.getByText("Old message")).toBeTruthy();
    expect(screen.queryByRole("timer")).toBeNull();
  });

  it("recovers a cold-refresh task list after a network switch without pairing or sending again", async () => {
    const api = server();
    const path = `${prefix}conversations`;
    api.custom.set(`GET ${path}`, () => {
      throw new TypeError("Network changed");
    });
    render(<MobileWeb />);
    await selectComputer();
    await screen.findByText(/connection was interrupted/i);
    expect(screen.queryByText("Loading tasks…")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Request approval" }),
    ).toBeNull();
    api.custom.delete(`GET ${path}`);
    fireEvent(window, new Event("online"));
    await screen.findByRole("button", { name: /Original task/ });
    expect(screen.queryByText(/connection was interrupted/i)).toBeNull();
    expect(posts(api.calls)).toHaveLength(0);
  });

  it("refreshes task history from the computer refresh button and retains old rows during a read failure", async () => {
    const api = server();
    const path = `${prefix}conversations`;
    render(<MobileWeb />);
    await selectComputer();
    await screen.findByRole("button", { name: /Original task/ });
    api.custom.set(`GET ${path}`, () => denied("rate_limited", 429));
    click("Refresh computer");
    await screen.findByText(/Waiting briefly before refreshing again/);
    expect(screen.getByRole("button", { name: /Original task/ })).toBeTruthy();
    expect(screen.queryByText("Loading tasks…")).toBeNull();
    expect(posts(api.calls)).toHaveLength(0);

    // Returning from a task previously unmounted the list and lost its rows.
    click(/Original task/);
    await screen.findByRole("heading", { name: "Original task" });
    click("Tasks");
    await screen.findByText(/Waiting briefly before refreshing again/);
    expect(screen.getByRole("button", { name: /Original task/ })).toBeTruthy();
  });
  it("keeps the verified browser binding and reloads a newly confirmed list row when bootstrap is busy", async () => {
    const api = server();
    render(<MobileWeb />);
    await selectComputer();
    await screen.findByRole("button", { name: /Original task/ });
    api.custom.set(`GET ${prefix}bootstrap`, () => denied("rate_limited", 429));
    api.custom.set(`GET ${prefix}conversations`, () =>
      ok(page([newTask, oldTask])),
    );
    click("Refresh computer");
    await screen.findByRole("button", { name: /Separate task/ });
    expect(screen.getByText("Connected")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Request approval" }),
    ).toBeNull();
    expect(posts(api.calls)).toHaveLength(0);
  });

  it("consumes a new fragment in an already-open unauthorised tab without requiring a page reload", async () => {
    const api = server({ state: "expired" });
    render(<MobileWeb />);
    await screen.findByText(/session or invitation expired/);
    history.replaceState(null, "", "/mobile-web/#invite=second-link");
    fireEvent(window, new HashChangeEvent("hashchange"));
    expect(window.location.hash).toBe("");
    click("Request approval");
    await screen.findByLabelText("Verification phrase");
    expect(posts(api.calls)[0].body).toMatchObject({
      invitation: "second-link",
    });
  });

  it("keeps the invite error visible when refreshing a revoked session after a failed claim", async () => {
    const api = server({ state: "expired" });
    api.custom.set(`POST ${root}/pairing`, () =>
      denied("invitation_expired", 401),
    );
    render(<MobileWeb invitation="consumed-link" />);
    await screen.findByRole("button", { name: "Request approval" });
    click("Request approval");
    await waitFor(() =>
      expect(
        api.calls.filter(({ path }) => path === `${root}/session`).length,
      ).toBeGreaterThan(1),
    );
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /invitation is no longer valid/,
    );
  });
  it("clears the fragment before the first request, shows the approval phrase, connects and signs out", async () => {
    const api = server({ state: "unpaired" });
    history.replaceState(null, "", "/mobile-web/#invite=fixture%2B%25");
    const invitation = takeInvitation(window.location, window.history);
    expect(window.location.hash).toBe("");
    render(<MobileWeb invitation={invitation} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Request approval" }),
    );
    await screen.findByText("maple harbor");
    expect(screen.getByText(owner.label)).toBeTruthy();
    change("Computer name (optional)", "Home computer");
    expect(window.localStorage.length).toBe(0);
    expect(api.calls.every(({ path }) => path.startsWith(root))).toBe(true);
    expect(posts(api.calls)[0].body).toEqual({
      invitation: "fixture+%",
      deviceLabel: "Mobile web browser",
    });
    expect(posts(api.calls)[0].headers.get("X-Mobile-Web-CSRF")).toBe(
      "bootstrap",
    );
    expect(screen.queryByRole("heading", { name: "Tasks" })).toBeNull();
    api.setSession({ state: "approved", csrfToken: active.csrfToken, owner });
    const bootstrap = `GET ${prefix}bootstrap`;
    api.custom.set(bootstrap, () => {
      throw new TypeError("Network unavailable after approval");
    });
    click("Check connection");
    fireEvent.click(
      await screen.findByRole("button", { name: "Open workspace" }),
    );
    await screen.findByRole("heading", { name: "Select computer" });
    await screen.findByText(/connection was interrupted/);
    expect(window.localStorage.length).toBe(0);
    api.custom.delete(bootstrap);
    click("Refresh computer");
    await selectComputer("Home computer");
    await screen.findByRole("heading", { name: "Tasks" });
    expect(window.localStorage.length).toBe(1);
    const savedKey = window.localStorage.key(0)!;
    expect(savedKey).toContain(
      JSON.stringify([window.location.origin, owner.ownerId, owner.spaceId]),
    );
    expect(window.localStorage.getItem(savedKey)).toBe("Home computer");
    expect(posts(api.calls)[1].path).toBe(`${root}/pairing/complete`);
    expect(posts(api.calls)[1].headers.get("X-Mobile-Web-CSRF")).toBe(
      active.csrfToken,
    );
    click("Settings");
    click("Sign out");
    await screen.findByRole("heading", { name: "Connect to your computer" });
    expect(posts(api.calls).map(({ path }) => path)).toEqual([
      `${root}/pairing`,
      `${root}/pairing/complete`,
      `${root}/logout`,
    ]);
    expect(
      api.calls.every(
        ({ options }) =>
          options?.redirect === "error" &&
          options?.cache === "no-store" &&
          options?.credentials === "same-origin",
      ),
    ).toBe(true);
  });

  it("reads the desktop task model, context and exact authorized default policy", async () => {
    const api = server();
    api.custom.set(`GET ${prefix}conversations/original%3Atask`, () =>
      ok({
        ...oldTask,
        accessMode: "analysis",
        model: "native / actual-model",
        contextUsage: {
          used: 512,
          window: 4096,
          estimated: false,
          estimateSource: "metadata",
        },
      }),
    );
    render(<MobileWeb />);
    await openOriginal();
    await screen.findByText("native / actual-model");
    expect(
      screen.getByRole("img", { name: "Context usage: 512 / 4,096" }),
    ).toBeTruthy();
    expect(
      document.querySelector(
        '.policy-icon[data-mode="desktop_analysis"] .lucide-shield-x',
      ),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Start a separate task" }),
    ).toBeNull();
    expect(screen.getByLabelText("Execution policy")).toHaveProperty(
      "value",
      "policy-original",
    );
    expect(posts(api.calls)).toHaveLength(0);
  });

  it("searches provider-qualified models and applies the exact Owner choice once", async () => {
    const api = server();
    const path = `${prefix}conversations/original%3Atask`;
    let chosen = false;
    api.custom.set(`GET ${path}`, () =>
      ok({
        ...oldTask,
        model: chosen ? "Second / model-a" : "First / model-a",
        canChooseModel: true,
      }),
    );
    api.custom.set(`GET ${path}/models`, () =>
      ok({
        items: [
          {
            id: "one-provider:first:model-a",
            label: "model-a",
            provider: "First",
          },
          {
            id: "one-provider:second:model-a",
            label: "model-a",
            provider: "Second",
            imageInput: true,
          },
        ],
        selectedId: chosen
          ? "one-provider:second:model-a"
          : "one-provider:first:model-a",
      }),
    );
    api.custom.set(`POST ${path}/model`, (call) => {
      chosen = true;
      return ok(
        makeReceipt(call, "setConversationModel", {
          resourceRef: { type: "conversation", id: oldTask.id },
        }),
        202,
      );
    });
    render(<MobileWeb />);
    await openOriginal();
    click(/Choose model.*First/);
    await screen.findByText("First", { exact: true });
    change("Search models", "Second");
    expect(screen.queryByText("First", { exact: true })).toBeNull();
    // DOM engines differ on whitespace before the inline Vision badge.
    click(/^model-a\s*Vision$/);
    await screen.findByRole("button", { name: /Choose model.*Second/ });
    expect(screen.queryByText("Change model", { exact: true })).toBeNull();
    expect(screen.queryByText("Recent actions in this tab")).toBeNull();
    const sent = posts(api.calls);
    expect(sent).toHaveLength(1);
    expect(sent[0].path).toBe(`${path}/model`);
    expectMutation(
      sent[0],
      { modelId: "one-provider:second:model-a" },
      oldTask.revision,
    );
  });

  it("changes only the explicitly selected policy and reads back the Owner mode", async () => {
    const api = server();
    const path = `${prefix}conversations/original%3Atask`;
    let applied = false;
    api.custom.set(`GET ${path}`, () =>
      ok({
        ...oldTask,
        accessMode: applied ? "analysis" : "auto",
        accessModePolicyIds: ["policy-original"],
        revision: applied ? "8" : oldTask.revision,
      }),
    );
    api.custom.set(`POST ${path}/access-mode`, (call) => {
      applied = true;
      return ok(
        makeReceipt(call, "setConversationAccessMode", {
          resourceRef: { type: "conversation", id: oldTask.id },
          resultRef: { conversationId: oldTask.id },
        }),
        202,
      );
    });
    render(<MobileWeb />);
    await openOriginal();
    expect(screen.getByLabelText("Execution policy")).toHaveProperty(
      "value",
      "",
    );
    expect(posts(api.calls)).toHaveLength(0);
    change("Execution policy", "policy-original");
    await waitFor(() =>
      expect(screen.getByLabelText("Execution policy")).toHaveProperty(
        "value",
        "policy-original",
      ),
    );
    const sent = posts(api.calls);
    expect(sent).toHaveLength(1);
    expect(sent[0].path).toBe(`${path}/access-mode`);
    expectMutation(
      sent[0],
      { executionPolicyId: "policy-original" },
      oldTask.revision,
    );
  });

  it("reopens an authorized computer without pairing and continues the exact original revision and policy", async () => {
    const api = server();
    const path = `${prefix}conversations/original%3Atask/turns`;
    api.custom.set(`POST ${path}`, (call) =>
      ok(
        makeReceipt(call, "createTurn", {
          resultRef: { conversationId: oldTask.id },
        }),
        202,
      ),
    );
    render(<MobileWeb invitation="unused-invitation" />);
    await openOriginal();
    expect(screen.queryByText("Internal message")).toBeNull();
    expect(screen.queryByRole("option", { name: "Autonomous" })).toBeNull();
    change("Execution policy", "policy-original");
    change("Message", "Continue this one");
    click("Send to original task");
    await screen.findByText(/Applied by the computer/);
    expect(posts(api.calls)).toHaveLength(1);
    const call = posts(api.calls)[0];
    expect(call.path).toBe(path);
    expectMutation(
      call,
      {
        text: "Continue this one",
        executionPolicyId: "policy-original",
        projectId: "project-1",
        clientMessageId: call.headers.get("Idempotency-Key"),
      },
      oldTask.revision,
    );
  });

  it.each([false, true])(
    "sends separate create and turn keys from one click (receipt revision: %s)",
    async (feature) => {
      const api = server(active, feature ? ["web-created-revision"] : []);
      let attemptedPrematureDetail = false;
      if (feature)
        api.custom.set(`GET ${prefix}conversations/new-task`, () => {
          if (posts(api.calls).length < 2) {
            attemptedPrematureDetail = true;
            return new Response(null, { status: 503 });
          }
          return ok(newTask);
        });
      api.custom.set(`POST ${prefix}conversations`, (call) =>
        ok(
          makeReceipt(call, "createConversation", {
            resourceRef: { type: "conversation", id: newTask.id },
            ...(feature && {
              resultRef: {
                conversationId: newTask.id,
                conversationRevision: "1",
              },
            }),
          }),
        ),
      );
      api.custom.set(`POST ${prefix}conversations/new-task/turns`, (call) =>
        ok(
          makeReceipt(call, "createTurn", {
            resultRef: { conversationId: newTask.id },
          }),
        ),
      );
      render(<MobileWeb />);
      await selectComputer();
      click("New task");
      await screen.findByRole("option", { name: "Runtime 2" });
      change("Runtime", "runtime-2");
      change("Message", "A new message");
      click("Send new task");
      await waitFor(() => expect(posts(api.calls)).toHaveLength(2));
      const [create, turn] = posts(api.calls);
      expect(create.body).toMatchObject({
        title: "A new message",
        runtimeId: "runtime-2",
      });
      expect(create.query.get("initialRevision")).toBe(feature ? "true" : null);
      expect(attemptedPrematureDetail).toBe(false);
      expect(turn.body).toMatchObject({
        text: "A new message",
        executionPolicyId: "policy-separate",
      });
      expect(turn.headers.get("if-match")).toBe(
        `"${feature ? "1" : newTask.revision}"`,
      );
      expect(turn.headers.get("Idempotency-Key")).not.toEqual(
        create.headers.get("Idempotency-Key"),
      );
      await screen.findByRole("heading", { name: "Separate task" });
    },
  );

  it("renders assistant markdown and keeps raw HTML and external image requests inert", async () => {
    const api = server();
    api.custom.set(`GET ${prefix}conversations/original%3Atask/messages`, () =>
      ok({
        ...data.MessagePage,
        items: [
          {
            ...data.MessagePage.items[0],
            conversationId: oldTask.id,
            kind: "assistant",
            visibleToUser: true,
            content:
              "### Results\n\n**bold**\n\n| A | B |\n| --- | --- |\n| Foo | Bar |\n\n<img src='https://external.invalid/raw'>\n\n![alt label](https://external.invalid/probe)",
          },
        ],
      }),
    );
    render(<MobileWeb />);
    await selectComputer();
    fireEvent.click(
      await screen.findByRole("button", { name: /Original task/ }),
    );
    expect(
      await screen.findByRole("heading", { name: "Results" }),
    ).toBeTruthy();
    expect(screen.getByText("bold").tagName).toBe("STRONG");
    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.getByText("alt label").tagName).toBe("SPAN");
    expect(document.querySelector(".message-markdown img")).toBeNull();
  });

  it("reconciles a lost create and lost first-turn reply separately, without resending or changing tasks", async () => {
    const local = vi.fn();
    const session = vi.fn();
    vi.stubGlobal("localStorage", { setItem: local });
    vi.stubGlobal("sessionStorage", { setItem: session });
    const api = server();
    const createPath = `${prefix}conversations`;
    const turnPath = `${prefix}conversations/new-task/turns`;
    let createReceipt: Receipt;
    let firstReceipt: Receipt;
    api.custom.set(`POST ${createPath}`, async (call) => {
      createReceipt = makeReceipt(call, "createConversation", {
        resourceRef: { type: "conversation", id: newTask.id },
      });
      throw new TypeError("lost response");
    });
    api.custom.set(`POST ${turnPath}`, async (call) => {
      firstReceipt = makeReceipt(call, "createTurn", {
        resultRef: { conversationId: newTask.id },
      });
      throw new TypeError("lost response");
    });
    render(<MobileWeb />);
    await selectComputer();
    await screen.findByRole("button", { name: /Original task/ });
    click("New task");
    expect(screen.queryByLabelText("Task title")).toBeNull();
    await screen.findByRole("option", { name: "Runtime 2" });
    change("Runtime", "runtime-2");
    change("Execution policy", "policy-separate");
    change("Message", "First message content");
    click("Send new task");
    await screen.findByText(/Still checking/);
    expect(
      (
        screen.getByRole("button", {
          name: "Send new task",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    const create = posts(api.calls)[0];
    const createKey = expectMutation(create, {
      title: "First message content",
      runtimeId: "runtime-2",
      projectId: null,
      executionPolicyId: "policy-separate",
    });
    await waitFor(() =>
      expect(
        api.calls.some(
          ({ query }) => query.get("clientMutationId") === createKey,
        ),
      ).toBe(true),
    );
    api.receipts.set(createKey!, createReceipt!);
    expect(screen.queryByRole("button", { name: "Check receipt" })).toBeNull();
    fireEvent(window, new Event("online"));
    await screen.findByRole("heading", { name: "Separate task" });
    expect(
      screen.getByRole("button", { name: "Tasks" }).closest("header"),
    ).not.toBeNull();
    expect(
      screen.queryByRole("button", { name: /Select computer ·/ }),
    ).toBeNull();
    expect(posts(api.calls)).toHaveLength(1);
    expect(
      (screen.getByLabelText("Message") as HTMLTextAreaElement).value,
    ).toBe("First message content");
    click("Send first message");
    await screen.findByText(/Still checking/);
    const turn = posts(api.calls)[1];
    const turnKey = expectMutation(
      turn,
      {
        text: "First message content",
        projectId: null,
        executionPolicyId: "policy-separate",
        clientMessageId: turn.headers.get("Idempotency-Key"),
      },
      newTask.revision,
    );
    expect(turnKey).not.toBe(createKey);
    await waitFor(() =>
      expect(
        api.calls.some(
          ({ query }) => query.get("clientMutationId") === turnKey,
        ),
      ).toBe(true),
    );
    api.receipts.set(turnKey!, firstReceipt!);
    expect(screen.queryByRole("button", { name: "Check receipt" })).toBeNull();
    fireEvent(window, new Event("online"));
    await screen.findByText(/Applied by the computer/);
    expect(posts(api.calls).map(({ path }) => path)).toEqual([
      createPath,
      turnPath,
    ]);
    expect(screen.queryByText("Recent actions in this tab")).toBeNull();
    expect(local).not.toHaveBeenCalled();
    expect(session).not.toHaveBeenCalled();
  });

  it("recovers only the same browser's pending receipt after a page reload, without storing the message or resending", async () => {
    const receiptScope = "fee00000-4b24-4128-9423-5865ad0a7019";
    const api = server({ ...active, receiptScope });
    let receipt: Receipt;
    api.custom.set(
      `POST ${prefix}conversations/original%3Atask/turns`,
      async (call) => {
        receipt = makeReceipt(call, "createTurn", {
          resultRef: { conversationId: oldTask.id },
        });
        throw new TypeError("lost response");
      },
    );
    const first = render(<MobileWeb />);
    await openOriginal();
    await screen.findByRole("option", { name: "Read-only" });
    change("Execution policy", "policy-original");
    change("Message", "Never persist this draft");
    click("Send to original task");
    await screen.findByText(/Still checking/);
    const key = posts(api.calls)[0].headers.get("X-Client-Mutation-Id")!;
    const storage = "agents-one.mobile-web.pending.v1";
    expect(sessionStorage.getItem(storage)).toContain(key);
    expect(sessionStorage.getItem(storage)).not.toContain(
      "Never persist this draft",
    );
    expect(sessionStorage.getItem(storage)).not.toContain(active.csrfToken);
    first.unmount();

    const count = api.calls.length;
    api.setSession({
      ...active,
      receiptScope: "ffe00000-4b24-4128-9423-5865ad0a7019",
    });
    const other = render(<MobileWeb />);
    await selectComputer();
    await screen.findByRole("button", { name: /Original task/ });
    expect(
      api.calls
        .slice(count)
        .some(({ query }) => query.get("clientMutationId") === key),
    ).toBe(false);
    other.unmount();

    api.setSession({ ...active, receiptScope });
    api.receipts.set(key, receipt!);
    render(<MobileWeb />);
    await screen.findByText(/Applied by the computer/);
    expect(posts(api.calls)).toHaveLength(1);
    expect(
      api.calls
        .slice(count)
        .some(({ query }) => query.get("clientMutationId") === key),
    ).toBe(true);
    expect(sessionStorage.getItem(storage)).toBeNull();
  });

  it("stops only the advertised supported active run and distinguishes a stop receipt from its outcome", async () => {
    const api = server();
    api.setTask({
      ...oldTask,
      activeRunIds: ["active-run"],
      activity: "active",
    });
    const path = `${prefix}runs/active-run/cancel`;
    api.custom.set(`POST ${path}`, (call) =>
      ok(
        makeReceipt(call, "cancelRun", {
          resourceRef: { type: "run", id: "active-run" },
        }),
        202,
      ),
    );
    render(<MobileWeb />);
    await openOriginal();
    fireEvent.click(await screen.findByRole("button", { name: "Stop run" }));
    await screen.findByText(/Applied by the computer/);
    expect(screen.queryByText("running", { exact: true })).toBeNull();
    expect(
      screen.getByText("Task running", {
        selector: ".chat-task-execution-label",
      }),
    ).toBeTruthy();
    expect(posts(api.calls)).toHaveLength(1);
    expect(posts(api.calls)[0].path).toBe(path);
    expectMutation(posts(api.calls)[0], {});
    api.setTask({ ...oldTask, activeRunIds: [], activity: "idle" });
    api.custom.set(`GET ${prefix}runs/active-run`, () =>
      ok({
        ...data.Run,
        runId: "active-run",
        conversationId: oldTask.id,
        runtimeId: oldTask.runtimeId,
        status: "cancelled",
        artifacts: [],
        allowedActions: ["read"],
      }),
    );
    click("Refresh task");
    await screen.findByText("cancelled");
    expect(screen.queryByRole("button", { name: "Stop run" })).toBeNull();
    expect(screen.queryByRole("timer")).toBeNull();
    expect(document.querySelector(".chat-task-execution")).toBeNull();
  });

  it("does not offer writes to a read-only browser and clears the workspace when authorization expires", async () => {
    const api = server({ ...active, scopes: ["conversation:read"] });
    render(<MobileWeb />);
    await openOriginal();
    expect(
      screen.queryByRole("form", { name: "Continue original task" }),
    ).toBeNull();
    expect(screen.getByText(/original task is read-only/)).toBeTruthy();
    api.setSession({ state: "expired" });
    click("Refresh task");
    await screen.findByText(/session or invitation expired/);
    expect(screen.queryByText("Old message")).toBeNull();
    expect(posts(api.calls)).toHaveLength(0);
  });

  it("does not accept a receipt for a different task, even under the original key", async () => {
    const api = server();
    const path = `${prefix}conversations/original%3Atask/turns`;
    api.custom.set(`POST ${path}`, (call) =>
      ok(
        makeReceipt(call, "createTurn", {
          resultRef: { conversationId: newTask.id },
        }),
        202,
      ),
    );
    render(<MobileWeb />);
    await openOriginal();
    change("Execution policy", "policy-original");
    change("Message", "Stay on this task");
    click("Send to original task");
    await screen.findByText(/Still checking/);
    expect(screen.getByRole("heading", { name: "Original task" })).toBeTruthy();
    expect(
      (screen.getByLabelText("Message") as HTMLTextAreaElement).value,
    ).toBe("Stay on this task");
    expect(posts(api.calls)).toHaveLength(1);
  });

  it("refuses to dispatch a prepared original turn after its Owner data epoch changes", async () => {
    const api = server();
    render(<MobileWeb />);
    await openOriginal();
    change("Execution policy", "policy-original");
    change("Message", "Don't retarget me");
    api.setEpoch("epoch-2");
    click("Send to original task");
    await screen.findByText(/connection changed/);
    expect(screen.queryByText("Old message")).toBeNull();
    expect(posts(api.calls)).toHaveLength(0);
  });

  it("localizes the separate settings, picker, project groups and original-task composer", async () => {
    const api = server({ ...active, owner: { ...owner, platform: "windows" } });
    api.custom.set(`GET ${prefix}conversations`, () =>
      ok(page([oldTask, newTask])),
    );
    render(<MobileWeb />);
    const wordmark = await screen.findByRole("img", { name: "Agents One" });
    const lightWordmark = wordmark.getAttribute("src");
    await screen.findByText("Windows");
    click("Settings");
    change("Language", "zh-CN");
    expect(screen.getByRole("heading", { name: "设置" })).toBeTruthy();
    change("外观", "dark");
    expect(document.documentElement.lang).toBe("zh-CN");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(screen.getByText("已授权")).toBeTruthy();
    click(/当前电脑/);
    await screen.findByRole("heading", { name: "选择电脑" });
    expect(
      screen.getByRole("img", { name: "Agents One" }).getAttribute("src"),
    ).not.toBe(lightWordmark);
    await selectComputer();
    const original = await screen.findByRole("button", {
      name: /Original task/,
    });
    const project = await screen.findByText("Existing project", {
      selector: "summary",
    });
    const ungrouped = await screen.findByText("未分组", {
      selector: "summary",
    });
    expect((project.parentElement as HTMLDetailsElement).open).toBe(false);
    expect((ungrouped.parentElement as HTMLDetailsElement).open).toBe(false);
    fireEvent.click(project);
    fireEvent.click(ungrouped);
    expect(
      within(project.parentElement!).getByRole("button", {
        name: /Original task/,
      }),
    ).toBe(original);
    expect(
      within(ungrouped.parentElement!).getByRole("button", {
        name: /Separate task/,
      }),
    ).toBeTruthy();
    fireEvent.click(original);
    await screen.findByRole("form", { name: "继续原任务" });
    fireEvent.change(screen.getByRole("textbox", { name: "消息" }), {
      target: { value: "继续🙂理" },
    });
    expect(
      screen
        .getByRole("textbox", { name: "消息" })
        .getAttribute("aria-invalid"),
    ).toBe("false");
    expect(screen.queryByText("4 / 30,000")).toBeNull();
    expect(screen.queryByRole("img", { name: /上下文用量/ })).toBeNull();
    expect(posts(api.calls)).toHaveLength(0);
  });

  it.each([
    ["available", "runtime-1"],
    ["mismatched", "runtime-other"],
    ["old service", null],
  ])(
    "uses a validated same-origin Runtime avatar or the same identity fallback (%s)",
    async (_, responseRuntime) => {
      const api = server();
      const avatar = data.RuntimeAvatar;
      const route = `${prefix}runtimes/runtime-1/avatars/${avatar.id}`;
      api.custom.set(`GET ${prefix}runtimes`, () =>
        ok(
          page([
            {
              ...data.Runtime,
              id: "runtime-1",
              name: "Actual agent",
              color: "#47258b",
              avatar: avatar.id,
              model: "Runtime model",
              allowedActions: ["read", "advance"],
            },
          ]),
        ),
      );
      api.custom.set(`GET ${prefix}conversations/original%3Atask`, () =>
        ok({ ...oldTask, model: "Conversation model" }),
      );
      api.custom.set(
        `GET ${prefix}conversations/original%3Atask/messages`,
        () =>
          ok({
            ...data.MessagePage,
            items: [
              {
                ...data.Message,
                id: "reply-1",
                conversationId: oldTask.id,
                runtimeId: "runtime-1",
                kind: "assistant",
                visibleToUser: true,
                content: "Actual reply",
              },
            ],
          }),
      );
      api.custom.set(`GET ${route}`, () =>
        responseRuntime
          ? ok({ ...avatar, runtimeId: responseRuntime })
          : denied("resource_not_found", 404),
      );
      render(<MobileWeb />);
      expect(await screen.findByText("System unknown")).toBeTruthy();
      await selectComputer();
      fireEvent.click(
        await screen.findByRole("button", { name: /Original task/ }),
      );
      await screen.findByText("Actual reply");
      await screen.findByText("Conversation model");
      expect(screen.queryByText("Runtime model")).toBeNull();
      await waitFor(() =>
        expect(api.calls.filter(({ path }) => path === route)).toHaveLength(1),
      );
      const identities = Array.from(
        document.querySelectorAll(".runtime-identity"),
      );
      expect(identities).toHaveLength(1);
      expect(
        identities.every((identity) =>
          identity.textContent?.includes("Actual agent"),
        ),
      ).toBe(true);
      if (responseRuntime === "runtime-1") {
        await waitFor(() =>
          expect(document.querySelectorAll(".runtime-avatar img")).toHaveLength(
            1,
          ),
        );
        expect(
          identities.map((identity) =>
            identity.querySelector("img")?.getAttribute("src"),
          ),
        ).toEqual([`data:${avatar.mime};base64,${avatar.base64}`]);
        fireEvent.error(identities[0].querySelector("img")!);
        expect(
          identities[0].querySelector(".profile-avatar-letter")?.textContent,
        ).toBe("A");
      } else {
        expect(
          identities.map(
            (identity) =>
              identity.querySelector(".profile-avatar-letter")?.textContent,
          ),
        ).toEqual(["A"]);
      }
      expect(
        api.calls.find(({ path }) => path === route)?.options,
      ).toMatchObject({
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
      });
    },
  );

  it("uses the real Run start time and waits for fresh status after reconnecting", async () => {
    const startedAt = new Date(Date.now() - 91_000).toISOString();
    const api = server();
    api.setTask({
      ...oldTask,
      activeRunIds: ["active-run"],
      activity: "active",
    });
    api.custom.set(`GET ${prefix}runs/active-run`, () =>
      ok({
        ...data.Run,
        runId: "active-run",
        conversationId: oldTask.id,
        runtimeId: oldTask.runtimeId,
        status: "running",
        startedAt,
        artifacts: [],
        activity: [
          {
            eventId: "activity-1",
            type: "tool_call",
            toolName: "Search",
            summary: "Tool call",
            createdAt: startedAt,
          },
        ],
        allowedActions: ["read", "cancel"],
      }),
    );
    render(<MobileWeb />);
    await openOriginal();
    expect((await screen.findByRole("timer")).textContent).toMatch(
      /^1:3[1-9]$/,
    );
    expect(screen.getByText("Tool calls 1")).toBeTruthy();
    expect(screen.queryByText(/Search · Tool call/)).toBeNull();
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    fireEvent(window, new Event("offline"));
    expect(screen.queryByRole("timer")).toBeNull();
    expect(
      screen.getByText("Waiting for the connection to recover…"),
    ).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Stop run" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    let resume!: (response: Response) => void;
    const waiting = new Promise<Response>((resolve) => {
      resume = resolve;
    });
    api.custom.set(`GET ${prefix}conversations/original%3Atask`, () => waiting);
    api.custom.set(`GET ${prefix}runs/active-run`, () =>
      ok({
        ...data.Run,
        runId: "active-run",
        conversationId: oldTask.id,
        runtimeId: oldTask.runtimeId,
        status: "cancelled",
        startedAt,
        artifacts: [],
        allowedActions: ["read"],
      }),
    );
    online.mockReturnValue(true);
    fireEvent(window, new Event("online"));
    expect(screen.queryByRole("timer")).toBeNull();
    expect(
      screen.getByText("Waiting for the connection to recover…"),
    ).toBeTruthy();
    resume(ok(oldTask));
    await screen.findByText("cancelled");
    expect(screen.queryByRole("timer")).toBeNull();
    expect(posts(api.calls)).toHaveLength(0);
  });
});
