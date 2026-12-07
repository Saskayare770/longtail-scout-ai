// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { Field } from "@/components/ui/controls";
import { SegmentedControl } from "@/components/ui/segmented";

afterEach(cleanup);

const WINDOWS = [
  { value: "24H", label: "24H" },
  { value: "7D", label: "7D" },
  { value: "30D", label: "30D" },
] as const;

type Window = (typeof WINDOWS)[number]["value"];

function Harness({ onChange }: { onChange?: (value: Window) => void }) {
  const [value, setValue] = useState<Window>("7D");
  return (
    <SegmentedControl
      options={WINDOWS}
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
      ariaLabel="Chart window"
    />
  );
}

const radio = (name: string) => screen.getByRole("radio", { name });

describe("SegmentedControl", () => {
  it("is a labelled radio group with a single Tab stop on the checked option", () => {
    render(<Harness />);
    expect(screen.getByRole("radiogroup", { name: "Chart window" })).toBeTruthy();
    expect(screen.queryByRole("tablist")).toBeNull();
    const radios = screen.getAllByRole("radio");
    expect(radios.map((item) => item.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
    expect(radios.map((item) => item.tabIndex)).toEqual([-1, 0, -1]);
  });

  it("moves focus and selection with the arrow keys, Home and End", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    radio("7D").focus();

    fireEvent.keyDown(radio("7D"), { key: "ArrowRight" });
    expect(document.activeElement).toBe(radio("30D"));
    expect(radio("30D").getAttribute("aria-checked")).toBe("true");
    expect(radio("30D").tabIndex).toBe(0);
    expect(radio("7D").tabIndex).toBe(-1);

    fireEvent.keyDown(radio("30D"), { key: "ArrowDown" }); // wraps to the first
    expect(document.activeElement).toBe(radio("24H"));
    fireEvent.keyDown(radio("24H"), { key: "ArrowLeft" }); // wraps to the last
    expect(document.activeElement).toBe(radio("30D"));
    fireEvent.keyDown(radio("30D"), { key: "Home" });
    expect(document.activeElement).toBe(radio("24H"));
    fireEvent.keyDown(radio("24H"), { key: "End" });
    expect(document.activeElement).toBe(radio("30D"));
    fireEvent.keyDown(radio("30D"), { key: "ArrowUp" });
    expect(radio("7D").getAttribute("aria-checked")).toBe("true");

    expect(onChange.mock.calls.map(([value]) => value)).toEqual(["30D", "24H", "30D", "24H", "30D", "7D"]);
  });

  it("leaves modified and unrelated keys alone", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    expect(fireEvent.keyDown(radio("7D"), { key: "ArrowRight", altKey: true })).toBe(true);
    expect(fireEvent.keyDown(radio("7D"), { key: "a" })).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("is named by a surrounding Field's visible label", () => {
    render(
      <Field label="Theme">
        <SegmentedControl
          options={[
            { value: "dark", label: "Dark" },
            { value: "light", label: "Light" },
          ]}
          value="dark"
          onChange={() => undefined}
          ariaLabel="Colour theme"
        />
      </Field>,
    );
    const group = screen.getByRole("radiogroup", { name: "Theme" });
    expect(group.hasAttribute("aria-label")).toBe(false);
    expect(document.getElementById(group.getAttribute("aria-labelledby") ?? "")?.textContent).toBe("Theme");
    // The radiogroup is named directly, so Field adds no extra group around it.
    expect(screen.queryByRole("group")).toBeNull();
  });
});
