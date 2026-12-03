import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearScreenCache, readScreenCache, screenKey, writeScreenCache } from "../screen-cache";

describe("화면 자료 잠깐 기억하기", () => {
  beforeEach(() => {
    vi.stubGlobal("window", {});
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T09:00:00+09:00"));
    clearScreenCache();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("기억한 것을 돌려주고, 묵으면 버린다", () => {
    const key = screenKey("dashboard", "u1");
    writeScreenCache(key, { n: 1 });
    expect(readScreenCache(key, 60_000)).toEqual({ n: 1 });
    vi.advanceTimersByTime(61_000);
    expect(readScreenCache(key, 60_000)).toBeNull();
  });

  it("사람마다 따로 기억한다", () => {
    writeScreenCache(screenKey("my-orders", "u1"), ["a"]);
    expect(readScreenCache(screenKey("my-orders", "u2"), 60_000)).toBeNull();
    expect(readScreenCache(screenKey("my-orders", "u1"), 60_000)).toEqual(["a"]);
  });

  it("로그아웃하면 전부 비운다", () => {
    writeScreenCache(screenKey("dashboard", "u1"), 1);
    clearScreenCache();
    expect(readScreenCache(screenKey("dashboard", "u1"), 60_000)).toBeNull();
  });

  it("너무 많이 쌓이면 오래된 것부터 버린다", () => {
    for (let i = 0; i < 45; i++) writeScreenCache(`k${i}`, i);
    expect(readScreenCache("k0", 60_000)).toBeNull();
    expect(readScreenCache("k44", 60_000)).toBe(44);
  });

  it("서버에서는 기억하지 않는다 (사람별 자료가 서버 메모리에 남지 않게)", () => {
    vi.unstubAllGlobals();
    writeScreenCache("server", 1);
    vi.stubGlobal("window", {});
    expect(readScreenCache("server", 60_000)).toBeNull();
  });
});
