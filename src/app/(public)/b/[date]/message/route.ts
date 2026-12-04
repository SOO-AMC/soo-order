import { fetchPublicIssue, type PublicIssue } from "@/lib/briefing/public-reader";
import { buildShareMessage, publicAppUrl } from "@/lib/briefing/public-meta";
import { kstDate } from "@/lib/briefing/kst";

export const dynamic = "force-dynamic";

/**
 * 공개: 그날 브리핑을 단체방에 붙여넣을 글 (순수 텍스트).
 * 네이버웍스 발송 루틴(Aside)이 이 글을 그대로 복사해 보낸다 — 문구·모양은 buildShareMessage 한 곳에서만 정한다.
 * 발행된(직원에게 보이는) 날짜만 내려준다. 카드 제목·분야뿐이라 공개 페이지에 이미 보이는 것 이상은 없다.
 *
 * 날짜 자리에 today 를 넣으면(/b/today/message) 오늘(한국시간) 글 — 매일 도는 루틴이 날짜를 계산하지 않아도 된다.
 * 오늘 발행된 논문이 없으면 첫 줄이 "보낼 것 없음"(검수 알림 글과 같은 약속) → 루틴은 보내지 않는다.
 * 읽지 못했을 때는 "없음"과 구분되게 503 으로 답한다(없다고 잘못 알려 그날 글이 조용히 빠지지 않게).
 */
export async function GET(req: Request, { params }: { params: Promise<{ date: string }> }) {
  const { date: raw } = await params;
  const isToday = raw === "today";
  const date = isToday ? kstDate() : raw;
  const headers = { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };

  let issue: PublicIssue | null;
  try {
    issue = await fetchPublicIssue(date);
  } catch {
    return new Response("불러오지 못했어요. 잠시 뒤 다시 열어 주세요.", { status: 503, headers });
  }
  if (!issue) {
    if (isToday) return new Response("보낼 것 없음 — 오늘은 발행된 논문이 없어요.", { headers });
    return new Response("아직 발행되지 않은 날짜예요.", { status: 404, headers });
  }
  const base = publicAppUrl() ?? new URL(req.url).origin;
  const papers = issue.papers.map((p) => ({ headline: p.headline, category: p.category, priority: p.card.flags.includes("priority") }));
  return new Response(buildShareMessage(issue.date, papers, base), { headers });
}
