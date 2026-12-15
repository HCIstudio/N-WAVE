import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryInput, TimeInput } from "./UnitInput";

describe("MemoryInput and TimeInput", () => {
  it("name their unit lists, which have no label of their own", () => {
    render(
      <>
        <MemoryInput value="4.GB" onChange={vi.fn()} />
        <TimeInput value="30.m" onChange={vi.fn()} />
      </>,
    );
    expect((screen.getByRole("combobox", { name: "Memory unit" }) as HTMLSelectElement).value).toBe("GB");
    expect((screen.getByRole("combobox", { name: "Time unit" }) as HTMLSelectElement).value).toBe("m");
  });
});
