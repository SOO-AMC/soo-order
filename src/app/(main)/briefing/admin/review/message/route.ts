import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/supabase/server";
import { publicAppUrl } from "@/lib/briefing/public-meta";
import { openReviewToken } from "@/lib/briefing/review-access";
import { buildRefillMessage, buildReviewMessage, readStock } from "@/lib/briefing/review-stock";

export const dynamic = "force-dynamic";

/**
 * 공부합시다 검수 알림 글 (순수 텍스트, 관리자만). Aside 루틴이 이 글을 그대로 복사해 네이버웍스로 원장님께 보낸다.
 * 첫 줄이 "보낼 것 없음"이면 보내지 않는다(검수할 논문이 없거나 알림용 링크가 없을 때).
 * 링크는 설정의 "알림 메시지에 넣을 링크"로 만든 것 중 가장 최근 것 — 그 링크만 비밀값을 암호화해 둔다(token_enc).
 * 글에 검수 링크(비밀값)가 들어가므로 로그인한 관리자에게만 보여 준다.
 *
 * 글은 두 가지다 (2026-12-04):
 *  - 기본(월요일 루틴): "검수할 논문 N건이 있어요"
 *  - ?kind=refill (매일 루틴): "부족한 만큼 논문 N건을 새로 넣었어요" — 지난 알림 뒤에 새로 들어온 검수 대기가 있을 때만.
 * 글을 내려줄 때마다 그 링크의 last_notified_at 에 시각을 적어 둔다(다음 "다시 채움" 글이 그 뒤에 들어온 것만 세도록).
 * 사람이 눈으로만 볼 때는 ?peek=1 을 붙인다 — 시각을 적지 않는다(안 그러면 루틴이 보낼 것을 놓친다).
 *
 * 비밀값은 이 서버의 SUPABASE_SERVICE_ROLE_KEY 글자로 잠가 둔다 → **다른 서버(개발 PC)에서 만든 링크는 운영에서 열리지 않을 수 있다**
 * (같은 프로젝트라도 키 글자가 다르면). 그래서 최근 것부터 열리는 링크를 찾고, 하나도 못 열면 "링크가 없다"가 아니라
 * "이 서버에서 못 연다"고 알려 준다 (2026-12-04: 개발 PC 에서 만든 링크 때문에 운영에서 "링크가 없어요"로만 보였다).
 */
const text = (body: string, status = 200) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });

/** 지난 알림 기록이 없을 때 "새로 들어온 것"으로 보는 기간 */
const FIRST_WINDOW_MS = 24 * 60 * 60 * 1000;

export async function GET(req: Request) {
  try {
    await requireAdmin();
  } catch {
    return text("관리자만 볼 수 있어요.", 403);
  }
  const params = new URL(req.url).searchParams;
  const refill = params.get("kind") === "refill";
  const peek = params.get("peek") === "1";
  const sb = createAdminClient();
  const now = new Date();
  const { data } = await sb
    .from("briefing_review_links")
    .select("id, token_enc, expires_at, last_notified_at")
    .is("revoked_at", null)
    .not("token_enc", "is", null)
    .gt("expires_at", now.toISOString())
    .order("created_at", { ascending: false })
    .limit(10);
  const rows = (data as { id: string; token_enc: string | null; last_notified_at: string | null }[] | null) ?? [];
  let token: string | null = null;
  let used: (typeof rows)[number] | null = null;
  for (const row of rows) {
    token = openReviewToken(row.token_enc);
    if (token) {
      used = row;
      break;
    }
  }
  if (!token) {
    return text(
      rows.length > 0
        ? "보낼 것 없음 — 알림용 검수 링크가 있지만 이 서버에서 열 수 없어요(다른 서버에서 만든 링크예요). 이 사이트의 공부합시다 설정 > 검수 링크에서 \"알림 메시지에 넣을 링크\"로 새로 만들어 주세요."
        : "보낼 것 없음 — 알림 메시지에 넣을 검수 링크가 없어요. 공부합시다 설정 > 검수 링크에서 만들어 주세요.",
    );
  }

  const base = publicAppUrl() ?? new URL(req.url).origin;
  const link = `${base}/review/${token}`;
  const since = used?.last_notified_at ?? new Date(now.getTime() - FIRST_WINDOW_MS).toISOString();
  const stock = await readStock(sb, now, refill ? since : null);
  const message = refill ? buildRefillMessage(stock, link) : buildReviewMessage(stock, link);
  if (!message) return text(refill ? "보낼 것 없음 — 지난 알림 뒤에 새로 넣은 논문이 없어요." : "보낼 것 없음 — 검수할 논문이 없어요.");
  // 보낼 글을 내려줬다 → 이 시각까지는 알린 것으로 본다 (눈으로만 볼 때는 peek=1)
  if (!peek && used) await sb.from("briefing_review_links").update({ last_notified_at: now.toISOString() }).eq("id", used.id);
  return text(message);
}
