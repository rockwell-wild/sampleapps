import "server-only";
import { tool } from "ai";
import { z } from "zod";
import {
  accountFieldsSchema,
  addressSchema,
  billingContactSchema,
  type Account,
} from "@/lib/accounts/schema";
import { createAccount, getAccount, patchAccount } from "@/lib/api/endpoints/accounts";
import { accountCard, accountView } from "../summarize";
import { type Kit, asId, type Body } from "./kit";

/** Editable account fields, all optional (the PATCH handler re-validates strictly). At least one is required. */
const accountChangesSchema = z
  .strictObject({
    name: accountFieldsSchema.shape.name.optional(),
    industry: accountFieldsSchema.shape.industry.optional(),
    paymentTerms: accountFieldsSchema.shape.paymentTerms.optional(),
    currency: accountFieldsSchema.shape.currency.optional(),
    customerType: accountFieldsSchema.shape.customerType.optional(),
    address: addressSchema.partial().optional(),
    billingContact: billingContactSchema.partial().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Provide at least one field to change");

/** Accounts: create, edit and read. */
export function accountsTools(k: Kit) {
  const { guarded, call } = k;
  return {
    create_account: tool({
      description:
        "Create a new fictional customer account with generated data. Optionally pass a seed for reproducible data.",
      inputSchema: z.strictObject({ seed: z.string().trim().min(1).max(40).optional() }),
      execute: guarded(async (i: { seed?: string }) =>
        call<Account>(createAccount, i, {}, (a) => ({
          data: accountView(a),
          card: accountCard(a),
        })),
      ),
    }),

    update_account: tool({
      description: "Edit fields of an existing account. Only include the fields to change.",
      inputSchema: z.strictObject({ accountId: asId.account, changes: accountChangesSchema }),
      execute: guarded(async (i: { accountId: string; changes: Body }) =>
        call<Account>(patchAccount, i.changes, { id: i.accountId }, (a) => ({
          data: accountView(a),
          card: accountCard(a),
        })),
      ),
    }),

    get_account: tool({
      description: "Read one account.",
      inputSchema: z.strictObject({ accountId: asId.account }),
      execute: guarded(async (i: { accountId: string }) =>
        call<Account>(getAccount, undefined, { id: i.accountId }, (a) => ({
          data: accountView(a),
          card: accountCard(a),
        })),
      ),
    }),
  };
}
