import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { LaterFold } from "./LaterFold";

function Group(props: { count: number; minutes: number }) {
  const [open, setOpen] = useState(false);
  return (
    <section>
      <LaterFold
        count={props.count}
        minutes={props.minutes}
        open={open}
        controls="later-rows"
        onToggle={() => setOpen(!open)}
      />
      {open && <div id="later-rows">Fix the fence</div>}
    </section>
  );
}

describe("LaterFold", () => {
  it("is one closed button named with its count, the hours beside it, that opens its group", async () => {
    render(<Group count={9} minutes={780} />);
    const fold = screen.getByRole("button", { name: "Later, 9 tasks" });
    expect(fold).toHaveAttribute("aria-expanded", "false");
    expect(fold).toHaveAttribute("aria-controls", "later-rows");
    expect(fold).toHaveTextContent("Later 9 tasks, 13h");
    expect(screen.getByRole("heading", { level: 2 })).toContainElement(fold);
    await userEvent.click(fold);
    expect(fold).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Fix the fence")).toBeInTheDocument();
  });

  it("counts one task, and leaves the hours out when none are estimated", () => {
    render(<Group count={1} minutes={0} />);
    expect(
      screen.getByRole("button", { name: "Later, 1 task" }),
    ).toHaveTextContent(/^Later 1 task$/);
  });
});
