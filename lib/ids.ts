/**
 * Record ids are a three-letter prefix, an underscore and eight base-36 characters (`newId` in
 * `lib/data/records.ts`). One pattern for every check, so a page and an endpoint never disagree on
 * what an id looks like.
 */
export const ID_BODY = "[a-z0-9]{8}";

/** Pattern for one kind of id, e.g. `idPattern("ord")` matches `ord_k3x9a0zq`. */
export const idPattern = (prefix: string): RegExp => new RegExp(`^${prefix}_${ID_BODY}$`);

/** True when `v` is a string id with this prefix. */
export const isId = (prefix: string, v: unknown): v is string =>
  typeof v === "string" && idPattern(prefix).test(v);
