import { notFound } from "next/navigation";

/**
 * Any Quote-to-Cash path no other route matches. Calling `notFound()` here renders the segment's
 * not-found page inside the app shell, instead of the bare site-wide 404.
 */
export default function Missing(): never {
  notFound();
}
