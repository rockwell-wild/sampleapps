import { createRng } from "@/lib/rng";
import { INDUSTRIES, PAYMENT_TERMS, type AccountFields } from "./schema";

/**
 * Fictional account generator. Pure and deterministic for a given seed.
 * Emails use the reserved .example TLD and phone numbers use the 555-01xx fictional block.
 */

const PREFIX = [
  "Harbor",
  "Quill",
  "Alder",
  "Brightwater",
  "Cedar",
  "Driftwood",
  "Elm",
  "Fable",
  "Granite",
  "Hollow",
  "Ivory",
  "Juniper",
  "Kestrel",
  "Lumen",
  "Maple",
  "Northfield",
  "Oakridge",
  "Pebble",
  "Quarry",
  "Ridgeway",
  "Saffron",
  "Thistle",
  "Umber",
  "Vantage",
  "Willow",
];
const MIDDLE = [
  "Peak",
  "Stone",
  "Bridge",
  "Lane",
  "Forge",
  "Field",
  "Works",
  "Harvest",
  "Signal",
  "Anchor",
  "Meadow",
  "Crest",
  "Canvas",
  "Orchard",
  "Beacon",
];
const SUFFIX: Record<AccountFields["address"]["country"], string[]> = {
  US: ["Inc.", "Corp.", "LLC", "Group"],
  GB: ["Ltd", "PLC", "Group"],
  JP: ["KK", "Holdings", "Group"],
  DE: ["GmbH", "AG", "Group"],
};
const FIRST = [
  "Avery",
  "Jordan",
  "Riley",
  "Morgan",
  "Taylor",
  "Casey",
  "Quinn",
  "Rowan",
  "Sage",
  "Emerson",
  "Harper",
  "Dakota",
  "Reese",
  "Skyler",
  "Parker",
  "Finley",
];
const LAST = [
  "Alder",
  "Bennett",
  "Calloway",
  "Dunmore",
  "Ellison",
  "Fairweather",
  "Garrity",
  "Holloway",
  "Ingram",
  "Jessup",
  "Kettering",
  "Lowell",
  "Marchetti",
  "Navarro",
  "Okafor",
  "Prescott",
];
const STREET = [
  "Meridian",
  "Larkspur",
  "Foundry",
  "Tannery",
  "Riverside",
  "Orchard",
  "Station",
  "Quay",
  "Millrace",
  "Windmill",
];
const STREET_TYPE: Record<AccountFields["address"]["country"], string[]> = {
  US: ["Street", "Avenue", "Boulevard", "Way"],
  GB: ["Road", "Lane", "Street", "Close"],
  JP: ["Dori", "Machi", "Cho"],
  DE: ["Strasse", "Weg", "Allee", "Platz"],
};
const PLACES: Record<AccountFields["address"]["country"], { city: string; region: string }[]> = {
  US: [
    { city: "Alderbrook", region: "OR" },
    { city: "Fenwick Bay", region: "ME" },
    { city: "Harlow Springs", region: "TX" },
    { city: "Marlow Heights", region: "OH" },
  ],
  GB: [
    { city: "Ashbourne Vale", region: "Midshire" },
    { city: "Kingsmere", region: "Northmarch" },
    { city: "Thornby", region: "Eastwold" },
  ],
  JP: [
    { city: "Asahigaoka", region: "Kitano" },
    { city: "Minatomachi", region: "Nishiyama" },
  ],
  DE: [
    { city: "Waldenau", region: "Nordland" },
    { city: "Birkenfeld", region: "Südmark" },
    { city: "Lindenhain", region: "Westgau" },
  ],
};
const COUNTRY_CURRENCY = { US: "USD", GB: "GBP", DE: "EUR", JP: "JPY" } as const;
const PHONE_PREFIX = { US: "+1", GB: "+44", DE: "+49", JP: "+81" } as const;

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

/**
 * The fictional email domain of an account: its first two name words under the reserved `.example` TLD,
 * so "Harborline Foods Co." is `harborlinefoods.example`. Every contact of an account uses it.
 */
export const accountDomain = (accountName: string): string =>
  `${slug(accountName.split(" ").slice(0, 2).join(""))}.example`;

/**
 * @param opts.name a fixed account name. The rest is still drawn from the seed (so other fields do not
 *   change), but the contact's email domain follows this name, not the one the seed would have generated.
 */
export function generateAccountFields(
  seed: string,
  opts: { country?: AccountFields["address"]["country"]; name?: string } = {},
): AccountFields {
  const rng = createRng(`account:${seed}`);
  // New accounts default to the US (USD). The draw is kept so every later value stays the same as before.
  rng.pick(["US", "US", "US", "GB", "DE"] as const);
  const country = opts.country ?? "US";
  const generatedName = `${rng.pick(PREFIX)} ${rng.pick(MIDDLE)} ${rng.pick(SUFFIX[country])}`;
  const name = opts.name ?? generatedName;
  const place = rng.pick(PLACES[country]);
  const first = rng.pick(FIRST);
  const last = rng.pick(LAST);
  const domain = accountDomain(name);
  const postal =
    country === "US"
      ? String(rng.int(10000, 99999))
      : country === "GB"
        ? `${rng.pick(["AB", "CD", "EF", "GH"])}${rng.int(1, 9)} ${rng.int(1, 9)}${rng.pick(["XA", "XB", "XC"])}`
        : String(rng.int(10000, 99999));

  return {
    name,
    industry: rng.pick(INDUSTRIES),
    address: {
      line1: `${rng.int(10, 999)} ${rng.pick(STREET)} ${rng.pick(STREET_TYPE[country])}`,
      city: place.city,
      region: place.region,
      postalCode: postal,
      country,
    },
    billingContact: {
      name: `${first} ${last}`,
      email: `${first}.${last}@${domain}`.toLowerCase(),
      phone: `${PHONE_PREFIX[country]} 555 01${String(rng.int(0, 99)).padStart(2, "0")}`,
    },
    paymentTerms: rng.pick(PAYMENT_TERMS),
    currency: COUNTRY_CURRENCY[country],
    customerType: rng.chance(0.5) ? "new" : "existing",
  };
}
