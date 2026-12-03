import { cache } from "react";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Called from Server Component — the middleware handles token refresh.
          }
        },
      },
    }
  );
}

/** 한 요청 내에서 세션+프로필을 캐시하여 중복 쿼리 방지 (Layout UI용, getSession 사용) */
export const getSessionProfile = cache(async () => {
  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session)
    return { session: null, userId: null, isAdmin: false, userName: null, role: "user", position: null };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, full_name, position")
    .eq("id", session.user.id)
    .single();

  return {
    session,
    userId: session.user.id,
    isAdmin: profile?.role === "admin",
    userName: profile?.full_name ?? null,
    role: (profile?.role as string) ?? "user",
    position: (profile?.position as string) ?? null,
  };
});

/**
 * Server Action용: 로그인 토큰을 검증하고 인증된 사용자를 돌려준다.
 *
 * getClaims() 는 토큰의 서명과 만료를 이 서버에서 바로 확인한다(프로젝트의 공개 열쇠로, 열쇠는 잠깐 기억해 둔다).
 * 예전의 getUser() 는 서버 호출마다 인증 서버를 한 번 더 오갔다(0.05~0.1초, 2026-12-03 속도 개선).
 * 토큰이 옛 방식(대칭 열쇠)으로 서명돼 있으면 getClaims() 가 알아서 인증 서버에 물어본다 — 어느 쪽이든 검증된 사용자만 통과한다.
 * (쿠키에 든 사용자 정보를 그대로 믿는 getSession() 으로 바꾸지 말 것 — 검증된 값이 아니다.)
 */
export async function requireUser() {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (error || !userId) throw new Error("Unauthorized");
  return { supabase, userId };
}

/** Server Action용: admin 권한까지 검증 */
export async function requireAdmin() {
  const { supabase, userId } = await requireUser();
  const { data: profile } = await supabase
    .from("profiles")
    .select("role, full_name")
    .eq("id", userId)
    .single();

  if (profile?.role !== "admin") throw new Error("Forbidden");
  return { supabase, userId, userName: profile.full_name ?? "알 수 없음" };
}
