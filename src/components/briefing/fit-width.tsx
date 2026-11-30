"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

/**
 * 안의 내용을 정해진 폭(예: PC 960px)으로 그린 뒤, 바깥 칸 폭에 맞게 통째로 줄여 보여 준다.
 * 관리자 미리보기에서 "PC 화면에서는 이렇게 보인다"를 좁은 칸에서도 실제 비례로 보여 주려고 쓴다.
 * zoom 은 높이까지 같이 줄어서 아래 내용이 겹치지 않는다.
 *
 * 비율은 화면에 그리기 전에(useLayoutEffect) 잰다 — 예전에는 한 번 원래 크기(960px)로 그렸다가 줄여서
 * 아래 버튼들이 300px 넘게 튀었다("글 고치기" 누르면 버벅거림, 2026-11-30). 재기 전에는 안 보이게 둔다.
 */
export function FitWidth({ width, children, className }: { width: number; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const next = Math.min(1, el.clientWidth / width);
      setZoom((z) => (z !== null && Math.abs(z - next) < 0.001 ? z : next));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [width]);

  return (
    <div ref={ref} className={className}>
      <div style={{ width, zoom: zoom ?? 1, visibility: zoom === null ? "hidden" : undefined, height: zoom === null ? 0 : undefined, overflow: zoom === null ? "hidden" : undefined }}>{children}</div>
    </div>
  );
}
