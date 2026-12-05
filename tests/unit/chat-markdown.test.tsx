import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AssistantMarkdown } from "@/components/q2c/chat/markdown";
import { safeHref } from "@/lib/chat/markdown-policy";

const html = (text: string) => renderToStaticMarkup(<AssistantMarkdown text={text} />);

describe("assistant markdown: the reported case", () => {
  it("renders bold instead of showing its asterisks", () => {
    const out = html("The line is priced at **$38,016** after the volume tier.");
    expect(out).toContain("<strong>$38,016</strong>");
    expect(out).not.toContain("**");
  });
});

describe("the allowed subset", () => {
  it("italics, strikethrough, inline code", () => {
    const out = html("*net* and ~~list~~ from `get_order`");
    expect(out).toContain("<em>net</em>");
    expect(out).toContain("<del>list</del>");
    expect(out).toMatch(/<code[^>]*>get_order<\/code>/);
  });

  it("bulleted and numbered lists", () => {
    const out = html("- one\n- two\n\n1. first\n2. second");
    expect(out).toMatch(/<ul[^>]*>\s*<li>one<\/li>\s*<li>two<\/li>\s*<\/ul>/);
    expect(out).toMatch(/<ol[^>]*>\s*<li>first<\/li>/);
  });

  it("tables, inside a keyboard-scrollable region so a wide one never pushes the drawer sideways", () => {
    const out = html("| Step | Amount |\n| --- | --- |\n| List | $40,000 |\n| Tier | -$1,984 |");
    expect(out).toMatch(/<div[^>]*role="region"[^>]*><table/);
    expect(out).toMatch(/<th[^>]*>Step<\/th>/);
    expect(out).toMatch(/<td[^>]*>-\$1,984<\/td>/);
  });

  it("headings, quotes and rules lose their element but keep their words", () => {
    const out = html("# Summary\n\n> quoted\n\n---\n\nafter");
    expect(out).not.toMatch(/<h1|<blockquote|<hr/);
    expect(out).toContain("Summary");
    expect(out).toContain("quoted");
  });
});

describe("nothing unsafe gets through", () => {
  it("raw HTML is never rendered, inline or as a block", () => {
    const out = html(
      'Hi <img src=x onerror="alert(1)"> and <script>alert(2)</script>\n\n<div onclick="x()">block</div>',
    );
    expect(out).not.toMatch(/<img|<script|<div onclick|onerror|onclick/);
  });

  it("images are dropped", () => {
    expect(html("![logo](https://evil.example/x.png)")).not.toMatch(/<img|evil\.example/);
  });

  it("external, protocol-relative and script links become plain text", () => {
    for (const href of [
      "https://evil.example/login",
      "//evil.example/x",
      "javascript:alert(1)",
      "data:text/html,hi",
      "/api/v1/session/reset",
      "/quote-to-cash/../api/v1/export",
    ]) {
      const out = html(`[click here](${href})`);
      expect(out, href).not.toContain("<a");
      expect(out, href).toContain("click here");
    }
  });

  it("bare URLs are not auto-linked", () => {
    expect(html("see https://evil.example/now")).not.toContain("<a");
  });

  it("a link to a record in the app is kept", () => {
    const out = html("Open [ORD-0004](/quote-to-cash/orders/ord_ab12cd34) to review it.");
    expect(out).toMatch(/<a[^>]*href="\/quote-to-cash\/orders\/ord_ab12cd34"[^>]*>ORD-0004<\/a>/);
  });
});

describe("safeHref", () => {
  it.each([
    ["/quote-to-cash", "/quote-to-cash"],
    ["/quote-to-cash/contracts/ctr_ab12cd34", "/quote-to-cash/contracts/ctr_ab12cd34"],
    [
      "/quote-to-cash/catalog/altis-desk?build=studio",
      "/quote-to-cash/catalog/altis-desk?build=studio",
    ],
    ["/quote-to-cashX", null],
    ["/quote-to-cash/a/../../api", null],
    ["/quote-to-cash/a%2F..", null],
    ["/family-tree", null],
    ["https://sampleapps.vercel.app/quote-to-cash", null],
    ["", null],
    [undefined, null],
  ])("%s", (input, expected) => {
    expect(safeHref(input)).toBe(expected);
  });
});
