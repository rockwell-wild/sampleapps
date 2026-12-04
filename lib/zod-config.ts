import { z } from "zod";

/**
 * Zod 4 probes whether `new Function` works to build faster parsers. Under an enforced
 * Content-Security-Policy that probe is blocked and reported as a violation even though zod catches it.
 * In the browser this turns the probe off (parsing falls back to the interpreter, which is plenty for
 * the small objects validated there). Import it before any schema is created in a module that reaches
 * the client.
 */
if (typeof window !== "undefined") z.config({ jitless: true });
