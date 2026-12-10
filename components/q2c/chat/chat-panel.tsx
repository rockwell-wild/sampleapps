"use client";

// The AI SDK builds zod schemas in the browser. zod no longer loads on every page, so turn off its
// eval probe here too, before the SDK's modules run (see lib/zod-config.ts).
import "@/lib/zod-config";
import { useChat } from "@ai-sdk/react";
import Link from "next/link";
import { DefaultChatTransport } from "ai";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { FileText, Send, Square, Trash2, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api/client";
import { useApiLog } from "@/lib/api/log-store";
import { contextFromPath } from "@/lib/chat/context";
import { explainChatError, type ChatErrorInfo } from "@/lib/chat/explain";
import { costLine } from "@/lib/chat/trace";
import { FULL_SCREEN, useChatUi } from "@/lib/chat/ui-store";
import type {
  ChatCard,
  ChatStatus,
  ChatUIMessage,
  PendingCard,
  ToolOutput,
} from "@/lib/chat/types";
import { ConfirmCard } from "./confirm-card";
import { DealPaste } from "./deal-paste";
import { RecordCard } from "./record-card";
import { AssistantMarkdown } from "./markdown";

const SUGGESTIONS = [
  "Create a new account",
  "Search the catalog for analytics",
  "What can you do?",
];

interface ToolPart {
  type: string;
  state?: string;
  output?: ToolOutput;
  errorText?: string;
}

function ToolParts({ part }: { part: ToolPart }) {
  const name = part.type.replace(/^tool-/, "");
  const out = part.output;
  const done = part.state === "output-available";
  const failed = part.state === "output-error" || (done && out && !out.ok);
  return (
    <div className="grid gap-2">
      <p
        className="flex items-center gap-1.5 text-xs text-muted-foreground"
        data-testid="chat-tool"
        data-tool={name}
      >
        <Wrench aria-hidden className="size-3" />
        <span className="font-mono">{name}</span>
        <span>{!done && !failed ? "running…" : failed ? "failed" : "done"}</span>
      </p>
      {done && out?.ok === false ? (
        <p role="status" className="rounded-md border border-border bg-muted p-2 text-xs">
          {out.error?.message}
        </p>
      ) : null}
      {done && out?.pending ? <ConfirmCard pending={out.pending as PendingCard} /> : null}
      {done && out?.card ? <RecordCard card={out.card as ChatCard} /> : null}
    </div>
  );
}

/** One quiet line under a reply: what it cost, computed by code from the run trace, and a link to it. */
function RunLine({ meta }: { meta: NonNullable<ChatUIMessage["metadata"]> }) {
  const line = costLine(meta);
  return (
    <p className="text-xs text-muted-foreground" data-testid="chat-run-line">
      {line ? <span data-testid="chat-cost">{line} · </span> : null}
      <Link
        href={`/quote-to-cash/runs/${meta.runId}`}
        className="text-link underline underline-offset-2"
        data-testid="chat-view-run"
        // Full screen, the drawer would cover the run: close it (the conversation stays).
        onClick={() => {
          if (window.matchMedia(FULL_SCREEN).matches) useChatUi.getState().setOpen(false);
        }}
      >
        View run
      </Link>
    </p>
  );
}

function Message({ m }: { m: ChatUIMessage }) {
  const isUser = m.role === "user";
  return (
    <li
      className={isUser ? "flex justify-end" : "flex justify-start"}
      data-testid={isUser ? "chat-user" : "chat-assistant"}
    >
      <div
        className={
          isUser
            ? "max-w-[85%] rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground"
            : "grid max-w-[95%] gap-2 text-sm"
        }
      >
        <span className="sr-only">{isUser ? "You said: " : "Assistant: "}</span>
        {m.parts.map((p, i) => {
          if (p.type === "text")
            return p.text ? (
              isUser ? (
                // The visitor's own words are shown exactly as typed.
                <p key={i} className="whitespace-pre-wrap">
                  {p.text}
                </p>
              ) : (
                <AssistantMarkdown key={i} text={p.text} />
              )
            ) : null;
          if (p.type.startsWith("tool-"))
            return <ToolParts key={i} part={p as unknown as ToolPart} />;
          return null;
        })}
        {!isUser && m.metadata ? <RunLine meta={m.metadata} /> : null}
      </div>
    </li>
  );
}

export default function ChatPanel({ onClose }: { onClose: () => void }) {
  const [status, setStatus] = useState<ChatStatus | null>(null);
  const [error, setError] = useState<ChatErrorInfo | null>(null);
  const [turnLimit, setTurnLimit] = useState<string | null>(null);
  const [guardNote, setGuardNote] = useState<string | null>(null);
  const paste = useChatUi((s) => s.paste);
  const setPaste = useChatUi((s) => s.setPaste);
  const [input, setInput] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // The drawer stays mounted while the visitor navigates; the page is read when a message is sent.
  const pathname = usePathname();

  const transport = useMemo(
    () =>
      new DefaultChatTransport<ChatUIMessage>({
        api: "/api/chat",
        // Only the new message and the page the visitor is on go to the server; the conversation lives
        // there, so it cannot be forged.
        prepareSendMessagesRequest: ({ messages, body }) => {
          const last = messages[messages.length - 1];
          const text = last?.parts.map((p) => (p.type === "text" ? p.text : "")).join("") ?? "";
          const context = (body as { context?: unknown } | undefined)?.context;
          return { body: { message: text, ...(context ? { context } : {}) } };
        },
        // The server counts a message when it accepts it and says how many are left in a header, so the
        // counter is right even when the stream is cut short, fails or is stopped.
        fetch: async (input, init) => {
          const res = await fetch(input, init);
          const left = Number(res.headers.get("x-chat-messages-left"));
          if (res.headers.has("x-chat-messages-left") && Number.isFinite(left))
            setStatus((s) => (s ? { ...s, messagesLeft: left } : s));
          return res;
        },
      }),
    [],
  );

  const {
    messages,
    sendMessage,
    status: chatStatus,
    stop,
    setMessages,
  } = useChat<ChatUIMessage>({
    transport,
    onData: (part) => {
      // Tool calls the assistant makes on the server stream in here and join the API panel.
      if (part.type === "data-limit")
        setTurnLimit(
          part.data.kind === "turn"
            ? "This answer hit the per-message size limit and may be cut short. Ask for the next step to continue."
            : "This message used the maximum number of tool calls. Ask again to continue.",
        );
      if (part.type === "data-guardrail")
        setGuardNote(
          "The answer named an amount no tool returned, so it was replaced with [amount not verified]. Ask for the order or price to see the real figure.",
        );
      if (part.type === "data-apilog")
        useApiLog.getState().push({ ...part.data, source: "chatbot" });
    },
    onError: (e) =>
      setError(explainChatError(e, { perSession: status?.limits.messagesPerSession ?? 30 })),
  });

  // Bot protection, loaded only when the assistant is first opened so the rest of the app stays light.
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BOTID !== "1") return; // Vercel builds only: see next.config.ts
    void import("botid/client/core").then((m) =>
      m.initBotId({
        protect: [
          { path: "/api/chat", method: "POST" },
          { path: "/api/chat/extract", method: "POST" },
        ],
      }),
    );
  }, []);

  // Restore the conversation kept on the server, and the current limits.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [h, s] = await Promise.all([
          apiFetch<{ messages: ChatUIMessage[] }>("/api/v1/chat/history"),
          apiFetch<ChatStatus>("/api/v1/chat/status"),
        ]);
        if (cancelled) return;
        setMessages(h.messages);
        setStatus(s);
      } catch {
        /* the panel still works without history */
      }
    })();
    inputRef.current?.focus();
    return () => {
      cancelled = true;
    };
  }, [setMessages]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, chatStatus]);

  // After each turn, refresh the remaining-message count and budget state. A turn that failed still
  // used a message, so "error" refreshes too, not only "ready".
  useEffect(() => {
    if (chatStatus !== "ready" && chatStatus !== "error") return;
    let cancelled = false;
    apiFetch<ChatStatus>("/api/v1/chat/status")
      .then((s) => !cancelled && setStatus(s))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [chatStatus]);

  const busy = chatStatus === "submitted" || chatStatus === "streaming";
  const blocked =
    Boolean(error?.blocking) ||
    status?.enabled === false ||
    status?.configured === false ||
    status?.budget === "exhausted" ||
    status?.messagesLeft === 0;
  const notice = !status
    ? null
    : !status.enabled
      ? "The assistant is switched off right now. The rest of the demo works as usual."
      : !status.configured
        ? "The assistant is not configured on this deployment yet."
        : status.budget === "exhausted"
          ? "The assistant has reached its daily budget. It resets at midnight UTC."
          : status.messagesLeft === 0
            ? `You have used all ${status.limits.messagesPerSession} assistant messages for today.`
            : status.budget === "low"
              ? "The assistant is close to today's usage limit. It may stop until midnight UTC."
              : status.messagesLeft <= 3
                ? `${status.messagesLeft} assistant message${status.messagesLeft === 1 ? "" : "s"} left today.`
                : null;

  function send(text: string) {
    const t = text.trim();
    if (!t || busy || blocked) return;
    setError(null);
    setTurnLimit(null);
    setGuardNote(null);
    setInput("");
    void sendMessage({ text: t }, { body: { context: contextFromPath(pathname ?? "/") } });
  }

  async function clear() {
    stop();
    try {
      await apiFetch("/api/v1/chat/history", { method: "DELETE" });
    } catch {
      /* ignore */
    }
    setMessages([]);
    setError(null);
    setTurnLimit(null);
  }

  const max = status?.limits.maxMessageChars ?? 2000;

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div>
          <h2 className="text-base font-semibold">Assistant</h2>
          <p className="text-xs text-muted-foreground" data-testid="chat-left">
            {status
              ? status.messagesLeft > 0
                ? `${status.messagesLeft} messages left today`
                : "No messages left today"
              : "Loading…"}
          </p>
        </div>
        <div className="flex gap-1">
          <Button
            size="sm"
            variant={paste ? "outline" : "ghost"}
            onClick={() => setPaste(!paste)}
            aria-pressed={paste}
            data-testid="deal-paste-toggle"
          >
            <FileText aria-hidden className="size-4" />
            <span className="max-sm:sr-only">Quote from email</span>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void clear()}
            disabled={messages.length === 0}
            aria-label="Clear conversation"
          >
            <Trash2 aria-hidden className="size-4" />
          </Button>
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>

      {paste ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <DealPaste
            disabled={busy || blocked}
            onBack={() => setPaste(false)}
            onBuild={(text) => {
              setPaste(false);
              send(text);
            }}
          />
        </div>
      ) : null}
      <div
        ref={listRef}
        hidden={paste}
        role="log"
        aria-label="Conversation"
        aria-live="polite"
        aria-relevant="additions"
        className="min-h-0 flex-1 overflow-y-auto px-4 py-3"
        data-testid="chat-log"
        tabIndex={0}
      >
        <ul className="grid content-start gap-3">
          {messages.length === 0 ? (
            <li className="grid gap-3 text-sm text-muted-foreground">
              <p>
                Ask me to work with this demo: create an account, search the catalog, price a line,
                build an order, generate a contract, propose edits, or start a signature. Everything
                I do goes through the same API you see in the API panel.
              </p>
              <ul className="flex flex-wrap gap-2" aria-label="Suggested prompts">
                {SUGGESTIONS.map((s) => (
                  <li key={s}>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => send(s)}
                      disabled={busy || blocked}
                    >
                      {s}
                    </Button>
                  </li>
                ))}
              </ul>
            </li>
          ) : null}
          {messages.map((m) => (
            <Message key={m.id} m={m} />
          ))}
          {busy ? (
            <li className="text-xs text-muted-foreground" role="status">
              Thinking…
            </li>
          ) : null}
        </ul>
      </div>

      <div className="border-t border-border p-3">
        <div aria-live="polite" className="min-h-4">
          {error ? (
            <p role="alert" className="mb-2 text-xs text-danger" data-testid="chat-error">
              {error.message}
            </p>
          ) : guardNote ? (
            <p
              role="status"
              className="mb-2 text-xs text-muted-foreground"
              data-testid="chat-guardrail"
            >
              {guardNote}
            </p>
          ) : turnLimit ? (
            <p
              role="status"
              className="mb-2 text-xs text-muted-foreground"
              data-testid="chat-turn-limit"
            >
              {turnLimit}
            </p>
          ) : notice ? (
            <p
              role="status"
              className="mb-2 text-xs text-muted-foreground"
              data-testid="chat-notice"
            >
              {notice}
            </p>
          ) : null}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
          className="grid gap-2"
        >
          <label htmlFor="chat-input" className="sr-only">
            Message the assistant
          </label>
          <textarea
            id="chat-input"
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send(input);
              }
            }}
            maxLength={max}
            rows={2}
            disabled={blocked}
            placeholder={
              blocked ? "The assistant is unavailable" : "Ask the assistant (Enter to send)"
            }
            className="w-full resize-none rounded-md border border-border bg-card p-2 text-sm disabled:opacity-60"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground tabular-nums" aria-hidden>
              {input.length}/{max}
            </span>
            {busy ? (
              <Button type="button" size="sm" variant="outline" onClick={() => stop()}>
                <Square aria-hidden className="size-3.5" /> Stop
              </Button>
            ) : (
              <Button type="submit" size="sm" disabled={blocked || !input.trim()}>
                <Send aria-hidden className="size-3.5" /> Send
              </Button>
            )}
          </div>
        </form>
        <p className="mt-2 text-xs text-muted-foreground">
          AI can make mistakes. Fictional data only. Signing and amending always need your
          confirmation.
        </p>
      </div>
    </div>
  );
}
