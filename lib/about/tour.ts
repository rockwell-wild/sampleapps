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
    title: "Quote-to-Cash, about 2 minutes",
    steps: [
      {
        id: "account",
        title: "Meet the account",
        body: "A fictional customer is created for your session. Notice there is no login: a signed anonymous cookie scopes your data for 24 hours.",
        href: "/quote-to-cash/account",
        cta: "Open Account",
        seconds: 10,
      },
      {
        id: "catalog",
        title: "Configure a product",
        body: "Open a product and change options. The rules engine disables impossible combinations and explains why. The price trace shows every step, in exact integer math.",
        href: "/quote-to-cash/catalog",
        cta: "Open Catalog",
        seconds: 30,
      },
      {
        id: "order",
        title: "Add it to an order",
        body: "Add the configured line. Quantity breaks and discounts show in the trace, and the total always equals the sum of its parts.",
        href: "/quote-to-cash/orders",
        cta: "Open Orders",
        seconds: 15,
      },
      {
        id: "contract",
        title: "Generate a contract and redline it",
        body: "Generate the contract from the order, then edit a clause. Changes appear as tracked changes you can accept or reject.",
        href: "/quote-to-cash/contracts",
        cta: "Open Contracts",
        seconds: 30,
      },
      {
        id: "sign",
        title: "Sign it",
        body: "Send for signature and sign. The signature stores a hash of exactly what you saw and refuses if the document changed.",
        href: "/quote-to-cash/contracts",
        cta: "Open Contracts",
        seconds: 15,
      },
      {
        id: "api",
        title: "Watch the API",
        body: "Open the API call panel at the bottom of any Quote-to-Cash page to see each request, response and timing. Try the assistant too: sign and amend always need your click.",
        href: "/quote-to-cash/amendments",
        cta: "Open Amendments",
        seconds: 20,
      },
    ],
  },
  {
    id: "family",
    title: "Family Tree, about 1 minute",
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
