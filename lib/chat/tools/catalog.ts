import "server-only";
import { SHARED_TOOLS } from "@/lib/dealdesk/tool-core";
import { chatTool } from "./core";
import type { Kit } from "./kit";

/** The product catalog: search, configure, price a line, read a product. Defined in tool-core. */
export function catalogTools(k: Kit) {
  return {
    search_catalog: chatTool(k, SHARED_TOOLS.search_catalog),
    configure_product: chatTool(k, SHARED_TOOLS.configure_product),
    price_line: chatTool(k, SHARED_TOOLS.price_line),
    get_product: chatTool(k, SHARED_TOOLS.get_product),
  };
}
