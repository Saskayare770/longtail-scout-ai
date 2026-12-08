// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { disablePush, enablePush, PUSH_OWNER_KEY, PushError, resyncPush } from "@/components/alerts/push-client";

// Invented VAPID keys (65 bytes each); no real push service is contacted.
const KEY_A = new Uint8Array(65).fill(4);
const KEY_B = new Uint8Array(65).fill(9);
const encode = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");

interface FakeSubscription {
  endpoint: string;
  options: { applicationServerKey: ArrayBuffer | null };
  unsubscribe: ReturnType<typeof vi.fn<() => Promise<boolean>>>;
  toJSON: () => unknown;
}

function fakeSubscription(key: Uint8Array | null, endpoint: string, unsubscribeResult: boolean | Error = true): FakeSubscription {
  return {
    endpoint,
    options: { applicationServerKey: key ? key.slice().buffer : null },
    unsubscribe: vi.fn(async () => {
      if (unsubscribeResult instanceof Error) throw unsubscribeResult;
      if (unsubscribeResult) browser.current = null;
      return unsubscribeResult;
    }),
    toJSON: () => ({ endpoint, keys: { p256dh: "invented", auth: "invented" } }),
  };
}

/** The browser's push state: at most one subscription, like a real PushManager. */
const browser: { current: FakeSubscription | null; next: FakeSubscription | null } = { current: null, next: null };
let serverKey = KEY_A;
let fetchMock: ReturnType<typeof vi.fn>;

const pushManager = {
  getSubscription: vi.fn(async () => browser.current),
  subscribe: vi.fn(async (options: { applicationServerKey: Uint8Array }) => {
    const created = browser.next ?? fakeSubscription(options.applicationServerKey, "https://push.example/new");
    browser.current = created;
    return created;
  }),
};
const registration = { pushManager };

function calls(method: string, path: string) {
  return fetchMock.mock.calls.filter(([url, init]) => url === path && ((init as RequestInit | undefined)?.method ?? "GET") === method);
}

function postedEndpoints(): string[] {
  return calls("POST", "/api/me/push").map(([, init]) => (JSON.parse(String((init as RequestInit).body)) as { subscription: { endpoint: string } }).subscription.endpoint);
}

