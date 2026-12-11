import "@/lib/zod-config";
import { z } from "zod";
import { OWNED_KINDS } from "@/lib/access/model";
import { PAYMENT_TERMS } from "@/lib/accounts/schema";
import { currency, isoTime, named } from "./kit";

/* Access, navigation, sample data, integrations, ownership, webhooks, shared workspaces and export. */

/** Set by the store on every write; records saved before it was have none. */
const storedRev = z.number().int().optional();

/* Access */

const permissionSetFields = {
  id: z.string(),
  name: z.string(),
  description: z.string(),
  permissions: z.array(z.string()).describe('Permission ids such as "order:edit".'),
};
const permissionSet = named("PermissionSet", z.strictObject(permissionSetFields));
export const storedPermissionSet = named(
  "SavedPermissionSet",
  z.strictObject({ ...permissionSetFields, createdAt: isoTime, rev: storedRev }),
);
export const permissionSetList = z.strictObject({ data: z.array(permissionSet) });
export const accessView = named(
  "Access",
  z.strictObject({
    profile: z.string().describe("The profile this session runs as."),
    user: z.string().describe("The person this session runs as; their profile is `profile`."),
    users: z.array(
      named("DemoUser", z.strictObject({ id: z.string(), name: z.string(), profile: z.string() })),
    ),
    sets: z.array(z.string()).describe("Permission set ids assigned on top of the profile."),
    permissions: z.array(z.string()).describe("Everything the profile and sets allow, sorted."),
    profiles: z.array(
      named(
        "Profile",
        z.strictObject({
          id: z.string(),
          label: z.string(),
          description: z.string(),
          permissions: z.array(z.string()),
        }),
      ),
    ),
    permissionSets: z.array(permissionSet),
  }),
  "Who this session runs as, what that allows, and the profiles and sets to choose from.",
);

/* Navigation */

export const navigation = named(
  "Navigation",
  z.strictObject({
    config: z.strictObject({
      order: z.array(z.string()).describe("Item keys, first to last."),
      hidden: z.array(z.string()),
      labels: z.record(z.string(), z.string()).describe("Item key to the label shown instead."),
    }),
    items: z.array(
      named(
        "NavItem",
        z.strictObject({
          key: z.string(),
          href: z.string(),
          label: z.string(),
          icon: z.enum([
            "overview",
            "reports",
            "accounts",
            "orders",
            "catalog",
            "contracts",
            "assets",
            "amendments",
            "obligations",
            "tasks",
            "bin",
            "settings",
            "object",
          ]),
          hidden: z.boolean(),
          defaultLabel: z.string().describe("The label before any rename."),
          custom: z.boolean().describe("A custom object's list, not a standard page."),
        }),
      ),
    ),
    customized: z.boolean(),
  }),
  "The navigation as configured, and every item resolved in order.",
);

/* Sample data */

export const sampleLoaded = z.strictObject({
  accountIds: z.array(z.string()),
  orderIds: z.array(z.string()),
});

/* CRM and ERP sync */

const amount = z.number().describe("Major units, for example 1250.5.");
const request = z.strictObject({
  method: z.string(),
  url: z.string(),
  headers: z.strictObject({ Authorization: z.string(), "Content-Type": z.string() }),
});
export const syncPreview = z.strictObject({
  crm: named(
    "CrmOpportunity",
    z.strictObject({
      sobject: z.literal("Opportunity"),
      operation: z.literal("upsert"),
      externalIdField: z.string(),
      externalId: z.string(),
      record: z.strictObject({
        Name: z.string(),
        AccountExternalId__c: z.string(),
        StageName: z.string(),
        CloseDate: z.string(),
        Amount: amount,
        CurrencyIsoCode: currency,
        Type: z.enum(["New Business", "Existing Business"]),
        Description: z.string(),
        OpportunityLineItems: z.array(
          z.strictObject({
            ProductCode: z.string(),
            Name: z.string(),
            Quantity: z.number(),
            TotalPrice: amount,
            UnitPrice: amount,
            Description: z.string(),
          }),
        ),
      }),
    }),
    "The order as a CRM opportunity upsert.",
  ),
  erp: named(
    "ErpSalesOrder",
    z.strictObject({
      recordType: z.literal("salesOrder"),
      operation: z.literal("create"),
      externalId: z.string(),
      body: z.strictObject({
        tranId: z.string(),
        tranDate: z.string(),
        entity: z.strictObject({ externalId: z.string(), refName: z.string() }),
        currency: z.strictObject({ refName: currency }),
        terms: z.strictObject({ refName: z.enum(PAYMENT_TERMS) }),
        orderStatus: z.strictObject({
          id: z.enum(["A", "B"]),
          refName: z.enum(["Pending Approval", "Pending Fulfillment"]),
        }),
        memo: z.string(),
        item: z.strictObject({
          items: z.array(
            z.strictObject({
              item: z.strictObject({ externalId: z.string(), refName: z.string() }),
              quantity: z.number(),
              amount,
              rate: amount,
              description: z.string(),
            }),
          ),
        }),
      }),
    }),
    "The order as an ERP sales order.",
  ),
  auth: z
    .strictObject({
      note: z.string(),
      token: z.strictObject({ method: z.string(), url: z.string(), body: z.string() }),
      request: z.strictObject({ crm: request, erp: request }),
      idempotency: z.string(),
    })
    .describe("How a real integration would authenticate. The hosts are fictional."),
});
export const syncSent = z.strictObject({
  sent: z.array(z.enum(["crm.opportunity.upsert", "erp.sales_order.create"])),
  target: z.literal("Demo inbox"),
});

/* Ownership */

export const transferred = z.strictObject({
  owner: z.string(),
  ownerName: z.string(),
  moved: z
    .array(z.strictObject({ kind: z.enum(OWNED_KINDS), id: z.string() }))
    .describe("Records whose owner changed; those the person already owned are left out."),
});

/* Webhooks */

export const webhookDeliveries = z.strictObject({
  data: z.array(
    named(
      "WebhookDelivery",
      z.strictObject({
        id: z.string(),
        at: isoTime,
        flowName: z.string(),
        target: z.string().describe('"Demo inbox", or the host the request went to.'),
        outcome: z.enum(["delivered", "failed"]),
        httpStatus: z.number().int().optional(),
        error: z.string().optional(),
        signature: z.string(),
        timestamp: z.string(),
        body: z.string(),
      }),
      "One signed delivery, newest first.",
    ),
  ),
  allowedHosts: z.array(z.string()).describe("Hosts a flow's webhook may call besides the inbox."),
});

/* Shared workspace */

export const workspaceState = z.strictObject({
  shared: z.boolean(),
  rev: z.string().describe("Changes when another device writes; empty when not shared."),
  peers: z.array(z.strictObject({ name: z.string() })).describe("Other devices here now."),
});
export const workspaceCode = z.strictObject({
  code: z.string(),
  expiresInSeconds: z.number().int(),
});
export const workspaceJoined = z.strictObject({ joined: z.literal(true) });
export const workspaceLeft = z.strictObject({ left: z.literal(true) });

/* Export */

export const exportAll = z.strictObject({
  exportedAt: isoTime,
  notice: z.string(),
  counts: z.record(z.string(), z.number().int()).describe("Records per list."),
  records: z
    .record(z.string(), z.array(z.looseObject({ id: z.string(), createdAt: isoTime })))
    .describe(
      "Every live record by list (accounts, orders, contracts and so on), as the store keeps it.",
    ),
});
