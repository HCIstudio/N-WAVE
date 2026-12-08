import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useChannelCodeHidden } from "./useChannelCodeHidden";

describe("useChannelCodeHidden", () => {
  afterEach(() => window.localStorage.clear());

  it("shows channel code in a small workflow and hides it in a large one", () => {
    expect(renderHook(() => useChannelCodeHidden("small", false)).result.current[0]).toBe(false);
    expect(renderHook(() => useChannelCodeHidden("large", true)).result.current[0]).toBe(true);
  });

  it("remembers showing it in a large workflow", () => {
    const first = renderHook(() => useChannelCodeHidden("large", true));
    act(() => first.result.current[1](false));
    expect(first.result.current[0]).toBe(false);
    expect(renderHook(() => useChannelCodeHidden("large", true)).result.current[0]).toBe(false);
  });

  it("remembers hiding it in a small workflow", () => {
    const first = renderHook(() => useChannelCodeHidden("small", false));
    act(() => first.result.current[1](true));
    expect(renderHook(() => useChannelCodeHidden("small", false)).result.current[0]).toBe(true);
  });
});
