import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QRCodeSVG } from "qrcode.react";
import { afterEach, describe, expect, it, vi } from "vitest";
import MobileConnectionPane from "./MobileConnectionPane";
import type {
  MobileConnectionCommand,
  MobileConnectionResult,
} from "../../../../shared/mobile-connection";
vi.mock("./MobileExecutionPolicies", () => ({
  default: () => {
    throw Error("Connection settings must not load execution approval UI");
  },
}));
vi.mock("./MobileWriteRecovery", () => ({ default: () => null }));

vi.mock("../useI18n", () => ({
  useI18n: () => ({ t: (key: string) => key.replace("settings.mobile.", "") }),
}));
const connected: MobileConnectionResult = {
  status: {
    configured: true,
    endpoint: "https://connect.example",
    enabled: true,
    taskChannelReady: false,
    owner: { ownerId: "o", spaceId: "s", label: "Desktop", online: false },
    allowedScopes: [
      "conversation:read",
      "schedule:read",
      "conversation:create",
      "conversation:advance",
      "conversation:manage",
      "schedule:manage",
      "schedule:trigger",
      "schedule:cancel",
      "artifact:read",
    ],
    devices: [],
    claims: [
      {
        id: "claim-1",
        deviceLabel: "Phone",
        verificationPhrase: "same phrase",
        expiresAt: "2099-01-01T00:00:00Z",
        state: "pending",
      },
    ],
  },
};
const webRemoteUrl = "https://connect.example/mobile-web/";
const webStatus = {
  ...connected.status,
  claims: [],
  webRemoteUrl,
  webInvitationVersion: 1 as const,
};
const sampleInvitation = {
  invitation: "synthetic+invite/#=",
  expiresAt: "2099-01-01T00:00:00Z",
  endpoint: "https://connect.example",
};
function openAndroid(): HTMLElement {
  const entry = screen.getByText("androidTitle").closest("summary")!;
  fireEvent.click(entry);
  return entry.parentElement!;
}
const clipboardDescriptor = Object.getOwnPropertyDescriptor(
  navigator,
  "clipboard",
);
function mockClipboard(): ReturnType<typeof vi.fn> {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  return writeText;
}
afterEach(() => {
  vi.restoreAllMocks();
  if (clipboardDescriptor)
    Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
  else Reflect.deleteProperty(navigator, "clipboard");
  vi.useRealTimers();
});
describe("phone connection settings", () => {
  it("starts with a folded list containing only authorized devices", async () => {
    const device = {
      revoked: false,
      expiresAt: "2099-01-01T00:00:00Z",
      lastSeenAt: "2026-01-01T00:00:00Z",
      scopes: ["conversation:read"],
    };
    const manage = vi.fn().mockResolvedValue({
      status: {
        ...webStatus,
        devices: [
          { ...device, deviceId: "active", deviceLabel: "Active phone" },
          {
            ...device,
            deviceId: "revoked",
            deviceLabel: "Revoked phone",
            revoked: true,
          },
          {
            ...device,
            deviceId: "expired",
            deviceLabel: "Expired phone",
            expiresAt: "2020-01-01T00:00:00Z",
          },
        ],
      },
    });
    Object.assign(window, { agentsOneAPI: { manageMobileConnection: manage } });
    render(<MobileConnectionPane profile="default" />);
    const summary = await screen.findByText("devices");
    expect(summary.parentElement).not.toHaveAttribute("open");
    fireEvent.click(summary);
    expect(screen.getByText("Active phone")).toBeVisible();
    expect(screen.queryByText("Revoked phone")).toBeNull();
    expect(screen.queryByText("Expired phone")).toBeNull();
  });

  it("keeps invitation available during background polling and ignores its stale response after an action", async () => {
    vi.useFakeTimers();
    try {
      let finishPoll!: (result: MobileConnectionResult) => void;
      const manage = vi
        .fn()
        .mockResolvedValueOnce(connected)
        .mockImplementationOnce(
          () =>
            new Promise<MobileConnectionResult>((resolve) => {
              finishPoll = resolve;
            }),
        )
        .mockResolvedValue(connected);
      Object.assign(window, {
        agentsOneAPI: { manageMobileConnection: manage },
      });
      render(<MobileConnectionPane profile="a" />);
      await act(async () => {});
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      openAndroid();
      const invite = screen.getByRole("button", { name: "invite" });
      expect(invite).toBeEnabled();
      fireEvent.click(invite);
      await act(async () => {});
      expect(manage).toHaveBeenCalledWith("a", { action: "invite" });
      await act(async () =>
        finishPoll({
          ...connected,
          status: { ...connected.status, enabled: false },
        }),
      );
      expect(invite).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });
  it("removes a browser from paired devices at its recorded expiry", async () => {
    vi.useFakeTimers();
    const lastSeenAt = new Date().toISOString();
    const manage = vi.fn().mockResolvedValue({
      status: {
        ...connected.status,
        devices: [
          {
            deviceId: "web-test",
            deviceLabel: "Browser nearing expiry",
            expiresAt: new Date(Date.now() + 800).toISOString(),
            lastSeenAt,
            revoked: false,
            scopes: ["conversation:read"],
          },
        ],
      },
    });
    Object.assign(window, { agentsOneAPI: { manageMobileConnection: manage } });
    render(<MobileConnectionPane />);
    await act(async () => {});
    const summary = screen.getByText("devices");
    fireEvent.click(summary);
    expect(screen.getByText("Browser nearing expiry")).toBeVisible();
    await act(async () => vi.advanceTimersByTimeAsync(800));
    expect(screen.queryByText("Browser nearing expiry")).toBeNull();
    expect(manage).toHaveBeenCalledExactlyOnceWith(undefined, {
      action: "status",
    });
  });
  it("uses the same locally rendered QR and copied Web URL and can generate a fresh invite", async () => {
    const writeText = mockClipboard();
    let invitations = 0;
    const manage = vi.fn(
      async (_profile: string, command: MobileConnectionCommand) => ({
        status: webStatus,
        ...(command.action === "inviteWeb"
          ? {
              invitation:
                ++invitations === 1
                  ? sampleInvitation
                  : {
                      ...sampleInvitation,
                      invitation: "synthetic-fresh-invite",
                    },
            }
          : {}),
      }),
    );
    Object.assign(window, { agentsOneAPI: { manageMobileConnection: manage } });
    render(<MobileConnectionPane profile="a" />);
    const copy = await screen.findByRole("button", { name: "webCopy" });
    expect(screen.queryByText("owner:", { exact: false })).toBeNull();
    expect(screen.queryByText("webBadge")).toBeNull();
    expect(screen.queryByRole("region", { name: "pending" })).toBeNull();
    expect(screen.getByText("ready")).toBeVisible();
    expect(screen.getByText("taskPending")).toBeVisible();
    expect(manage).toHaveBeenCalledWith("a", { action: "inviteWeb" });
    const qr = screen.getByRole("img", { name: "webQrLabel" });
    const expectedUrl = `${webRemoteUrl}#invite=synthetic%2Binvite%2F%23%3D`;
    const expected = render(
      <QRCodeSVG value={expectedUrl} level="M" marginSize={4} />,
    );
    expect(qr.querySelectorAll("path")[1]?.getAttribute("d")).toBeTruthy();
    expect(qr.querySelectorAll("path")[1]?.getAttribute("d")).toBe(
      expected.container.querySelectorAll("path")[1]?.getAttribute("d"),
    );
    const web = screen.getByRole("region", { name: "webTitle" });
    expect(within(web).queryByText(/expiry/)).toBeNull();
    expect(web.querySelector("time")).toBeNull();
    expect(screen.queryByRole("region", { name: "pending" })).toBeNull();
    fireEvent.click(copy);
    await screen.findByText("copied");
    expect(writeText).toHaveBeenCalledExactlyOnceWith(expectedUrl);
    const oldQR = qr.querySelectorAll("path")[1]?.getAttribute("d");
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "webRegenerate" })),
    );
    expect(qr.querySelectorAll("path")[1]?.getAttribute("d")).not.toBe(oldQR);
    fireEvent.click(copy);
    await screen.findByText("copied");
    expect(writeText).toHaveBeenLastCalledWith(
      `${webRemoteUrl}#invite=synthetic-fresh-invite`,
    );
  });
  it("keeps the native Android entry and raw invitation on an older service", async () => {
    const writeText = mockClipboard();
    const manage = vi.fn(
      async (_profile: string, command: MobileConnectionCommand) => ({
        status: { ...connected.status, webRemoteUrl },
        ...(command.action === "invite"
          ? { invitation: sampleInvitation }
          : {}),
      }),
    );
    Object.assign(window, { agentsOneAPI: { manageMobileConnection: manage } });
    render(<MobileConnectionPane />);
    const web = await screen.findByRole("region", { name: "webTitle" });
    expect(await within(web).findByText("webUnsupported")).toBeVisible();
    expect(within(web).queryByRole("button")).toBeNull();
    expect(manage).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("region", { name: "pending" })).toHaveTextContent(
      "Phone",
    );
    const android = openAndroid();
    expect(android).toHaveAttribute("open");
    expect(
      web.compareDocumentPosition(android) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(within(android).getByRole("button", { name: "invite" }));
    expect(
      await within(android).findByText(sampleInvitation.invitation),
    ).toBeVisible();
    expect(within(android).getByText(/expiry:/)).toBeVisible();
    expect(manage).toHaveBeenLastCalledWith(undefined, { action: "invite" });
    fireEvent.click(within(android).getByRole("button", { name: "copy" }));
    await within(android).findByRole("button", { name: "copied" });
    expect(writeText).toHaveBeenCalledExactlyOnceWith(
      sampleInvitation.invitation,
    );
    expect(screen.queryByRole("img", { name: "webQrLabel" })).toBeNull();
  });
  it("rotates the Web QR at expiry before the next status poll", async () => {
    vi.useFakeTimers();
    const expiresAt = new Date(Date.now() + 650).toISOString();
    let mints = 0;
    const manage = vi.fn(
      async (_profile: string, command: MobileConnectionCommand) => ({
        status: webStatus,
        ...(command.action === "inviteWeb"
          ? {
              invitation:
                ++mints === 1
                  ? { ...sampleInvitation, expiresAt }
                  : { ...sampleInvitation, invitation: "new-code" },
            }
          : {}),
      }),
    );
    Object.assign(window, { agentsOneAPI: { manageMobileConnection: manage } });
    render(<MobileConnectionPane />);
    await act(async () => {});
    const qr = screen.getByRole("img", { name: "webQrLabel" });
    const first = qr.querySelectorAll("path")[1]?.getAttribute("d");
    await act(async () => vi.advanceTimersByTimeAsync(650));
    expect(screen.getByRole("img", { name: "webQrLabel" })).toBeVisible();
    expect(
      screen
        .getByRole("img", { name: "webQrLabel" })
        .querySelectorAll("path")[1]
        ?.getAttribute("d"),
    ).not.toBe(first);
    expect(manage.mock.calls.map(([, { action }]) => action)).toEqual([
      "status",
      "inviteWeb",
      "inviteWeb",
    ]);
  });
  it.each(["capability", "status error", "rejection", "disabled", "profile"])(
    "clears a QR on %s invalidation and never restores the stale link",
    async (invalidation) => {
      vi.useFakeTimers();
      let nextStatus: MobileConnectionResult["status"] = webStatus;
      let reject = false;
      const manage = vi.fn(
        async (_profile: string, command: MobileConnectionCommand) => {
          if (reject) throw Error("service_unavailable");
          return {
            status: nextStatus,
            ...(command.action === "inviteWeb"
              ? { invitation: sampleInvitation }
              : {}),
          };
        },
      );
      Object.assign(window, {
        agentsOneAPI: { manageMobileConnection: manage },
      });
      const view = render(<MobileConnectionPane profile="a" />);
      await act(async () => {});
      expect(screen.getByRole("img", { name: "webQrLabel" })).toBeVisible();
      if (invalidation === "profile") {
        nextStatus = { ...webStatus, enabled: false };
        view.rerender(<MobileConnectionPane profile="b" />);
        await act(async () => {});
        expect(manage).toHaveBeenCalledWith("b", { action: "status" });
      } else {
        if (invalidation === "rejection") reject = true;
        if (invalidation === "capability")
          nextStatus = { ...webStatus, webInvitationVersion: undefined };
        if (invalidation === "status error")
          nextStatus = { ...webStatus, connectionError: "service_unavailable" };
        if (invalidation === "disabled")
          nextStatus = { ...webStatus, enabled: false };
        await act(async () => vi.advanceTimersByTimeAsync(5000));
      }
      expect(screen.queryByRole("img", { name: "webQrLabel" })).toBeNull();
      expect(screen.queryByRole("button", { name: "webCopy" })).toBeNull();
      reject = false;
      nextStatus = webStatus;
      await act(async () => vi.advanceTimersByTimeAsync(5000));
      expect(screen.getByRole("img", { name: "webQrLabel" })).toBeVisible();
    },
  );
  it("requires phrase confirmation before approving and sends selected grants above the QR region", async () => {
    const manage = vi.fn().mockResolvedValue(connected);
    Object.assign(window, { agentsOneAPI: { manageMobileConnection: manage } });
    render(<MobileConnectionPane profile="a" />);
    await screen.findByText("Phone");
    const pending = screen.getByRole("region", { name: "pending" });
    const web = screen.getByRole("region", { name: "webTitle" });
    expect(
      pending.compareDocumentPosition(web) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(pending).getByText(/expiry:/)).toBeVisible();
    const approve = within(pending).getByRole("button", { name: "approve" });
    expect(approve).toBeDisabled();
    fireEvent.click(screen.getByLabelText("match"));
    fireEvent.click(approve);
    await waitFor(() =>
      expect(manage).toHaveBeenCalledWith("a", {
        action: "approve",
        id: "claim-1",
        verificationPhrase: "same phrase",
        scopes: connected.status.allowedScopes,
      }),
    );
    expect(screen.getByText("taskPending")).toBeVisible();
    expect(screen.queryByRole("group", { name: "permissions" })).toBeNull();
  });
  it("shows only real pending browser requests beside the QR and requires phrase consent", async () => {
    vi.useFakeTimers();
    const appClaim = connected.status.claims![0];
    const browserClaim = {
      ...appClaim,
      id: "browser-current",
      deviceLabel: "Browser phone",
      verificationPhrase: "web phrase",
      channel: "web" as const,
      expiresAt: new Date(Date.now() + 5500).toISOString(),
    };
    const pending = {
      ...webStatus,
      claims: [
        appClaim,
        browserClaim,
        {
          ...browserClaim,
          id: "browser-approved",
          deviceLabel: "Approved browser",
          state: "approved",
        },
        {
          ...browserClaim,
          id: "browser-expired",
          deviceLabel: "Expired browser",
          expiresAt: new Date(Date.now() - 1).toISOString(),
        },
      ],
    };
    const manage = vi
      .fn()
      .mockResolvedValueOnce({ status: webStatus })
      .mockResolvedValueOnce({
        status: webStatus,
        invitation: sampleInvitation,
      })
      .mockResolvedValue({ status: pending });
    Object.assign(window, { agentsOneAPI: { manageMobileConnection: manage } });
    render(<MobileConnectionPane profile="a" />);
    await act(async () => {});
    const web = screen.getByRole("region", { name: "webTitle" });
    expect(within(web).getByRole("img", { name: "webQrLabel" })).toBeVisible();
    expect(
      within(web).queryByRole("region", { name: "webPending" }),
    ).toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    const browser = within(web).getByRole("region", { name: "webPending" });
    expect(within(web).queryByRole("img", { name: "webQrLabel" })).toBeNull();
    expect(within(browser).getByText(browserClaim.deviceLabel)).toBeVisible();
    expect(
      within(browser).getByText(browserClaim.verificationPhrase),
    ).toBeVisible();
    expect(within(web).queryByText(/expiry:/)).toBeNull();
    expect(screen.queryByText("Approved browser")).toBeNull();
    expect(screen.queryByText("Expired browser")).toBeNull();
    const native = screen.getByRole("region", { name: "pending" });
    expect(within(native).getByText(appClaim.deviceLabel)).toBeVisible();
    expect(within(native).queryByText(browserClaim.deviceLabel)).toBeNull();
    const approve = within(browser).getByRole("button", { name: "approve" });
    expect(approve).toBeDisabled();
    fireEvent.click(within(browser).getByLabelText("match"));
    fireEvent.click(approve);
    await act(async () => {});
    expect(manage).toHaveBeenLastCalledWith("a", {
      action: "approve",
      id: browserClaim.id,
      verificationPhrase: browserClaim.verificationPhrase,
      scopes: webStatus.allowedScopes,
    });
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(
      within(web).queryByRole("region", { name: "webPending" }),
    ).toBeNull();
    expect(within(native).getByText(appClaim.deviceLabel)).toBeVisible();
  });
  it("drops an unusable replacement QR without clearing the Android invitation", async () => {
    let webInvites = 0;
    const manage = vi.fn(
      async (_profile: string, command: MobileConnectionCommand) => {
        if (command.action === "inviteWeb" && ++webInvites > 1)
          throw Error("service_unavailable");
        return {
          status: webStatus,
          ...(command.action === "invite" || command.action === "inviteWeb"
            ? { invitation: sampleInvitation }
            : {}),
        };
      },
    );
    Object.assign(window, { agentsOneAPI: { manageMobileConnection: manage } });
    render(<MobileConnectionPane />);
    await screen.findByRole("img", { name: "webQrLabel" });
    const android = openAndroid();
    fireEvent.click(within(android).getByRole("button", { name: "invite" }));
    await within(android).findByText(sampleInvitation.invitation);
    fireEvent.click(
      await screen.findByRole("button", { name: "webRegenerate" }),
    );
    expect(await screen.findByText("webInviteFailed")).toBeVisible();
    expect(screen.getByRole("button", { name: "webRetry" })).toBeVisible();
    expect(webInvites).toBe(2);
    expect(screen.queryByRole("img", { name: "webQrLabel" })).toBeNull();
    expect(
      within(android).getByText(sampleInvitation.invitation),
    ).toBeVisible();
  });
  it("displays offline configured status without exposing pairing actions", async () => {
    Object.assign(window, {
      agentsOneAPI: {
        manageMobileConnection: vi.fn().mockResolvedValue({
          status: {
            configured: true,
            endpoint: "https://connect.example",
            connectionError: "service_unavailable",
          },
        }),
      },
    });
    render(<MobileConnectionPane />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "errors.service_unavailable",
    );
    expect(screen.getByLabelText("endpoint")).toHaveValue(
      "https://connect.example",
    );
    expect(screen.queryByRole("button", { name: "invite" })).toBeNull();
  });
  it("ignores a prior profile response after profile switching", async () => {
    let complete!: (value: MobileConnectionResult) => void;
    const manage = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            complete = resolve;
          }),
      )
      .mockResolvedValue({ status: { configured: false } });
    Object.assign(window, { agentsOneAPI: { manageMobileConnection: manage } });
    const view = render(<MobileConnectionPane profile="a" />);
    view.rerender(<MobileConnectionPane profile="b" />);
    await waitFor(() =>
      expect(manage).toHaveBeenCalledWith("b", { action: "status" }),
    );
    await act(async () => complete(connected));
    expect(screen.queryByText("Phone")).toBeNull();
    expect(screen.getByLabelText("endpoint")).toHaveValue("");
  });
});
