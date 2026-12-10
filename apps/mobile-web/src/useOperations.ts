import { useEffect, useRef, useState } from "react";
import {
  codeOf,
  MobileWebError,
  type Mutation,
  type OwnerApi,
  type Receipt,
} from "./mobile-api";
import { refreshOutcome, useVisibleRefresh } from "./useVisibleRefresh";

interface Operation {
  key: string;
  action: Mutation["action"];
  target?: string;
  epoch: string;
  phase: "sending" | "unconfirmed" | "received" | "rejected";
  receipt?: Receipt;
  error?: string;
}

interface Pending {
  operation: Operation;
  applied?: (receipt: Receipt, direct: boolean) => void;
}

const pendingSlot = "agents-one.mobile-web.pending.v1";

function restoredPending(scope: string | undefined): Operation | undefined {
  if (!scope) return;
  try {
    const value = JSON.parse(sessionStorage.getItem(pendingSlot) ?? "null");
    if (
      value?.scope !== scope ||
      typeof value.key !== "string" ||
      !/^[a-f\d-]{36}$/.test(value.key) ||
      typeof value.epoch !== "string" ||
      value.epoch.length > 256 ||
      ![
        "createConversation",
        "createTurn",
        "cancelRun",
        "setConversationAccessMode",
        "setConversationModel",
      ].includes(value.action) ||
      (value.action !== "createConversation" &&
        (typeof value.target !== "string" ||
          !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(value.target)))
    )
      return;
    return {
      key: value.key,
      epoch: value.epoch,
      action: value.action,
      ...(value.action !== "createConversation" && { target: value.target }),
      phase: "unconfirmed",
    };
  } catch {
    // Storage is optional in privacy modes; the open tab still keeps the key.
  }
}

function rememberPending(
  scope: string | undefined,
  operation: Operation,
): void {
  if (!scope) return;
  try {
    const { key, epoch, action, target } = operation;
    sessionStorage.setItem(
      pendingSlot,
      JSON.stringify({ scope, key, epoch, action, target }),
    );
  } catch {
    /* Keep the pending operation in memory. */
  }
}

export function clearPendingReceipt(
  scope: string | undefined,
  key?: string,
): void {
  const current = restoredPending(scope);
  if (current && (!key || current.key === key)) {
    try {
      sessionStorage.removeItem(pendingSlot);
    } catch {
      /* Optional storage. */
    }
  }
}

function checkedReceipt(operation: Operation, receipt: Receipt): Receipt {
  const { action, key, target } = operation;
  if (
    receipt.clientMutationId !== key ||
    receipt.action !== action ||
    (operation.receipt &&
      operation.receipt.operationId !== receipt.operationId) ||
    (action === "createConversation" &&
      receipt.status === "applied" &&
      !createdConversation(receipt)) ||
    ((action === "setConversationAccessMode" ||
      action === "setConversationModel") &&
      (receipt.resourceRef?.type !== "conversation" ||
        receipt.resourceRef.id !== target)) ||
    ((action === "createTurn" ||
      action === "setConversationAccessMode" ||
      action === "setConversationModel") &&
      receipt.resultRef?.conversationId &&
      receipt.resultRef.conversationId !== target) ||
    (action === "cancelRun" &&
      ((receipt.resourceRef &&
        (receipt.resourceRef.type !== "run" ||
          receipt.resourceRef.id !== target)) ||
        (receipt.resultRef?.runId && receipt.resultRef.runId !== target)))
  ) {
    throw new MobileWebError("protocol_incompatible");
  }
  return receipt;
}

export function createdConversation(receipt: Receipt): string | undefined {
  const fromResource =
    receipt.resourceRef?.type === "conversation"
      ? receipt.resourceRef.id
      : undefined;
  const fromResult = receipt.resultRef?.conversationId;
  return fromResource && fromResult && fromResource !== fromResult
    ? undefined
    : (fromResult ?? fromResource);
}

interface Operations {
  submit: (
    mutation: Mutation,
    applied?: Pending["applied"],
    intent?: AbortSignal,
  ) => Promise<void>;
  checkReceipt: () => void;
  latest: Operation | undefined;
  completed: Operation[];
  waiting: boolean;
  blocked: boolean;
}

