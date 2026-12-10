import { z } from "zod";
import { BODY_LIMITS } from "@/lib/rate-limit/policies";
import { namedSchemas, type SchemaMeta } from "./responses/kit";

/**
 * Builds the OpenAPI 3.1 description of `/api/v1` from the endpoint definitions themselves: paths and
 * methods from `defineEndpoint`, request bodies and query strings from their strict zod schemas
 * (`z.toJSONSchema`), success bodies from their `output` schemas (`lib/api/responses/`), and the
 * permission each needs from `lib/access/rules.ts`. Errors share one envelope. An endpoint without an
 * `output` schema is described by shape only (a page, or an object).
 *
 * `public/openapi.json` is this output; `tests/unit/openapi.test.ts` fails when it is out of date
 * (`npm run openapi` rewrites it).
 */

export interface DocEndpoint {
  name: string;
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  path: string;
  input?: z.ZodType;
  output?: z.ZodType;
  maxBodyBytes?: number;
}

type Json = Record<string, unknown>;

const WRITES = new Set(["POST", "PATCH", "PUT", "DELETE"]);

/** `/api/v1/orders/:id` becomes `/api/v1/orders/{id}`. */
export const openApiPath = (path: string) => path.replace(/:(\w+)/g, "{$1}");

const pathParams = (path: string) => [...path.matchAll(/:(\w+)/g)].map((m) => m[1]!);

/** "orders.addLine" becomes "OrdersAddLineResponse". */
const responseId = (name: string) =>
  `${name
    .split(/[._]/)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join("")}Response`;

/**
 * The success schemas as components: every named schema, plus one per endpoint whose `output` is not
 * named. Returns the components and the component each endpoint answers with.
 */
function responseComponents(endpoints: DocEndpoint[]) {
  const registry = z.registry<SchemaMeta>();
  for (const [schema, meta] of namedSchemas) registry.add(schema, meta);
  const ids = new Map<string, string>();
  for (const ep of endpoints) {
    if (!ep.output) continue;
    const meta = registry.get(ep.output);
    if (meta) ids.set(ep.name, meta.id);
    else {
      const id = responseId(ep.name);
      registry.add(ep.output, { id });
      ids.set(ep.name, id);
    }
  }
  const { schemas } = z.toJSONSchema(registry, {
    io: "output",
    unrepresentable: "any",
    uri: (id) => `#/components/schemas/${id}`,
    // `z.number().int()` bounds itself to safe integers: true of every JSON number a client parses.
    override: ({ jsonSchema: j }) => {
      if (j.minimum === Number.MIN_SAFE_INTEGER) delete j.minimum;
      if (j.maximum === Number.MAX_SAFE_INTEGER) delete j.maximum;
    },
  }) as { schemas: Record<string, Json> };
  const out: Record<string, Json> = {};
  for (const id of Object.keys(schemas).sort()) {
    const { $schema: _s, $id: _i, ...rest } = schemas[id]!;
    void _s;
    void _i;
    out[id] = rest;
  }
  return { schemas: out, ids };
}

function jsonSchema(schema: z.ZodType): Json {
  const s = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as Json;
  delete s.$schema;
  return s;
}

/** "orders.addLine" becomes "Orders: add line". */
function summary(name: string): string {
  const parts = name.split(".");
  const area = parts.slice(0, -1).join(" ");
  const action = parts
    .at(-1)!
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase();
  return `${area.charAt(0).toUpperCase()}${area.slice(1)}: ${action}`;
}

const error = (description: string) => ({
  description,
  content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
});

/** Responses every endpoint can give, whatever it does: defined once, referenced by every operation. */
const COMMON_ERRORS = {
  Unauthorized: ["401", error("No valid session (`no_session`).")],
  Forbidden: [
    "403",
    error(
      "The profile chosen with Run as lacks the permission (`forbidden`), the record belongs to someone else, or the request came from another site (`bad_origin`).",
    ),
  ],
  Invalid: [
    "422",
    error(
      "The input failed validation (`validation_failed`); `details` lists the field errors. Unknown keys are refused.",
    ),
  ],
  RateLimited: ["429", error("A rate limit was reached (`rate_limited`); see `Retry-After`.")],
  Internal: ["500", error("Unexpected failure (`internal_error`).")],
  Unavailable: [
    "503",
    error("The store or a required secret is not configured (`not_configured`)."),
  ],
} as const;

const WRITE_ERRORS = {
  BadRequest: [
    "400",
    error(
      "The body is not JSON (`invalid_json`), or the `Idempotency-Key` is malformed (`invalid_idempotency_key`).",
    ),
  ],
  Conflict: [
    "409",
    error(
      "A conflict: the record changed (`conflict`), a limit was reached (`limit_reached`), or a request with the same `Idempotency-Key` is still running (`idempotency_in_progress`).",
    ),
  ],
  TooLarge: ["413", error("The body is larger than this endpoint accepts (`payload_too_large`).")],
  WrongType: [
    "415",
    error("The body is not sent as `application/json` (`unsupported_media_type`)."),
  ],
} as const;

const NOT_FOUND = { NotFound: ["404", error("The record does not exist (`not_found`).")] } as const;

type Named = Record<string, readonly [string, unknown]>;
const refs = (set: Named) =>
  Object.fromEntries(
    Object.entries(set).map(([name, [status]]) => [
      status,
      { $ref: `#/components/responses/${name}` },
    ]),
  );
const definitions = (...sets: Named[]) =>
  Object.fromEntries(sets.flatMap((set) => Object.entries(set).map(([name, [, r]]) => [name, r])));

