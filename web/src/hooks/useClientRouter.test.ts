import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isAppRoute, useClientRouter } from "./useClientRouter.js";

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("client router history", () => {
  it("leaves the Easy Auth logout endpoint outside client-side routing", () => {
    expect(isAppRoute("/.auth/logout")).toBe(false);
  });

  it("undoes a cancelled Back or Forward traversal without changing the stack", () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const go = vi
      .spyOn(window.history, "go")
      .mockImplementation(() => {});
    const { result } = renderHook(() => useClientRouter(true));

    act(() => {
      expect(result.current.navigate("/recipes", { force: true })).toBe(true);
    });

    window.history.replaceState(
      { ocrecipeHistoryIndex: 0 },
      "",
      "/"
    );
    act(() => {
      window.dispatchEvent(
        new PopStateEvent("popstate", {
          state: { ocrecipeHistoryIndex: 0 }
        })
      );
    });
    expect(go).toHaveBeenLastCalledWith(1);
    act(() => {
      window.dispatchEvent(
        new PopStateEvent("popstate", {
          state: { ocrecipeHistoryIndex: 1 }
        })
      );
    });

    window.history.replaceState(
      { ocrecipeHistoryIndex: 2 },
      "",
      "/drafts"
    );
    act(() => {
      window.dispatchEvent(
        new PopStateEvent("popstate", {
          state: { ocrecipeHistoryIndex: 2 }
        })
      );
    });
    expect(go).toHaveBeenLastCalledWith(-1);
  });
});
