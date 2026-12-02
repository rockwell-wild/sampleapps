/**
 * Turns a chat failure into a message a visitor can act on. Pure; used by the chat panel and tests.
 * The AI SDK surfaces a non-200 response as an Error whose message is the response body.
 */

export interface ChatErrorInfo {
  message: string;
  /** Whether sending again later could work (false for disabled/not configured). */
  retryable: boolean;
  /** Disable the input entirely. */
  blocking: boolean;
}

interface Body {
  error?: { code?: string; message?: string; details?: { policy?: string; reason?: string } };
}

export function explainChatError(raw: unknown, limits = { perSession: 30 }): ChatErrorInfo {
  const text = raw instanceof Error ? raw.message : typeof raw === "string" ? raw : "";
  let body: Body | null = null;
  try {
    body = JSON.parse(text) as Body;
  } catch {
    body = null;
  }
  const code = body?.error?.code;
  const policy = body?.error?.details?.policy;

  switch (code) {
    case "rate_limited":
      if (policy === "chatSessionDay")
        return {
          message: `You have used all ${limits.perSession} assistant messages for today. Reset the demo or come back tomorrow.`,
          retryable: false,
          blocking: true,
        };
      if (policy === "chatIpDay")
        return {
          message: "This network has reached today's assistant limit. Try again tomorrow.",
          retryable: false,
          blocking: true,
        };
      return {
        message: "You are sending messages too quickly. Wait a few minutes and try again.",
        retryable: true,
        blocking: false,
      };
    case "budget_exhausted":
      return {
        message:
          body?.error?.message ??
          "The assistant has reached its daily budget. It resets at midnight UTC.",
        retryable: false,
        blocking: true,
      };
    case "chat_disabled":
      return {
        message: "The assistant is switched off right now. The rest of the demo works as usual.",
        retryable: false,
        blocking: true,
      };
    case "not_configured":
      return {
        message: "The assistant is not configured on this deployment yet.",
        retryable: false,
        blocking: true,
      };
    case "bot_detected":
      return {
        message:
          "Automated traffic is not allowed here. If you are a person, reload the page and try again.",
        retryable: true,
        blocking: false,
      };
    case "bot_check_failed":
      return {
        message: "Could not verify this request. Reload the page and try again.",
        retryable: true,
        blocking: false,
      };
    case "validation_failed":
      return {
        message: body?.error?.message ?? "That message cannot be sent.",
        retryable: true,
        blocking: false,
      };
    case "payload_too_large":
      return { message: "That message is too long.", retryable: true, blocking: false };
    case "no_session":
      return {
        message: "Your demo session expired. Reload the page to start a new one.",
        retryable: true,
        blocking: false,
      };
    default:
      // Stream-level errors arrive as plain, already-friendly text.
      if (text && !text.startsWith("{") && text.length < 200)
        return { message: text, retryable: true, blocking: false };
      return {
        message: "Something went wrong with the assistant. Please try again.",
        retryable: true,
        blocking: false,
      };
  }
}
