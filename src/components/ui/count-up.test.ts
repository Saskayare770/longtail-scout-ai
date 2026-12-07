import { describe, expect, it } from "vitest";
import { parseDisplayNumber } from "@/components/ui/count-up";

describe("parseDisplayNumber", () => {
  it("splits formatted values into prefix, number and suffix", () => {
    expect(parseDisplayNumber("$354.4B")).toEqual({ prefix: "$", value: 354.4, decimals: 1, grouped: false, suffix: "B" });
    expect(parseDisplayNumber("1,512")).toEqual({ prefix: "", value: 1512, decimals: 0, grouped: true, suffix: "" });
    expect(parseDisplayNumber("45.6")).toEqual({ prefix: "", value: 45.6, decimals: 1, grouped: false, suffix: "" });
    expect(parseDisplayNumber("$0.00004932")?.decimals).toBe(8);
  });

  it("leaves text without a number alone", () => {
    expect(parseDisplayNumber("—")).toBeNull();
    expect(parseDisplayNumber("")).toBeNull();
    expect(parseDisplayNumber("n/a")).toBeNull();
  });
});