beforeEach(() => {
  browser.current = null;
  browser.next = null;
  serverKey = KEY_A;
  pushManager.getSubscription.mockClear();
  pushManager.subscribe.mockClear();
  window.localStorage.clear();
  Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
  Object.defineProperty(window, "PushManager", { value: class {}, configurable: true });
  Object.defineProperty(window, "Notification", {
    value: { permission: "granted", requestPermission: vi.fn(async () => "granted") },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(navigator, "serviceWorker", {
    value: {
      getRegistration: vi.fn(async () => registration),
      register: vi.fn(async () => registration),
      ready: Promise.resolve(registration),
    },
    configurable: true,
  });
  fetchMock = vi.fn(async (url: string) => {
    if (url === "/api/push/key") return Response.json({ publicKey: encode(serverKey) });
    return Response.json({ ok: true });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("push subscription owner", () => {
  it("remembers who turned notifications on", async () => {
    await enablePush("user-a");
    expect(window.localStorage.getItem(PUSH_OWNER_KEY)).toBe("user-a");
    expect(postedEndpoints()).toEqual(["https://push.example/new"]);
  });

  it("re-registers the device only for the person who turned it on", async () => {
    await enablePush("user-a");
    fetchMock.mockClear();
    await resyncPush("user-a");
    expect(postedEndpoints()).toEqual(["https://push.example/new"]);
    expect(browser.current).not.toBeNull();
  });

  it("never registers someone else's device: it is unsubscribed locally instead", async () => {
    await enablePush("user-a");
    const subscription = browser.current!;
    fetchMock.mockClear();
    await resyncPush("user-b");
    expect(subscription.unsubscribe).toHaveBeenCalledTimes(1);
    expect(postedEndpoints()).toEqual([]);
    expect(browser.current).toBeNull();
    expect(window.localStorage.getItem(PUSH_OWNER_KEY)).toBeNull();
  });

  it("unsubscribes a subscription nobody owns (made before owners were recorded)", async () => {
    browser.current = fakeSubscription(KEY_A, "https://push.example/old");
    await resyncPush("user-a");
    expect(postedEndpoints()).toEqual([]);
    expect(browser.current).toBeNull();
  });

  it("signed out with a subscription on this browser: unsubscribes and forgets the owner once the server confirms", async () => {
    await enablePush("user-a");
    fetchMock.mockClear();
    fetchMock.mockImplementation(async (url: string) => (url === "/api/me" ? Response.json({ user: null }) : Response.json({ ok: true })));
    await resyncPush(null);
    expect(browser.current).toBeNull();
    expect(window.localStorage.getItem(PUSH_OWNER_KEY)).toBeNull();
    expect(calls("GET", "/api/me")).toHaveLength(1);
    expect(postedEndpoints()).toEqual([]);
  });

  it("a page that only looked signed out (slow account lookup) keeps and re-registers the owner's device", async () => {
    await enablePush("user-a");
    fetchMock.mockClear();
    fetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/me") return Response.json({ user: { id: "user-a" } });
      if (url === "/api/push/key") return Response.json({ publicKey: encode(serverKey) });
      return Response.json({ ok: true });
    });
    await resyncPush(null);
    expect(browser.current).not.toBeNull();
    expect(window.localStorage.getItem(PUSH_OWNER_KEY)).toBe("user-a");
    expect(postedEndpoints()).toEqual(["https://push.example/new"]);
  });

  it("leaves the device alone when the account can't be checked (server error or offline)", async () => {
    await enablePush("user-a");
    fetchMock.mockClear();
    fetchMock.mockImplementation(async (url: string) =>
      url === "/api/me" ? Response.json({ error: "busy" }, { status: 503 }) : Response.json({ ok: true }),
    );
    await resyncPush(null);
    expect(browser.current).not.toBeNull();
    expect(window.localStorage.getItem(PUSH_OWNER_KEY)).toBe("user-a");
    expect(postedEndpoints()).toEqual([]);
  });

  it("keeps the owner when the browser refuses to unsubscribe, so the next load tries again", async () => {
    browser.current = fakeSubscription(KEY_A, "https://push.example/stuck", false);
    window.localStorage.setItem(PUSH_OWNER_KEY, "user-a");
    await resyncPush(null);
    expect(window.localStorage.getItem(PUSH_OWNER_KEY)).toBe("user-a");
    expect(postedEndpoints()).toEqual([]);
  });

  it("starts a fresh subscription when someone else turns notifications on in the same browser", async () => {
    await enablePush("user-a");
    const first = browser.current!;
    browser.next = fakeSubscription(KEY_A, "https://push.example/second");
    await enablePush("user-b");
    expect(first.unsubscribe).toHaveBeenCalled();
    expect(window.localStorage.getItem(PUSH_OWNER_KEY)).toBe("user-b");
    expect(postedEndpoints().at(-1)).toBe("https://push.example/second");
  });
});

describe("server key rotation", () => {
  it("resubscribes silently with the new key, then registers the new subscription", async () => {
    browser.current = fakeSubscription(KEY_A, "https://push.example/old-key");
    window.localStorage.setItem(PUSH_OWNER_KEY, "user-a");
    serverKey = KEY_B;
    browser.next = fakeSubscription(KEY_B, "https://push.example/new-key");
    await resyncPush("user-a");
    expect(pushManager.subscribe).toHaveBeenCalledTimes(1);
    expect(new Uint8Array(pushManager.subscribe.mock.calls[0][0].applicationServerKey)).toEqual(KEY_B);
    expect(postedEndpoints()).toEqual(["https://push.example/new-key"]);
    expect(window.localStorage.getItem(PUSH_OWNER_KEY)).toBe("user-a");
  });

  it("leaves an up-to-date subscription alone", async () => {
    browser.current = fakeSubscription(KEY_A, "https://push.example/current");
    window.localStorage.setItem(PUSH_OWNER_KEY, "user-a");
    await resyncPush("user-a");
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    expect(browser.current?.unsubscribe).not.toHaveBeenCalled();
    expect(postedEndpoints()).toEqual(["https://push.example/current"]);
  });

  it("does not resubscribe when permission was withdrawn", async () => {
    browser.current = fakeSubscription(KEY_A, "https://push.example/old-key");
    window.localStorage.setItem(PUSH_OWNER_KEY, "user-a");
    (window.Notification as unknown as { permission: string }).permission = "default";
    serverKey = KEY_B;
    await resyncPush("user-a");
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    expect(postedEndpoints()).toEqual([]);
  });

  it("still registers the device when the key can't be read", async () => {
    browser.current = fakeSubscription(KEY_A, "https://push.example/current");
    window.localStorage.setItem(PUSH_OWNER_KEY, "user-a");
    fetchMock.mockImplementation(async (url: string) =>
      url === "/api/push/key" ? Response.json({ error: "down" }, { status: 503 }) : Response.json({ ok: true }),
    );
    await resyncPush("user-a");
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    expect(postedEndpoints()).toEqual(["https://push.example/current"]);
  });
});

describe("turning notifications off", () => {
  it("tells the server only after the browser unsubscribed", async () => {
    await enablePush("user-a");
    fetchMock.mockClear();
    await disablePush();
    expect(calls("DELETE", "/api/me/push")).toHaveLength(1);
    expect(window.localStorage.getItem(PUSH_OWNER_KEY)).toBeNull();
  });

  it("throws, and leaves the server alone, when the browser refuses", async () => {
    browser.current = fakeSubscription(KEY_A, "https://push.example/stuck", false);
    await expect(disablePush()).rejects.toBeInstanceOf(PushError);
    browser.current = fakeSubscription(KEY_A, "https://push.example/broken", new Error("boom"));
    await expect(disablePush()).rejects.toBeInstanceOf(PushError);
    expect(calls("DELETE", "/api/me/push")).toHaveLength(0);
  });

  it("skips the server with tellServer: false (sign-out and account deletion)", async () => {
    await enablePush("user-a");
    fetchMock.mockClear();
    await disablePush({ tellServer: false });
    expect(browser.current).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
