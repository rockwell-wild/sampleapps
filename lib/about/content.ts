export type AppId = "q2c" | "family";

export interface DiagramNode {
  id: string;
  label: string;
  sub?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  kind: "client" | "server" | "store" | "external";
}
export interface DiagramEdge {
  from: string;
  to: string;
  label?: string;
  dashed?: boolean;
}
export interface Diagram {
  title: string;
  width: number;
  height: number;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
}

export interface AboutContent {
  id: AppId;
  title: string;
  /** Why the app exists, in the author's voice. Shown first in the About drawer. */
  purpose: string;
  summary: string;
  diagram: Diagram;
  stack: Array<{ name: string; why: string }>;
  simplifications: string[];
  /** Pages that show how the app is measured or explained further. */
  links?: Array<{ label: string; href: string }>;
}

export const ABOUT: Record<AppId, AboutContent> = {
  q2c: {
    id: "q2c",
    links: [
      { label: "Deal desk evals: how the assistant is measured", href: "/quote-to-cash/evals" },
      {
        label: "Write-up: how the deal desk agent is built",
        href: "/quote-to-cash/evals/write-up",
      },
    ],
    title: "Quote-to-Cash",
    purpose:
      "Quote-to-cash has been my professional world for ten years. This is not a copy of any product. It is a way to tell the story of what I solve for, and to show how I would explain it to a prospect or buyer: every screen is backed by an API, so you can see which data we can read and which actions we can take. Open the API calls panel while you click around.",
    summary:
      "An account, catalog, pricing, contract, signature, asset and amendment flow. Every UI action goes through the same REST handlers that the assistant calls, so the API panel shows real traffic.",
    diagram: {
      title: "Quote-to-Cash architecture",
      width: 720,
      height: 330,
      nodes: [
        {
          id: "ui",
          label: "Browser UI",
          sub: "React, Zustand, ProseMirror, three.js",
          x: 10,
          y: 20,
          w: 190,
          h: 56,
          kind: "client",
        },
        {
          id: "proxy",
          label: "proxy.ts",
          sub: "signed anonymous session cookie",
          x: 265,
          y: 20,
          w: 190,
          h: 56,
          kind: "server",
        },
        {
          id: "api",
          label: "/api/v1 handlers",
          sub: "zod, rate limits, size limits",
          x: 265,
          y: 125,
          w: 190,
          h: 56,
          kind: "server",
        },
        {
          id: "engines",
          label: "Engines",
          sub: "pricing, rules, amendments",
          x: 10,
          y: 125,
          w: 190,
          h: 56,
          kind: "server",
        },
        {
          id: "store",
          label: "Redis or memory",
          sub: "records per session, 24h TTL",
          x: 520,
          y: 125,
          w: 190,
          h: 56,
          kind: "store",
        },
        {
          id: "chat",
          label: "/api/chat",
          sub: "BotID, token budget, confirmations",
          x: 265,
          y: 235,
          w: 190,
          h: 56,
          kind: "server",
        },
        {
          id: "llm",
          label: "Groq model",
          sub: "tool calls only",
          x: 520,
          y: 235,
          w: 190,
          h: 56,
          kind: "external",
        },
      ],
      edges: [
        { from: "ui", to: "proxy", label: "fetch" },
        { from: "proxy", to: "api" },
        { from: "api", to: "engines" },
        { from: "api", to: "store" },
        { from: "ui", to: "chat", label: "stream", dashed: true },
        { from: "chat", to: "api", label: "in-process calls" },
        { from: "chat", to: "llm" },
      ],
    },
    stack: [
      {
        name: "Next.js App Router, TypeScript strict",
        why: "Route handlers, proxy for sessions, one deployable.",
      },
      {
        name: "Integer minor units, basis points, BigInt",
        why: "Money is never a float. Allocation uses largest remainder so parts always sum.",
      },
      {
        name: "Declarative JSON rules",
        why: "Configuration rules are data, validated and explained, not code paths.",
      },
      {
        name: "ProseMirror with suggested changes",
        why: "Real tracked changes with attribution for people and the assistant.",
      },
      {
        name: "Clause library with optional terms",
        why: "Picked terms are filled from strict variables and inserted into the generated document.",
      },
      {
        name: "Vector signature marks",
        why: "A drawn signature is stored as bounded, validated strokes with its own hash, never an uploaded image.",
      },
      {
        name: "AI SDK with Groq",
        why: "Tool calling through the same handlers. Sign and amend need a server-enforced click.",
      },
      {
        name: "Upstash Redis",
        why: "Rate limits, session records and token budgets that survive serverless instances.",
      },
    ],
    simplifications: [
      "Anonymous sessions replace authentication. Data expires after 24 hours of inactivity.",
      "Tax, currency conversion and payment are out of scope; invoices are not generated.",
      "E-signature records a hash, a typed name and optionally a drawn mark, not a certified signature.",
      "Review invites are in-app only: they record the invite, show an email preview and a link, and never send email.",
      "Seed data is generated and fictional. Pricing is generic and not any vendor's schema.",
      "Ashgrove, the AI platform line (token blocks, committed capacity, assistant seats, an evaluation sprint), is a fictional vendor built from the same pricing primitives. Usage above a token commitment is a contract term billed at list, not something the pricing engine computes.",
      "The assistant is capped in tokens, not dollars. Model prices (in the README) explain the cost of those caps and should be re-checked before relying on a dollar figure.",
    ],
  },
  family: {
    id: "family",
    title: "Family Tree Builder",
    purpose:
      "A personal side project, built out of a passion for family history rather than for work. I included it so you can see how I build when nobody has given me a spec. It runs entirely in your browser.",
    summary:
      "A tree editor that never talks to a server about your data. It is a static page plus local code: layout, timeline, GEDCOM, search, source audit and export all run in the browser. Facts can carry a confidence tier and a source, and people marked living are withheld on screen and in exports.",
    diagram: {
      title: "Family Tree architecture",
      width: 720,
      height: 250,
      nodes: [
        {
          id: "ui",
          label: "React UI",
          sub: "SVG tree, pan and zoom, forms",
          x: 10,
          y: 20,
          w: 200,
          h: 56,
          kind: "client",
        },
        {
          id: "lib",
          label: "Local libraries",
          sub: "layout, GEDCOM, audit, privacy filter",
          x: 260,
          y: 20,
          w: 220,
          h: 56,
          kind: "client",
        },
        {
          id: "idb",
          label: "IndexedDB",
          sub: "this device only",
          x: 520,
          y: 20,
          w: 190,
          h: 56,
          kind: "store",
        },
        {
          id: "files",
          label: "Files you choose",
          sub: "GEDCOM, JSON, PNG, print",
          x: 260,
          y: 130,
          w: 220,
          h: 56,
          kind: "client",
        },
        {
          id: "server",
          label: "Server",
          sub: "serves the page, never sees data",
          x: 10,
          y: 130,
          w: 200,
          h: 56,
          kind: "server",
        },
      ],
      edges: [
        { from: "ui", to: "lib" },
        { from: "lib", to: "idb", label: "save" },
        { from: "lib", to: "files", label: "import, export" },
        { from: "ui", to: "server", label: "no user data", dashed: true },
      ],
    },
    stack: [
      {
        name: "IndexedDB",
        why: "Local persistence. Clear all my data closes and deletes the database.",
      },
      {
        name: "relatives-tree behind an adapter",
        why: "Handles couples, remarriage and half-siblings. The adapter makes bad data safe to lay out.",
      },
      {
        name: "Custom SVG rendering",
        why: "Keyboard targets, theming and a separate static SVG for PNG and print.",
      },
      {
        name: "Content-Security-Policy",
        why: "The browser itself limits the page to its own origin.",
      },
      {
        name: "Confidence tiers and a source catalog",
        why: "Each fact is rated and cited. An audit flags unsupported claims, such as confirmed on a secondary source.",
      },
      {
        name: "Redaction at the data boundary",
        why: "Living people are filtered once, so the screen, search, print and every export agree.",
      },
      {
        name: "GEDCOM 5.5.1",
        why: "The genealogy interchange format. Unsupported tags are reported, never dropped silently.",
      },
    ],
    simplifications: [
      "One tree at a time, up to 1,000 people. No merge on import and no sync between devices.",
      "Dates are free text; only a year is extracted for ordering and checks.",
      "Citations are per fact (birth, death, marriage, notes) with a tier and a catalog source. Media files and alternate names are not modeled.",
      "Relationship naming covers blood, half, step, partner and one-hop in-law relations.",
      "Clearing browser data or switching browsers loses the tree unless you exported it.",
    ],
  },
};
