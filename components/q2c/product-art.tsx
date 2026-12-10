import type { Category } from "@/lib/catalog/types";
import { cn } from "@/lib/utils";

/**
 * Generated product art: one calm, geometric motif per product on a soft category gradient. Pure SVG,
 * a few hundred bytes each, themed with CSS variables (light and dark) and decorative only: the product
 * name is always next to it, so it is hidden from assistive technology. No photos, so nothing real is shown.
 */

const S = {
  fill: "none",
  stroke: "var(--art-ink)",
  strokeWidth: 3,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;
const F = {
  fill: "var(--art-fill)",
  stroke: "var(--art-ink)",
  strokeWidth: 3,
  strokeLinejoin: "round",
} as const;
const D = { fill: "var(--art-ink)" } as const;

const MOTIFS: Record<string, React.ReactNode> = {
  // Modular workflow platform: an app window with a grid of modules.
  "fernvale-platform": (
    <>
      <rect x="86" y="46" width="148" height="108" rx="14" {...F} />
      <path d="M86 70h148" {...S} />
      <circle cx="101" cy="58" r="3" {...D} />
      <circle cx="112" cy="58" r="3" {...D} />
      <rect x="102" y="82" width="40" height="28" rx="6" {...F} />
      <rect x="150" y="82" width="68" height="28" rx="6" {...F} />
      <rect x="102" y="118" width="68" height="24" rx="6" {...F} />
      <rect x="178" y="118" width="40" height="24" rx="6" {...D} opacity="0.85" />
    </>
  ),
  // Standing desk: top, two legs, a monitor.
  "altis-desk": (
    <>
      <rect x="70" y="104" width="180" height="12" rx="6" {...F} />
      <path d="M96 116v40M224 116v40M86 156h20M214 156h20" {...S} />
      <rect x="120" y="52" width="80" height="48" rx="8" {...F} />
      <path d="M160 100v4M146 104h28" {...S} />
    </>
  ),
  // Task chair: back, seat, stem and a five-point base.
  "altis-chair": (
    <>
      <rect x="128" y="44" width="64" height="58" rx="14" {...F} />
      <rect x="116" y="108" width="88" height="16" rx="8" {...F} />
      <path d="M160 124v22M126 156h68M140 146l-14 10M180 146l14 10" {...S} />
      <circle cx="124" cy="160" r="4" {...D} />
      <circle cx="196" cy="160" r="4" {...D} />
      <circle cx="160" cy="160" r="4" {...D} />
    </>
  ),
  // Desk mat: a long rounded felt with a keyboard on it.
  "altis-desk-mat": (
    <>
      <rect x="66" y="82" width="188" height="64" rx="12" {...F} />
      <rect x="104" y="100" width="112" height="22" rx="5" {...D} opacity="0.85" />
      <path d="M118 111h84" stroke="var(--art-fill)" strokeWidth="3" strokeDasharray="4 6" />
    </>
  ),
  // Ramp deal: three rising steps.
  "tidewell-growth": (
    <>
      <rect x="82" y="112" width="44" height="42" rx="8" {...F} />
      <rect x="138" y="86" width="44" height="68" rx="8" {...F} />
      <rect x="194" y="54" width="44" height="100" rx="8" {...D} opacity="0.9" />
      <path d="M92 96l54-26 48-16" {...S} strokeDasharray="2 9" />
    </>
  ),
  // Vault: a round door with a dial.
  "tidewell-vault": (
    <>
      <rect x="86" y="44" width="148" height="116" rx="18" {...F} />
      <circle cx="160" cy="102" r="30" {...S} />
      <circle cx="160" cy="102" r="8" {...D} />
      <path d="M160 72v-6M160 138v6M130 102h-6M190 102h6" {...S} />
    </>
  ),
  // Analytics: a line chart with points.
  "pinecrest-analytics": (
    <>
      <path d="M84 150h156M84 150V54" {...S} />
      <path d="M96 128l36-28 30 14 52-52" {...S} />
      <circle cx="132" cy="100" r="6" {...F} />
      <circle cx="162" cy="114" r="6" {...F} />
      <circle cx="214" cy="62" r="7" {...D} />
    </>
  ),
  // Workflow: three connected nodes.
  "pinecrest-workflow": (
    <>
      <rect x="76" y="82" width="56" height="36" rx="10" {...F} />
      <rect x="188" y="52" width="56" height="36" rx="10" {...F} />
      <rect x="188" y="112" width="56" height="36" rx="10" {...D} opacity="0.9" />
      <path d="M132 100h24c10 0 10-30 32-30M156 100c10 0 10 30 32 30" {...S} />
    </>
  ),
  // Care plan: a shield with a check.
  "marlowe-care": (
    <>
      <path d="M160 44l56 20v40c0 28-24 46-56 58-32-12-56-30-56-58V64z" {...F} />
      <path d="M136 104l16 16 32-36" {...S} />
    </>
  ),
  // Workshop: a board with people in front.
  "onboarding-workshop": (
    <>
      <rect x="90" y="44" width="140" height="64" rx="10" {...F} />
      <path d="M106 64h60M106 80h92M106 94h44" {...S} />
      <circle cx="122" cy="132" r="9" {...F} />
      <circle cx="160" cy="132" r="9" {...F} />
      <circle cx="198" cy="132" r="9" {...D} />
      <path d="M108 156c2-12 28-12 30 0M146 156c2-12 28-12 30 0M184 156c2-12 28-12 30 0" {...S} />
    </>
  ),
  // Implementation: stacked blocks.
  "implementation-package": (
    <>
      <rect x="86" y="108" width="68" height="44" rx="8" {...F} />
      <rect x="166" y="108" width="68" height="44" rx="8" {...F} />
      <rect x="126" y="56" width="68" height="44" rx="8" {...D} opacity="0.9" />
    </>
  ),
  // Training credits: ten tokens.
  "training-credits": (
    <>
      {[0, 1, 2, 3, 4].map((i) => (
        <circle
          key={`a${i}`}
          cx={94 + i * 33}
          cy="82"
          r="13"
          {...(i < 3 ? D : F)}
          opacity={i < 3 ? 0.9 : 1}
        />
      ))}
      {[0, 1, 2, 3, 4].map((i) => (
        <circle key={`b${i}`} cx={94 + i * 33} cy="122" r="13" {...F} />
      ))}
    </>
  ),
  // Edge sensor: a node with signal waves.
  "edge-sensor-kit": (
    <>
      <circle cx="160" cy="100" r="16" {...D} />
      <path d="M130 70a42 42 0 0 0 0 60M190 70a42 42 0 0 1 0 60" {...S} />
      <path d="M110 52a72 72 0 0 0 0 96M210 52a72 72 0 0 1 0 96" {...S} opacity="0.55" />
    </>
  ),
  // Gateway hub: a box with spokes to small nodes.
  "gateway-hub": (
    <>
      <rect x="132" y="80" width="56" height="40" rx="10" {...F} />
      <path d="M132 92l-34-24M132 108l-34 24M188 92l34-24M188 108l34 24" {...S} />
      <circle cx="92" cy="64" r="8" {...D} />
      <circle cx="92" cy="136" r="8" {...D} />
      <circle cx="228" cy="64" r="8" {...D} />
      <circle cx="228" cy="136" r="8" {...D} />
    </>
  ),
  // Premium support: a headset.
  "premium-support": (
    <>
      <path d="M108 106v-8a52 52 0 0 1 104 0v8" {...S} />
      <rect x="96" y="102" width="22" height="38" rx="10" {...F} />
      <rect x="202" y="102" width="22" height="38" rx="10" {...F} />
      <path d="M213 140c0 14-14 18-34 18" {...S} />
      <circle cx="172" cy="158" r="6" {...D} />
    </>
  ),
  // API pack: code brackets with a dot.
  "api-usage-pack": (
    <>
      <path d="M126 70l-36 30 36 30M194 70l36 30-36 30" {...S} />
      <path d="M170 64l-20 72" {...S} />
    </>
  ),
  // Compliance reports: a document with checks.
  "compliance-reports": (
    <>
      <path d="M112 44h66l30 30v82H112z" {...F} />
      <path d="M178 44v30h30" {...S} />
      <path d="M128 100l8 8 14-16M128 132l8 8 14-16" {...S} />
      <path d="M162 102h32M162 134h32" {...S} />
    </>
  ),
  // AI platform: a chip with pins and a spark in the middle.
  "ashgrove-ai-platform": (
    <>
      <rect x="116" y="56" width="88" height="88" rx="14" {...F} />
      <path
        d="M132 56v-12M160 56v-12M188 56v-12M132 156v-12M160 156v-12M188 156v-12M116 72h-12M116 100h-12M116 128h-12M216 72h-12M216 100h-12M216 128h-12"
        {...S}
      />
      <path d="M160 76l7 17 17 7-17 7-7 17-7-17-17-7 17-7z" {...D} />
    </>
  ),
  // Committed capacity: a gauge with its needle near full.
  "ashgrove-capacity": (
    <>
      <path d="M96 140a64 64 0 0 1 128 0z" {...F} />
      <path d="M112 140a48 48 0 0 1 96 0" {...S} />
      <path d="M160 140l30-34" {...S} />
      <circle cx="160" cy="140" r="6" {...D} />
      <path d="M84 156h152" {...S} />
    </>
  ),
  // Assistant seat: a chat bubble with a small spark.
  "ashgrove-assistant": (
    <>
      <path
        d="M100 56h120a12 12 0 0 1 12 12v56a12 12 0 0 1-12 12h-72l-24 20v-20h-24a12 12 0 0 1-12-12V68a12 12 0 0 1 12-12z"
        {...F}
      />
      <path d="M128 86h48M128 106h32" {...S} />
      <path d="M200 82l5 11 11 5-11 5-5 11-5-11-11-5 11-5z" {...D} />
    </>
  ),
  // Evaluation sprint: a target with an arrow in it.
  "ashgrove-eval-sprint": (
    <>
      <circle cx="150" cy="104" r="50" {...F} />
      <circle cx="150" cy="104" r="32" {...S} />
      <circle cx="150" cy="104" r="12" {...D} />
      <path d="M150 104l64-46M200 50l14 8-4 14" {...S} />
    </>
  ),
};

const FALLBACK: Record<Category, string> = {
  Software: "fernvale-platform",
  Hardware: "gateway-hub",
  Services: "onboarding-workshop",
  Support: "marlowe-care",
};

export function ProductArt({
  productId,
  category,
  className,
}: {
  productId: string;
  category: Category;
  className?: string;
}) {
  const motif = MOTIFS[productId] ?? MOTIFS[FALLBACK[category]];
  return (
    <div
      className={cn("art overflow-hidden", `art-${category.toLowerCase()}`, className)}
      aria-hidden
    >
      <svg viewBox="0 0 320 200" className="block h-full w-full" focusable="false">
        <circle cx="262" cy="30" r="64" fill="var(--art-glow)" />
        {motif}
      </svg>
    </div>
  );
}
