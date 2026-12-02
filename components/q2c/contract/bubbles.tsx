"use client";

import { forwardRef, useState } from "react";
import { Check, MessageSquareReply, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CommentThread, Reply } from "@/lib/contracts/types";
import type { Change, ChangeMeta } from "@/lib/editor/changes";
import { cn } from "@/lib/utils";

export const formatWhen = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
};

const clip = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n)}…` : s);

export function describeChange(c: Change): string {
  const ins = c.inserted.trim();
  const del = c.deleted.trim();
  if (ins && del) return `Replaced “${clip(del)}” with “${clip(ins)}”`;
  if (ins) return `Inserted “${clip(ins)}”`;
  if (del) return `Deleted “${clip(del)}”`;
  if (c.kinds.includes("modification")) return "Formatting changed";
  if (c.block)
    return c.kinds.includes("deletion") ? "Paragraph or row deleted" : "Paragraph or row inserted";
  return "Change";
}

interface CommonProps {
  top: number | null;
  active: boolean;
  disabled: boolean;
  replies: Reply[];
  onSelect: () => void;
  onReply: (body: string) => void;
}

function ReplyList({ replies }: { replies: Reply[] }) {
  if (!replies.length) return null;
  return (
    <ul className="mt-2 grid gap-1.5 border-t border-border pt-2">
      {replies.map((r) => (
        <li key={r.id} className="text-xs">
          <span className="font-semibold">{r.author}</span>{" "}
          <span className="text-muted-foreground">{formatWhen(r.createdAt)}</span>
          <p className="whitespace-pre-wrap">{r.body}</p>
        </li>
      ))}
    </ul>
  );
}

function ReplyBox({
  onSubmit,
  onCancel,
  id,
}: {
  onSubmit: (body: string) => void;
  onCancel: () => void;
  id: string;
}) {
  const [body, setBody] = useState("");
  return (
    <form
      className="mt-2 grid gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (body.trim()) onSubmit(body.trim());
      }}
    >
      <label htmlFor={id} className="sr-only">
        Reply
      </label>
      <textarea
        id={id}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        maxLength={2000}
        rows={2}
        autoFocus
        className="w-full rounded-md border border-border bg-card p-2 text-sm"
        placeholder="Write a reply"
      />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!body.trim()}>
          Post reply
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

const shell = (active: boolean, top: number | null) =>
  cn(
    "rounded-lg border bg-card p-3 text-sm shadow-sm",
    active ? "border-primary ring-1 ring-primary" : "border-border",
    top !== null && "lg:absolute lg:left-0 lg:right-0",
  );

export const ChangeBubble = forwardRef<
  HTMLDivElement,
  CommonProps & { change: Change; meta?: ChangeMeta; onAccept: () => void; onReject: () => void }
>(function ChangeBubble(
  { change, meta, top, active, disabled, replies, onSelect, onReply, onAccept, onReject },
  ref,
) {
  const [replying, setReplying] = useState(false);
  const who = meta?.author ?? "Unknown";
  const summary = describeChange(change);
  return (
    <div
      ref={ref}
      role="group"
      aria-label={`Tracked change by ${who}: ${summary}`}
      data-testid="change-bubble"
      data-change-id={change.id}
      className={shell(active, top)}
      style={top !== null ? { top } : undefined}
    >
      <button type="button" onClick={onSelect} className="block w-full text-left">
        <span className="block text-xs">
          <span className="font-semibold">{who}</span>
          {meta?.authorKind === "assistant" ? (
            <span className="ml-1 rounded border border-border px-1 text-[10px] uppercase">
              assistant
            </span>
          ) : null}
          <span className="ml-1 text-muted-foreground">
            {meta ? formatWhen(meta.createdAt) : ""}
          </span>
        </span>
        <span className="mt-1 block">{summary}</span>
      </button>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <Button
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={onAccept}
          aria-label={`Accept change by ${who}`}
        >
          <Check aria-hidden className="size-3.5" />
          Accept
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={onReject}
          aria-label={`Reject change by ${who}`}
        >
          <X aria-hidden className="size-3.5" />
          Reject
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={disabled}
          onClick={() => setReplying((v) => !v)}
          aria-expanded={replying}
          aria-label={`Reply to change by ${who}`}
        >
          <MessageSquareReply aria-hidden className="size-3.5" />
          Reply
        </Button>
      </div>
      <ReplyList replies={replies} />
      {replying ? (
        <ReplyBox
          id={`reply-${change.id}`}
          onCancel={() => setReplying(false)}
          onSubmit={(b) => {
            onReply(b);
            setReplying(false);
          }}
        />
      ) : null}
    </div>
  );
});

export const CommentBubble = forwardRef<
  HTMLDivElement,
  CommonProps & {
    thread: CommentThread;
    quote: string;
    onResolve: () => void;
    onDismiss: () => void;
  }
>(function CommentBubble(
  { thread, quote, top, active, disabled, onSelect, onReply, onResolve, onDismiss },
  ref,
) {
  const [replying, setReplying] = useState(false);
  return (
    <div
      ref={ref}
      role="group"
      aria-label={`Comment by ${thread.author}`}
      data-testid="comment-bubble"
      data-comment-id={thread.id}
      className={shell(active, top)}
      style={top !== null ? { top } : undefined}
    >
      <button type="button" onClick={onSelect} className="block w-full text-left">
        <span className="block text-xs">
          <span className="font-semibold">{thread.author}</span>{" "}
          <span className="text-muted-foreground">{formatWhen(thread.createdAt)}</span>
        </span>
        {quote ? (
          <span className="mt-1 block border-l-2 border-border pl-2 text-xs text-muted-foreground">
            “{clip(quote, 70)}”
          </span>
        ) : null}
        <span className="mt-1 block whitespace-pre-wrap">{thread.body}</span>
      </button>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <Button
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={onResolve}
          aria-label={`Accept comment by ${thread.author} (mark resolved)`}
        >
          <Check aria-hidden className="size-3.5" />
          Accept
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={onDismiss}
          aria-label={`Reject comment by ${thread.author} (delete)`}
        >
          <X aria-hidden className="size-3.5" />
          Reject
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={disabled}
          onClick={() => setReplying((v) => !v)}
          aria-expanded={replying}
          aria-label={`Reply to comment by ${thread.author}`}
        >
          <MessageSquareReply aria-hidden className="size-3.5" />
          Reply
        </Button>
      </div>
      <ReplyList replies={thread.replies} />
      {replying ? (
        <ReplyBox
          id={`reply-${thread.id}`}
          onCancel={() => setReplying(false)}
          onSubmit={(b) => {
            onReply(b);
            setReplying(false);
          }}
        />
      ) : null}
    </div>
  );
});

export const CommentComposer = forwardRef<
  HTMLFormElement,
  { top: number | null; quote: string; onSave: (body: string) => void; onCancel: () => void }
>(function CommentComposer({ top, quote, onSave, onCancel }, ref) {
  const [body, setBody] = useState("");
  return (
    <form
      ref={ref}
      data-testid="comment-composer"
      className={cn(
        "rounded-lg border border-primary bg-card p-3 text-sm shadow-sm",
        top !== null && "lg:absolute lg:left-0 lg:right-0",
      )}
      style={top !== null ? { top } : undefined}
      onSubmit={(e) => {
        e.preventDefault();
        if (body.trim()) onSave(body.trim());
      }}
    >
      <label htmlFor="new-comment" className="block text-xs font-semibold">
        Comment on “{clip(quote, 60)}”
      </label>
      <textarea
        id="new-comment"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        maxLength={2000}
        rows={3}
        autoFocus
        className="mt-1 w-full rounded-md border border-border bg-card p-2 text-sm"
      />
      <div className="mt-2 flex gap-2">
        <Button type="submit" size="sm" disabled={!body.trim()}>
          Add comment
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
});
