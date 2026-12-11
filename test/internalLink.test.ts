import { describe, expect, it } from "vitest";
import { internalLinkHtml as internalLink } from "../src/api/showApi";

describe("internalLink()", () => {
  it("escapes quotes in file names so attributes are not broken", () => {
    const html = internalLink("Dreo 43\" Series 5", "household/Dreo 43\" Series 5", "Dreo");

    expect(html).toContain(`data-href="Dreo 43&quot; Series 5" href="household/Dreo 43&quot; Series 5" class=`);
  });

  it("escapes ampersands and angle brackets", () => {
    const html = internalLink("A & <B>", "x/A & <B>", "label");

    expect(html).toContain(`data-href="A &amp; &lt;B&gt;" href="x/A &amp; &lt;B&gt;"`);
  });

  it("preserves HTML in display and emits balanced tags", () => {
    const html = internalLink("Foo", "x/Foo", "<code>Foo</code>");

    expect(html).toContain("><code>Foo</code></a></span>");
    expect(html.match(/<span/g)).toHaveLength(1);
  });
});
