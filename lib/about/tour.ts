import { APPROVAL_LIMIT_TEXT } from "@/lib/pricing/types";

export interface TourStep {
  id: string;
  title: string;
  body: string;
  href: string;
  cta: string;
  seconds: number;
}

export interface TourDef {
  id: "q2c" | "family";
  title: string;
  steps: TourStep[];
}

export const TOURS: TourDef[] = [
  {
    id: "q2c",
    title: "Quote-to-Cash, about 9 minutes",
    steps: [
      {
        id: "account",
        title: "Meet the accounts",
        body: "Your session starts loaded with a fictional book of business: customers in the US, Japan, Germany and the UK, with closed-won deals, contracts and amendments. Notice there is no login: a signed anonymous cookie scopes your data for 24 hours. Open an account to see its record, orders and history, or create a new one.",
        href: "/quote-to-cash/accounts",
        cta: "Open Accounts",
        seconds: 20,
      },
      {
        id: "samples",
        title: "Look at the example data, or start blank",
        body: "Overview is a dashboard of reports: pipeline, closed-won deals and discounting, filterable by industry, account and date, with drill-down. Customize copies it so you can add components, and Reports has a builder for tabular, summary and matrix reports over any object, with charts and Excel export. Use Reset to blank in Settings to wipe your own session and start empty (nobody else is affected); Settings can also load the examples back, including a 240 line order.",
        href: "/quote-to-cash",
        cta: "Open Overview",
        seconds: 25,
      },
      {
        id: "catalog",
        title: "Configure the flagship desk",
        body: "Orders start at the account as a proposal, and products are configured for that order. Open the Altis Standing Desk, which starts on the Studio build with the light on. Switch the light off and on, pick another pre-built configuration, or change anything yourself: one or two monitors, cable tray, built-in power, a drawer, a backboard with an optional light you can switch on and off, and several colors. The rules engine disables impossible combinations and explains why, and the price trace shows every step in exact integer math. Then take the recommended chair and desk mat as a bundle. Add to cart stages what you configured; nothing reaches the order until you add the cart on the pricing sheet.",
        href: "/quote-to-cash/catalog/altis-desk?build=studio",
        cta: "Open the desk",
        seconds: 45,
      },
      {
        id: "order",
        title: "Price in the cart, then finalize",
        body: `Choose Go to cart: everything you configured is added to the order's cart in one batch call, priced by the server. Price and adjust it there, then Finalize order to make the proposal or contract from it. Quantity breaks and promotions show in the trace. On a draft order choose Edit pricing to add a negotiated discount (above ${APPROVAL_LIMIT_TEXT} is flagged for approval), change a renewal uplift or reshape a ramp, with a live preview before you save.`,
        href: "/quote-to-cash/orders",
        cta: "Open Orders",
        seconds: 30,
      },
      {
        id: "sheet",
        title: "Price hundreds of lines in a spreadsheet",
        body: "Load the 240 line order from Settings and open its cart. Edit quantity, term and discount in place with the keyboard, select many lines and discount them at once, filter to the lines that need approval or sit below cost, paste rows by SKU, and export to CSV. Choose Columns to add renewal uplift, margin amount or billing, set a discount on a whole subtotal, try Smart Price (discounts backed by prior won deals) or enter a target price and see what fits inside your margin floor. Every change is repriced on the server.",
        href: "/quote-to-cash/settings",
        cta: "Open Settings",
        seconds: 40,
      },
      {
        id: "approval",
        title: "Approve big discounts, then print the quote",
        body: `A discount above ${APPROVAL_LIMIT_TEXT} blocks contract generation until it is requested and approved (you play both roles here). The approval covers those exact prices and lapses if they change, and every step lands in the order timeline. Then open Quote on the order for a print-ready document: Print, then Save as PDF.`,
        href: "/quote-to-cash/orders",
        cta: "Open Orders",
        seconds: 40,
      },
      {
        id: "contract",
        title: "Generate a contract and redline it",
        body: "Pick optional terms from the picklist (service levels, auto-renewal, insurance and more) and generate the contract. Chosen terms are inserted into the document. Then edit a clause: changes appear as tracked changes you can accept or reject.",
        href: "/quote-to-cash/contracts",
        cta: "Open Contracts",
        seconds: 30,
      },
      {
        id: "review",
        title: "Invite a reviewer",
        body: "Send for review, add a reviewer by name and email and read the email preview. Nothing is actually sent. Open the shareable link as that reviewer and approve under their name.",
        href: "/quote-to-cash/contracts",
        cta: "Open Contracts",
        seconds: 20,
      },
      {
        id: "sign",
        title: "Sign it",
        body: "Draw your signature, or use your typed name if you prefer the keyboard. The signature stores a hash of exactly what you saw and refuses if the document changed.",
        href: "/quote-to-cash/contracts",
        cta: "Open Contracts",
        seconds: 15,
      },
      {
        id: "amend",
        title: "Amend what was sold",
        body: "From a signed contract, start an amendment: change quantities, upgrade or remove items. The change is prorated for the rest of the term and priced in the order's own currency. Signing it updates the assets and keeps a revision history.",
        href: "/quote-to-cash/amendments",
        cta: "Open Amendments",
        seconds: 25,
      },
      {
        id: "tasks",
        title: "Work from your task list",
        body: "Tasks mixes items you write with Needs attention items derived from your records: an order with no contract, a contract waiting to be signed, a renewal due within 90 days. They clear themselves when the record moves on.",
        href: "/quote-to-cash/tasks",
        cta: "Open Tasks",
        seconds: 20,
      },
      {
        id: "obligations",
        title: "Track what was promised after signature",
        body: "Obligations hold post-signature commitments and anything ad hoc, linked to any record. Flows route the work with if-this-then-that rules: sign a contract and the kickoff, first invoice and renewal notice appear on their own, and overdue high priority items escalate. The run log shows every rule that fired.",
        href: "/quote-to-cash/obligations",
        cta: "Open Obligations",
        seconds: 30,
      },
      {
        id: "search",
        title: "Find anything with Ctrl or Cmd+K",
        body: "Search accounts, orders, contracts, assets, amendments, tasks, obligations and products from any page. With nothing typed you get your recent records. Arrow keys and Enter are all you need.",
        href: "/quote-to-cash/orders",
        cta: "Open Orders",
        seconds: 15,
      },
      {
        id: "notes",
        title: "Notes and a timeline on every record",
        body: "Open any record and look at Notes and activity: when it was created, status changes, signatures, linked tasks you completed, and notes you add yourself.",
        href: "/quote-to-cash/orders",
        cta: "Open Orders",
        seconds: 20,
      },
      {
        id: "bin",
        title: "Delete safely, then restore",
        body: "Deleting an order or account moves it, and what depends on it, to the Recycle bin with an Undo. Signed and active records are protected. Restore needs the parent restored first, so nothing is orphaned.",
        href: "/quote-to-cash/bin",
        cta: "Open Recycle bin",
        seconds: 20,
      },
      {
        id: "settings",
        title: "Make it yours, take your data",
        body: "Settings has light, dark and system themes, a default list density, switches for the assistant and API panel, and Export all data to download your whole session as JSON.",
        href: "/quote-to-cash/settings",
        cta: "Open Settings",
        seconds: 15,
      },
      {
        id: "reports",
        title: "Build a report and pin it to a dashboard",
        body: 'Open Reports, pick Orders by stage and change it: add a grouping, a second measure or a filter, switch the chart, then Save as to keep your copy and Add to dashboard to pin it. Matrix reports put one field across the top and another down the side with totals, and any bar or slice drills into the records behind it. You can also ask the assistant for "closed won by industry" and it builds, runs and saves the same report.',
        href: "/quote-to-cash/reports",
        cta: "Open Reports",
        seconds: 40,
      },
      {
        id: "admin",
        title: "Configure it without code",
        body: "Admin has the Object Manager (your own objects with typed fields that get a list, record pages, an API, a sidebar tab and report type), a drag and drop Navigation editor, and a Workflow builder that runs on your records. Create the example Installation object and it appears everywhere at once.",
        href: "/quote-to-cash/admin",
        cta: "Open Admin",
        seconds: 40,
      },
      {
        id: "access",
        title: "Run as another profile",
        body: "Use Run as in the top bar to become a named person: two Sales Reps, a Sales Manager, Customer Support or a Read Only user. Records have owners, so as a rep you can read a colleague's order but not change it, and My orders and the dashboard Records filter narrow to yours. Buttons that profile may not use are disabled with the reason, the sidebar shrinks to what it can read, and the API refuses the rest, the assistant included. Under Admin, Profiles and permission sets you can build a permission set that adds one permission and see it take effect. Switch back to System Administrator to continue.",
        href: "/quote-to-cash/admin/access",
        cta: "Open Profiles",
        seconds: 40,
      },
      {
        id: "api",
        title: "Watch the API and ask the assistant",
        body: "Open the API call panel at the bottom of any Quote-to-Cash page to see each request, response and timing. Try the assistant too: it can search, list and create tasks, but signing and amending always need your click.",
        href: "/quote-to-cash/amendments",
        cta: "Open Amendments",
        seconds: 20,
      },
    ],
  },
  {
    id: "family",
    title: "Family Tree, about 2 minutes",
    steps: [
      {
        id: "sample",
        title: "Explore the sample family",
        body: "A fictional family with a remarriage, half-siblings and adoptions. Drag to pan, scroll to zoom, or use the arrow keys between people.",
        href: "/family-tree",
        cta: "Open the tree",
        seconds: 20,
      },
      {
        id: "relate",
        title: "Ask how two people are related",
        body: "Open the Relationship tab, pick two people and read the answer, for example a first cousin once removed.",
        href: "/family-tree",
        cta: "Open the tree",
        seconds: 20,
      },
      {
        id: "time",
        title: "See the family over time",
        body: "Open Timeline for life spans and events by decade. Click a bar to center the tree on that person. Use Expand all, Collapse all or the generation stepper to show only as much of the tree as you want.",
        href: "/family-tree",
        cta: "Open the tree",
        seconds: 20,
      },
      {
        id: "link",
        title: "Link two people",
        body: "Open the Builder tab, read the sentence (A is the parent of B), and add the link. Loops and duplicates are refused before anything changes, and Undo still works.",
        href: "/family-tree",
        cta: "Open the tree",
        seconds: 15,
      },
      {
        id: "sources",
        title: "Sources, confidence and living people",
        body: "Load the Sourced sample. Each fact has a confidence tier and a source, and the Checks tab flags a fact marked confirmed on a secondary source. Mark someone as living and their details disappear from the screen and from every export.",
        href: "/family-tree",
        cta: "Open the tree",
        seconds: 25,
      },
      {
        id: "private",
        title: "Check where your data goes",
        body: "Add someone. Nothing is sent anywhere: it is saved in your browser, and Clear all my data removes it. Export GEDCOM or JSON to keep a copy.",
        href: "/family-tree",
        cta: "Open the tree",
        seconds: 20,
      },
    ],
  },
];

export const totalSeconds = (t: TourDef) => t.steps.reduce((n, s) => n + s.seconds, 0);
