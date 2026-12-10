import "server-only";
import { z } from "zod";
import { ApiError } from "@/lib/api/errors";
import { defineEndpoint, json } from "@/lib/api/endpoint";
import { sampleLoaded } from "@/lib/api/responses/setup";
import { seedSample } from "@/lib/seed";

/** POST /api/v1/samples: load an example dataset into this session (once per kind). */
export const loadSample = defineEndpoint({
  name: "samples.load",
  method: "POST",
  path: "/api/v1/samples",
  output: sampleLoaded,
  input: z.strictObject({ kind: z.enum(["portfolio", "large-order", "deals"]) }),
  async run(ctx, input) {
    const r = await seedSample(ctx, input.kind);
    if (!r)
      throw new ApiError(
        409,
        "already_loaded",
        "This example is already loaded in your session. Reset to blank to load it again.",
      );
    return json(r, 201);
  },
});
