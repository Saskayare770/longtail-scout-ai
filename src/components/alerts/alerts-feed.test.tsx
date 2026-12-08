// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";

const { resyncPush } = vi.hoisted(() => ({
  resyncPush: vi.fn(async (userId: string | null) => {
    void userId;
  }),
}));
vi.mock("@/components/alerts/push-client", () => ({ resyncPush }));
// The tests pass the user id explicitly; the session context is not needed.
vi.mock("@/components/providers/session-provider", () => ({ useSessionUser: () => null }));

/** Invented alert for an invented account. */
function event(id: string, read = false) {
  return { id, tokenId: "bonk", kind: "price_above", title: `${id} is above $1`, body: "", url: "/token/bonk", price: 1, threshold: 1, createdAt: "2026-12-08T10:00:00Z", read };
}

type Reply = () => Response;
let replies: Array<{ resolve: (reply: Reply) => void }> = [];
let fetchMock: ReturnType<typeof vi.fn>;

/** Each GET /api/me/alerts waits until the test answers it, so the order of answers can be controlled. */
function answer(index: number, reply: Reply) {
  replies[index].resolve(reply);
}

beforeEach(() => {
  replies = [];
  resyncPush.mockClear();
  fetchMock = vi.fn(
    () =>
      new Promise<Response>((resolve) => {
        replies.push({ resolve: (reply) => resolve(reply()) });
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A fresh copy of the module per test: the feed keeps module-level state. */
async function loadFeed() {
  vi.resetModules();
  return import("@/components/alerts/alerts-feed");
}

describe("alerts feed", () => {
  it("checks this browser's push subscription for the signed-in user's id, and for nobody when signed out", async () => {
    const { useAlertsFeed } = await loadFeed();
    const { rerender } = renderHook(({ user }: { user: string | null }) => useAlertsFeed(user), { initialProps: { user: null as string | null } });
    expect(resyncPush).toHaveBeenLastCalledWith(null);
    expect(fetchMock).not.toHaveBeenCalled();
    rerender({ user: "user-a" });
    expect(resyncPush).toHaveBeenLastCalledWith("user-a");
    rerender({ user: "user-a" });
    expect(resyncPush).toHaveBeenCalledTimes(2);
  });

  it("never shows one account's alerts to the next account in the same tab", async () => {
    const { useAlertsFeed } = await loadFeed();
    const { result, rerender } = renderHook(({ user }: { user: string }) => useAlertsFeed(user), { initialProps: { user: "user-a" } });
    await act(async () => answer(0, () => Response.json({ events: [event("a1")], unread: 1 })));
    expect(result.current.events?.map((item) => item.id)).toEqual(["a1"]);

    rerender({ user: "user-b" });
    // Nothing of user A's is shown while B's alerts load.
    expect(result.current.events).toBeNull();
    expect(result.current.unread).toBe(0);
    await waitFor(() => expect(replies).toHaveLength(2));
    await act(async () => answer(1, () => Response.json({ events: [event("b1"), event("b2", true)], unread: 1 })));
    expect(result.current.events?.map((item) => item.id)).toEqual(["b1", "b2"]);
  });

  it("drops an answer for the previous account that arrives after the switch", async () => {
    const { useAlertsFeed } = await loadFeed();
    const { result, rerender } = renderHook(({ user }: { user: string }) => useAlertsFeed(user), { initialProps: { user: "user-a" } });
    rerender({ user: "user-b" });
    await waitFor(() => expect(replies).toHaveLength(2));
    await act(async () => answer(1, () => Response.json({ events: [event("b1")], unread: 1 })));
    await act(async () => answer(0, () => Response.json({ events: [event("a1")], unread: 1 })));
    expect(result.current.events?.map((item) => item.id)).toEqual(["b1"]);
  });

  it("clears the alerts when the session has ended (401)", async () => {
    const { useAlertsFeed, refreshAlerts } = await loadFeed();
    const { result } = renderHook(() => useAlertsFeed("user-a"));
    await act(async () => answer(0, () => Response.json({ events: [event("a1")], unread: 1 })));
    expect(result.current.unread).toBe(1);

    const refreshed = refreshAlerts();
    await act(async () => {
      answer(1, () => Response.json({ error: "Sign in first." }, { status: 401 }));
      await refreshed;
    });
    expect(result.current.events).toBeNull();
    expect(result.current.unread).toBe(0);
    expect(result.current.error).toBe(true);
  });

  it("keeps the last list on other failures", async () => {
    const { useAlertsFeed, refreshAlerts } = await loadFeed();
    const { result } = renderHook(() => useAlertsFeed("user-a"));
    await act(async () => answer(0, () => Response.json({ events: [event("a1")], unread: 1 })));
    const refreshed = refreshAlerts();
    await act(async () => {
      answer(1, () => Response.json({ error: "busy" }, { status: 503 }));
      await refreshed;
    });
    expect(result.current.events?.map((item) => item.id)).toEqual(["a1"]);
    expect(result.current.error).toBe(true);
  });

  it("is empty when signed out", async () => {
    const { useAlertsFeed } = await loadFeed();
    const { result } = renderHook(() => useAlertsFeed(null));
    expect(result.current).toEqual({ events: null, unread: 0, error: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