export function buildOpenApi(
  endpoints: DocEndpoint[],
  rules: Record<string, string | null>,
  version: string,
): Json {
  const paths: Record<string, Record<string, Json>> = {};
  const typed = responseComponents(endpoints);
  for (const ep of [...endpoints].sort(
    (a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method),
  )) {
    const write = WRITES.has(ep.method);
    const input = ep.input ? jsonSchema(ep.input) : undefined;
    const props = (input?.properties ?? {}) as Record<string, Json>;
    const required = new Set((input?.required as string[] | undefined) ?? []);
    const paginated = ep.method === "GET" && "cursor" in props;
    const rule = rules[ep.name];

    const parameters: Json[] = pathParams(ep.path).map((name) => ({
      name,
      in: "path",
      required: true,
      schema: { type: "string" },
    }));
    if (!write && input)
      for (const [name, schema] of Object.entries(props))
        parameters.push({ name, in: "query", required: required.has(name), schema });
    if (write) parameters.push({ $ref: "#/components/parameters/IdempotencyKey" });

    const op: Json = {
      operationId: ep.name,
      summary: summary(ep.name),
      tags: [ep.name.split(".")[0]],
      description: [
        rule === undefined
          ? "Permission: System Administrator only (no rule)."
          : rule === null
            ? "Open to every profile."
            : rule === "dynamic"
              ? "Permission: checked per record kind inside the handler."
              : `Permission: \`${rule}\`.`,
        paginated
          ? "Paginated: oldest first by `createdAt`, then `id`. Pass `nextCursor` back as `cursor` until it is `null`."
          : "",
      ]
        .filter(Boolean)
        .join(" "),
      "x-permission": rule ?? null,
      ...(parameters.length ? { parameters } : {}),
      ...(write && input
        ? {
            requestBody: {
              required: true,
              content: { "application/json": { schema: input } },
            },
            "x-max-body-bytes": ep.maxBodyBytes ?? BODY_LIMITS.default,
          }
        : {}),
      responses: {
        "2XX": {
          description: paginated ? "One page of records." : "Success.",
          headers: {
            "x-request-id": { $ref: "#/components/headers/RequestId" },
            ...(write ? { "idempotent-replayed": { $ref: "#/components/headers/Replayed" } } : {}),
          },
          content: {
            "application/json": {
              schema: typed.ids.has(ep.name)
                ? { $ref: `#/components/schemas/${typed.ids.get(ep.name)}` }
                : paginated
                  ? { $ref: "#/components/schemas/Page" }
                  : { type: "object" },
            },
          },
        },
        ...(pathParams(ep.path).length ? refs(NOT_FOUND) : {}),
        ...(write ? refs(WRITE_ERRORS) : {}),
        ...refs(COMMON_ERRORS),
      },
    };
    (paths[openApiPath(ep.path)] ??= {})[ep.method.toLowerCase()] = op;
  }

  return {
    openapi: "3.1.0",
    info: {
      title: "Quote-to-Cash demo API",
      version,
      description: [
        "The REST API behind the Quote-to-Cash demo. All data is fictional and lives in an anonymous demo session for 24 hours after its last use.",
        "A session cookie is minted on the first request to `/api/*` or `/quote-to-cash`; send it back on every call. Writes must be `application/json` and accept an optional `Idempotency-Key`. Every input is validated strictly: unknown keys are refused with 422.",
        "Generated from the endpoint definitions (`lib/api/openapi.ts`). Not listed: the assistant's streaming `POST /api/chat` and the browser-only `POST /api/csp-report`.",
      ].join("\n\n"),
    },
    servers: [{ url: "/", description: "This deployment" }],
    security: [{ session: [] }],
    paths,
    components: {
      securitySchemes: {
        session: {
          type: "apiKey",
          in: "cookie",
          name: "__Host-sid",
          description:
            "Signed anonymous session id, minted automatically. Named `sid` when running locally over HTTP.",
        },
      },
      responses: definitions(NOT_FOUND, WRITE_ERRORS, COMMON_ERRORS),
      parameters: {
        IdempotencyKey: {
          name: "Idempotency-Key",
          in: "header",
          required: false,
          description:
            "8 to 128 letters, digits, dots, colons, hyphens or underscores. A retry with the same key and body gets the first response back (with `Idempotent-Replayed: true`) instead of running twice; the same key with a different body is refused (422 `idempotency_key_reused`). Kept 24 hours.",
          schema: { type: "string", pattern: "^[A-Za-z0-9_.:-]{8,128}$" },
        },
      },
      headers: {
        RequestId: {
          description: "Identifies the request in logs and in the error body.",
          schema: { type: "string" },
        },
        Replayed: {
          description:
            "`true` when this is the stored response to an earlier request with the same `Idempotency-Key`.",
          schema: { type: "string", enum: ["true"] },
        },
      },
      schemas: {
        ...typed.schemas,
        Error: {
          type: "object",
          required: ["error"],
          properties: {
            error: {
              type: "object",
              required: ["code", "message", "requestId"],
              properties: {
                code: { type: "string" },
                message: { type: "string" },
                requestId: { type: "string" },
                details: {},
              },
            },
          },
        },
        Page: {
          type: "object",
          required: ["data", "nextCursor"],
          properties: {
            data: { type: "array", items: { type: "object" } },
            nextCursor: {
              type: ["string", "null"],
              description:
                "Opaque position after the last record returned; `null` on the last page.",
            },
          },
        },
      },
    },
  };
}
