import type { DvPage } from "../src/types";
import { describe, expect, it } from "vitest";
import { typeLabel } from "../src/api/showApi";

const page = (name: string, tags: string[]) => ({ file: { name, tags } }) as unknown as DvPage;

describe("typeLabel()", () => {
  it("uses the type tag when there is one", () => {
    expect(typeLabel(page("Product", ["#type/product", "#type"]), "product")).toBe("<code>#product</code>");
  });

  it("falls back to the kind tag when the type page is a kind definition", () => {
    expect(typeLabel(page("Event", ["#kind/event", "#kind"]), undefined)).toBe("<code>#event</code>");
  });

  it("falls back to the page name when there is no type or kind tag", () => {
    expect(typeLabel(page("Visual Touches", ["#type", "#visual"]), undefined)).toBe("Visual Touches");
  });
});
