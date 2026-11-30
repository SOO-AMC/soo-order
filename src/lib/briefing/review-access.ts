import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/supabase/server";

/**
 * 공부합시다 검수 화면에 들어온 사람 확인 ("use server" 밖 — 검수 액션과 검수 페이지가 같이 쓴다).
 *
 * 두 가지 길:
 *  - 검수 링크(/review/비밀값): 수오더 계정 없이 연다(2026-11-30 사용자 결정 — 원장님은 계정이 없다).
 *    비밀값은 DB 에 해시로만 있다(briefing_review_links, 정책 없음 = 서버만). 확인되면 서버(service_role)가 대신 읽고 쓴다.
 *    → 검수 액션은 반드시 이 함수를 먼저 통과한 뒤에 DB 를 만진다. 링크로는 공부합시다 검수 말고 아무것도 못 한다.
 *  - 관리자(/briefing/admin/review): 로그인한 관리자 본인 권한.
 */

export type Reviewer = {
  sb: SupabaseClient;
  /** 화면·기록에 남는 이름 (링크 이름 또는 관리자 이름) */
  label: string;
  /** 관리자로 들어왔으면 그 사람 id. 링크 검수자는 null */
  userId: string | null;
  /** 활동 기록을 남길 사람 id (링크면 링크를 만든 관리자) */
  logUserId: string | null;
  viaLink: boolean;
};

export type ReviewLinkRow = { id: string; label: string; created_by: string | null; created_at: string; expires_at: string; revoked_at: string | null; last_used_at: string | null };

const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;

export const hashReviewToken = (token: string) => createHash("sha256").update(`soo-review:${token}`).digest("hex");
export const newReviewToken = () => randomBytes(32).toString("base64url");

/**
 * 알림을 켠 링크만 비밀값을 암호화해 둔다(월요일 알림 버튼에 링크를 넣어야 해서).
 * 열쇠는 서버 비밀값(service_role 키)에서 만든다 — 그 키가 바뀌면 풀리지 않고, 그때는 알림만 건너뛴다(링크는 그대로 쓸 수 있다).
 */
function linkKey(): Buffer | null {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return secret ? createHash("sha256").update(`soo-review-link-key:${secret}`).digest() : null;
}
export function sealReviewToken(token: string): string | null {
  const key = linkKey();
  if (!key) return null;
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([c.update(token, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64url")).join(".");
}
export function openReviewToken(sealed: string | null | undefined): string | null {
  const key = linkKey();
  if (!key || !sealed) return null;
  try {
    const [iv, tag, enc] = sealed.split(".").map((p) => Buffer.from(p, "base64url"));
    const d = createDecipheriv("aes-256-gcm", key, iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export type ReviewAccessError = "invalid" | "expired" | "revoked" | "not-ready";

/** 링크 비밀값 확인. 마지막 사용 시각은 10분에 한 번만 적는다 */
export async function reviewerFromToken(token: string): Promise<{ ok: true; reviewer: Reviewer } | { ok: false; error: ReviewAccessError }> {
  if (typeof token !== "string" || !TOKEN_RE.test(token)) return { ok: false, error: "invalid" };
  const sb = createAdminClient();
  const { data, error } = await sb.from("briefing_review_links").select("id, label, created_by, created_at, expires_at, revoked_at, last_used_at").eq("token_hash", hashReviewToken(token)).maybeSingle();
  if (error) return { ok: false, error: error.code === "42P01" || error.code === "PGRST205" ? "not-ready" : "invalid" };
  const link = data as ReviewLinkRow | null;
  if (!link) return { ok: false, error: "invalid" };
  if (link.revoked_at) return { ok: false, error: "revoked" };
  const now = Date.now();
  if (new Date(link.expires_at).getTime() <= now) return { ok: false, error: "expired" };
  if (!link.last_used_at || now - new Date(link.last_used_at).getTime() > 10 * 60 * 1000) {
    await sb.from("briefing_review_links").update({ last_used_at: new Date(now).toISOString() }).eq("id", link.id);
  }
  return { ok: true, reviewer: { sb, label: link.label, userId: null, logUserId: link.created_by, viaLink: true } };
}

/** token 이 있으면 링크로, 없으면(null) 로그인한 관리자로 확인한다. 관리자가 아니면 throw(requireAdmin) */
export async function getReviewer(token: string | null): Promise<{ ok: true; reviewer: Reviewer } | { ok: false; error: ReviewAccessError }> {
  if (token !== null) return reviewerFromToken(token);
  const { supabase, userId, userName } = await requireAdmin();
  return { ok: true, reviewer: { sb: supabase, label: userName, userId, logUserId: userId, viaLink: false } };
}

export const REVIEW_ACCESS_MESSAGE: Record<ReviewAccessError, string> = {
  invalid: "열 수 없는 링크예요. 받은 주소가 맞는지 확인해 주세요.",
  expired: "기간이 지난 링크예요. 관리자에게 새 링크를 받아 주세요.",
  revoked: "더 이상 쓰지 않는 링크예요. 관리자에게 새 링크를 받아 주세요.",
  "not-ready": "검수 기능이 아직 준비되지 않았어요. 관리자에게 알려 주세요.",
};