/** POST exactly once. The same client mutation key is the only way we look up a lost reply. */
export function useOperations(
  api: OwnerApi,
  receiptScope: string | undefined,
  epoch: string | undefined,
  connected: boolean,
  onBindingChange: () => void,
  refresh: () => void,
): Operations {
  const [latest, setLatest] = useState(() => restoredPending(receiptScope));
  const pending = useRef<Pending>(latest ? { operation: latest } : undefined);
  const [completed, setCompleted] = useState<Operation[]>([]);
  const lifetime = useRef<AbortController>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);

  function update(
    operation: Operation,
    terminal = false,
    direct = false,
  ): void {
    if (pending.current?.operation.key !== operation.key) return;
    const { applied } = pending.current;
    setLatest(operation);
    if (!terminal) {
      pending.current.operation = operation;
    } else {
      clearPendingReceipt(receiptScope, operation.key);
      setCompleted((previous) => [...previous.slice(-9), operation]);
      pending.current = undefined;
      if (operation.receipt?.status === "applied")
        applied?.(operation.receipt, direct);
      refresh();
    }
  }

  function receive(
    operation: Operation,
    incoming: Receipt,
    direct = false,
  ): void {
    const receipt = checkedReceipt(operation, incoming);
    update(
      { ...operation, phase: "received", receipt, error: undefined },
      ["applied", "rejected"].includes(receipt.status),
      direct,
    );
  }

  const waiting =
    !!latest &&
    (latest.phase === "unconfirmed" ||
      (latest.phase === "received" &&
        !["applied", "rejected"].includes(latest.receipt!.status)));
  const checkReceipt = useVisibleRefresh(
    waiting && connected,
    8_000,
    async (signal) => {
      const operation = pending.current?.operation;
      if (!operation) return;
      try {
        const { dataEpoch, ownerSpace } = await api.bootstrap(signal);
        if (signal.aborted) return;
        if (dataEpoch !== operation.epoch) {
          clearPendingReceipt(receiptScope, operation.key);
          onBindingChange();
          return;
        }
        if (!ownerSpace.online) return;
        const receipt = await api.receipt(operation.key, signal);
        if (receipt && !signal.aborted) receive(operation, receipt);
      } catch (error) {
        if (signal.aborted) return;
        if (codeOf(error) === "binding_changed") onBindingChange();
        return refreshOutcome(error);
      }
    },
  );

  async function submit(
    mutation: Mutation,
    applied?: Pending["applied"],
    intent?: AbortSignal,
  ): Promise<void> {
    const signal = lifetime.current?.signal;
    if (
      pending.current ||
      !epoch ||
      !connected ||
      !signal ||
      signal.aborted ||
      intent?.aborted ||
      document.visibilityState !== "visible"
    )
      return;
    const operation: Operation = {
      key: crypto.randomUUID(),
      action: mutation.action,
      epoch,
      phase: "sending",
      target:
        mutation.action === "createTurn" ||
        mutation.action === "setConversationAccessMode" ||
        mutation.action === "setConversationModel"
          ? mutation.conversationId
          : mutation.action === "cancelRun"
            ? mutation.runId
            : undefined,
    };
    pending.current = { operation, applied };
    setLatest(operation);
    let attempted = false;
    try {
      const snapshot = await api.bootstrap(signal);
      if (signal.aborted) return;
      if (
        intent &&
        (intent.aborted || document.visibilityState !== "visible")
      ) {
        update(
          { ...operation, phase: "rejected", error: "connection_unavailable" },
          true,
        );
        return;
      }
      if (snapshot.dataEpoch !== epoch)
        throw new MobileWebError("binding_changed");
      if (!snapshot.ownerSpace.online)
        throw new MobileWebError("owner_offline");
      // Save only the lookup key before the write; never save the request or draft.
      rememberPending(receiptScope, operation);
      attempted = true;
      receive(
        operation,
        await api.mutate(
          mutation,
          operation.key,
          snapshot.limits.maxRequestBytes,
          snapshot.protocolFeatures,
        ),
        true,
      );
    } catch (error) {
      if (signal.aborted) return;
      const code = codeOf(error);
      if (code === "binding_changed") onBindingChange();
      const knownRejection =
        !attempted ||
        code === "invalid_local_input" ||
        (error instanceof MobileWebError &&
          error.status >= 400 &&
          error.status < 500 &&
          [
            "revision_conflict",
            "run_active",
            "project_binding_conflict",
            "unverified_policy",
            "scope_denied",
            "invalid_input",
          ].includes(code));
      update(
        {
          ...operation,
          phase: knownRejection ? "rejected" : "unconfirmed",
          error: code,
        },
        knownRejection,
      );
    }
  }

  return {
    submit,
    checkReceipt,
    latest,
    completed,
    waiting,
    blocked: waiting || latest?.phase === "sending",
  };
}
