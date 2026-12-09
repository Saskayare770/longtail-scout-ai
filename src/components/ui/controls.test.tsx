// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Field, RangeInput, Select } from "@/components/ui/controls";

afterEach(cleanup);

const labelFor = (text: string) => screen.getByText(text).closest("label");

describe("Field", () => {
  it("links its label to a slider, including one followed by a hint", () => {
    render(
      <Field label="Volume" hint="30%">
        <RangeInput ariaLabel="Volume weight" min={0} max={100} value={30} onChange={() => undefined} />
        <p>How much traded volume counts.</p>
      </Field>,
    );
    const slider = screen.getByRole("slider", { name: "Volume" });
    expect(slider.id).not.toBe("");
    expect(labelFor("Volume")?.htmlFor).toBe(slider.id);
  });

  it("links its label to a select", () => {
    render(
      <Field label="Delivery channel">
        <Select
          ariaLabel="Alert channel"
          value="in-app"
          onChange={() => undefined}
          options={[{ value: "in-app", label: "In-app" }]}
        />
      </Field>,
    );
    const select = screen.getByRole("combobox", { name: "Delivery channel" });
    expect(labelFor("Delivery channel")?.htmlFor).toBe(select.id);
  });

  it("names other content as a group", () => {
    render(
      <Field label="Sector allow-list" hint="empty = all">
        <div>
          <button type="button" aria-pressed={false}>
            Meme
          </button>
        </div>
      </Field>,
    );
    expect(screen.getByRole("group", { name: "Sector allow-list" })).toBeTruthy();
    // No <label> pointing at a control that does not exist.
    expect(labelFor("Sector allow-list")).toBeNull();
  });

  it("gives each Field its own ids", () => {
    render(
      <>
        <Field label="Minimum score">
          <RangeInput ariaLabel="Default minimum score" min={0} max={90} value={45} onChange={() => undefined} />
        </Field>
        <Field label="Score threshold">
          <RangeInput ariaLabel="Alert score threshold" min={50} max={95} value={70} onChange={() => undefined} />
        </Field>
      </>,
    );
    const first = screen.getByRole("slider", { name: "Minimum score" });
    const second = screen.getByRole("slider", { name: "Score threshold" });
    expect(first.id).not.toBe(second.id);
  });
});

describe("controls outside a Field", () => {
  it("keep their own aria-label", () => {
    render(<RangeInput ariaLabel="Minimum holders" min={0} max={10} value={5} onChange={() => undefined} />);
    const slider = screen.getByRole("slider", { name: "Minimum holders" });
    expect(slider.hasAttribute("id")).toBe(false);
    expect(slider.hasAttribute("aria-labelledby")).toBe(false);
  });
});

describe("RangeInput", () => {
  it("shows a keyboard focus outline", () => {
    render(<RangeInput ariaLabel="Minimum score" min={0} max={90} value={45} onChange={() => undefined} />);
    const classes = screen.getByRole("slider", { name: "Minimum score" }).className.split(/\s+/);
    expect(classes).toContain("focus-visible:outline-2");
    expect(classes).toContain("focus-visible:outline-accent");
    // `outline-none` would also set --tw-outline-style: none and hide the focus outline (WCAG 2.4.7).
    expect(classes).not.toContain("outline-none");
  });
});
