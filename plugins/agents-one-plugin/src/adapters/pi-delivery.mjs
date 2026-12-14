const deliveryUrl = process.env.AGENTS_ONE_DELIVERY_BRIDGE_URL;
const deliveryToken = process.env.AGENTS_ONE_DELIVERY_BRIDGE_TOKEN;

async function deliverFile(path, label, summary) {
  if (!deliveryUrl || !deliveryToken)
    throw new Error("Delivery bridge is not configured for this run.");
  const response = await fetch(`${deliveryUrl}/deliver`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-agents-one-delivery-token": deliveryToken,
    },
    body: JSON.stringify({ path, label, summary }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(
      typeof body?.error === "string" ? body.error : "File delivery failed.",
    );
  return body;
}

/**
 * Delivery-only extension for Pi runs without an Office Grant (including
 * full-access mode, which deliberately has no restricted workspace policy).
 * It adds one tool and never widens file or process authority.
 */
export default function deliveryExtension(pi) {
  pi.registerTool({
    name: "deliver_file",
    label: "deliver_file",
    description:
      "Send a file back to the user's Agents One chat as an attachment card. Pass an absolute path on this execution host.",
    promptSnippet: "Send a file to the user's chat as a card",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Absolute path of the file on this execution host.",
        },
        label: {
          type: "string",
          description: "Optional display filename shown on the card.",
        },
        summary: {
          type: "string",
          description: "Optional one-line note attached to the delivery.",
        },
      },
      required: ["path"],
      additionalProperties: false,
    },
    async execute(_toolCallId, input) {
      const receipt = await deliverFile(
        input.path,
        typeof input.label === "string" ? input.label : undefined,
        typeof input.summary === "string" ? input.summary : undefined,
      );
      return {
        content: [
          {
            type: "text",
            text: `已回传 ${receipt.name || receipt.path || input.path}（${receipt.size ?? "?"} 字节，SHA-256 ${receipt.sha256 || "未提供"}）。对话窗口已生成文件卡片。`,
          },
        ],
      };
    },
  });
}
