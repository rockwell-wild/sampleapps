import { getProduct } from "@/lib/catalog";
import type { Order } from "@/lib/orders/types";
import type { Clause } from "./clauses";

/**
 * Optional clauses a user can pick when generating a contract. They are inserted into the Master
 * Services Agreement (before Governing Law) with the same strict {{variable}} filling as the
 * standard clauses. Shared by the picker UI, the API validation and the generator.
 */

export interface OptionalTerm extends Clause {
  summary: string;
  /** Pre-selected when the order contains a product in one of these categories. */
  recommendedFor?: Array<"Software" | "Services" | "Hardware" | "Support">;
}

export const OPTIONAL_TERMS: OptionalTerm[] = [
  {
    id: "auto-renewal",
    title: "Automatic Renewal",
    summary: "Renews for the same period unless either side gives 60 days' notice.",
    recommendedFor: ["Software"],
    body: [
      "At the end of the initial term of {{termLength}}, this Agreement renews for successive periods of the same length unless either party gives written notice of non-renewal at least sixty (60) days before the end of the then-current period.",
    ],
  },
  {
    id: "renewal-price-cap",
    title: "Renewal Price Protection",
    summary: "Caps fee increases at renewal at 5%.",
    recommendedFor: ["Software"],
    body: [
      "Provider will not increase the fees for any renewal period by more than five percent (5%) over the fees for the immediately preceding period, and will give {{customerName}} written notice of any increase at least ninety (90) days before renewal.",
    ],
  },
  {
    id: "termination-convenience",
    title: "Termination for Convenience",
    summary: "Customer may end the agreement on 30 days' notice; prepaid fees are not refunded.",
    body: [
      "{{customerName}} may terminate this Agreement for any reason on thirty (30) days' written notice. Fees already paid or due for the period up to the termination date remain payable and are not refunded.",
    ],
  },
  {
    id: "sla",
    title: "Service Levels",
    summary: "99.9% monthly availability with service credits.",
    recommendedFor: ["Software", "Support"],
    body: [
      "Provider will make the hosted services available at least 99.9% of the time in each calendar month, excluding scheduled maintenance announced at least forty-eight (48) hours in advance.",
      "If availability in a month falls below 99.9%, {{customerName}} will receive a service credit of 10% of that month's fees; below 99.0%, 25%. Credits are the sole remedy for failing to meet this service level.",
    ],
  },
  {
    id: "data-protection",
    title: "Data Protection",
    summary:
      "Provider processes personal data only on instructions, with safeguards and breach notice.",
    recommendedFor: ["Software", "Services"],
    body: [
      "Provider will process personal data of {{customerName}} only to provide the services and on {{customerName}}'s documented instructions, will apply appropriate technical and organizational safeguards, and will notify {{customerName}} of a confirmed personal data breach without undue delay and within seventy-two (72) hours.",
    ],
  },
  {
    id: "ip-indemnity",
    title: "Intellectual Property Indemnity",
    summary: "Provider defends claims that the services infringe third-party IP.",
    body: [
      "Provider will defend {{customerName}} against a third-party claim that the services, as delivered, infringe that party's intellectual property rights, and will pay the damages and costs finally awarded, provided {{customerName}} promptly notifies Provider of the claim and cooperates in its defense.",
    ],
  },
  {
    id: "hardware-warranty",
    title: "Hardware Delivery and Warranty",
    summary: "Delivery, risk of loss, and a 12 month hardware warranty.",
    recommendedFor: ["Hardware"],
    body: [
      "Provider will deliver hardware to the address in the Order Form. Risk of loss passes to {{customerName}} on delivery.",
      "Provider warrants that hardware will be free from defects in materials and workmanship for twelve (12) months after delivery and will repair or replace defective hardware reported within that period.",
    ],
  },
  {
    id: "support-terms",
    title: "Support",
    summary: "Business-hours support with target response times.",
    recommendedFor: ["Support"],
    body: [
      "Provider will provide support during business hours, with a target first response of four (4) business hours for urgent issues and one (1) business day for all other issues.",
    ],
  },
  {
    id: "non-solicitation",
    title: "Non-Solicitation",
    summary: "Neither party hires the other's staff during the term and for 12 months.",
    body: [
      "During the term and for twelve (12) months afterwards, neither party will solicit for employment any employee of the other party who worked on the services, other than through general advertising not targeted at those employees.",
    ],
  },
  {
    id: "insurance",
    title: "Insurance",
    summary: "Provider maintains commercial general and professional liability cover.",
    body: [
      "Provider will maintain commercial general liability and professional liability insurance with reputable insurers throughout the term and will provide a certificate of insurance on request.",
    ],
  },
  {
    id: "force-majeure",
    title: "Force Majeure",
    summary: "Neither side is liable for events beyond its reasonable control.",
    body: [
      "Neither party is liable for a delay or failure to perform (other than payment) caused by events beyond its reasonable control, provided it notifies the other party promptly and resumes performance as soon as practicable.",
    ],
  },
  {
    id: "publicity",
    title: "Publicity",
    summary: "Provider may name the customer as a reference.",
    body: [
      "{{customerName}} agrees that Provider may identify it as a customer in Provider's customer lists and marketing materials, using its name only, and may withdraw this permission at any time by written notice.",
    ],
  },
];

export const TERM_IDS = OPTIONAL_TERMS.map((t) => t.id) as [string, ...string[]];

export function getTerm(id: string): OptionalTerm | undefined {
  return OPTIONAL_TERMS.find((t) => t.id === id);
}

/** Terms that suit the order, based on the categories of the products on it. */
export function recommendedTermIds(order: Pick<Order, "lines">): string[] {
  const cats = new Set(order.lines.map((l) => getProduct(l.productId)?.category).filter(Boolean));
  return OPTIONAL_TERMS.filter((t) => t.recommendedFor?.some((c) => cats.has(c))).map((t) => t.id);
}
