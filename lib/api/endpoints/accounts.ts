import "server-only";
import { z } from "zod";
import { accountDomain, generateAccountFields } from "@/lib/accounts/generate";
import { accountPatchSchema, type Account } from "@/lib/accounts/schema";
import { notFound, ApiError } from "@/lib/api/errors";
import { defineEndpoint, json } from "@/lib/api/endpoint";
import { getRecord, listRecords, newId, putRecord, expectRev } from "@/lib/data/records";
import { seedSampleHistory } from "@/lib/seed";
import { paginate, pageParams } from "@/lib/data/page";
import { account, accountPage } from "@/lib/api/responses/commerce";

const MAX_ACCOUNTS = 20;
const now = () => new Date().toISOString();

export const listAccounts = defineEndpoint({
  name: "accounts.list",
  method: "GET",
  path: "/api/v1/accounts",
  output: accountPage,
  input: z.strictObject(pageParams),
  async run(ctx, input) {
    return json(paginate(await listRecords<Account>(ctx, "account"), input));
  },
});

export const getAccount = defineEndpoint({
  name: "accounts.get",
  method: "GET",
  path: "/api/v1/accounts/:id",
  output: account,
  async run(ctx) {
    const a = await getRecord<Account>(ctx, "account", ctx.params.id!);
    if (!a) throw notFound("Account");
    return json(a);
  },
});

/** Create a new account with generated fictional data. A custom seed makes it reproducible. */
export const createAccount = defineEndpoint({
  name: "accounts.create",
  method: "POST",
  path: "/api/v1/accounts",
  output: account,
  input: z.strictObject({
    seed: z.string().trim().min(1).max(40).optional(),
    /** Also seed a prior customer with a signed, active contract and assets (once per session). */
    withSampleHistory: z.boolean().optional(),
  }),
  async run(ctx, input) {
    const existing = await listRecords<Account>(ctx, "account");
    if (existing.length >= MAX_ACCOUNTS)
      throw new ApiError(409, "limit_reached", `At most ${MAX_ACCOUNTS} accounts per demo session`);
    // Seed first so the visitor's own account sorts last and stays "the current account".
    if (input.withSampleHistory) await seedSampleHistory(ctx);
    const seed = input.seed ?? crypto.randomUUID().slice(0, 8);
    const t = now();
    const account: Account = {
      id: newId("acc"),
      seed,
      rev: 1,
      createdAt: t,
      updatedAt: t,
      ...generateAccountFields(seed),
    };
    await putRecord(ctx, "account", account, true);
    return json(account, 201);
  },
});

export const patchAccount = defineEndpoint({
  name: "accounts.patch",
  method: "PATCH",
  path: "/api/v1/accounts/:id",
  output: account,
  input: accountPatchSchema,
  async run(ctx, input) {
    const a = await getRecord<Account>(ctx, "account", ctx.params.id!);
    if (!a) throw notFound("Account");
    expectRev(ctx, "account", a, input.rev);
    const { rev: _rev, address, billingContact, ...rest } = input;
    void _rev;
    const updated: Account = {
      ...a,
      ...rest,
      address: { ...a.address, ...address },
      billingContact: { ...a.billingContact, ...billingContact },
      rev: a.rev + 1,
      updatedAt: now(),
    };
    // A rename moves a generated contact email to the new name's domain. An email the user typed is kept.
    if (rest.name && rest.name !== a.name && billingContact?.email === undefined) {
      const at = a.billingContact.email.lastIndexOf("@");
      if (at > 0 && a.billingContact.email.slice(at + 1) === accountDomain(a.name))
        updated.billingContact.email = `${a.billingContact.email.slice(0, at)}@${accountDomain(rest.name)}`;
    }
    await putRecord(ctx, "account", updated, false);
    return json(updated);
  },
});

/** Replace all generated fields with a fresh random draw (same id). */
export const regenerateAccount = defineEndpoint({
  name: "accounts.regenerate",
  method: "POST",
  path: "/api/v1/accounts/:id/regenerate",
  output: account,
  async run(ctx) {
    const a = await getRecord<Account>(ctx, "account", ctx.params.id!);
    if (!a) throw notFound("Account");
    const seed = crypto.randomUUID().slice(0, 8);
    const updated: Account = {
      ...a,
      ...generateAccountFields(seed),
      seed,
      rev: a.rev + 1,
      updatedAt: now(),
    };
    await putRecord(ctx, "account", updated, false);
    return json(updated);
  },
});
