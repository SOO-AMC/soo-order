-- =============================================================
-- 공부합시다 — 논문 추천 / 비추천 (2026-12-16)
--
-- 나간 논문마다 읽은 사람이 추천·비추천을 누르고, 비추천이면 사유를 짧게 적는다.
-- 이 기록은 다음 논문을 찾을 때 AI 가 고르는 데 참고한다 (lib/briefing/feedback.ts).
--
-- 누가 누르나
--   · 앱(로그인)에서 누르면 user_id — 한 사람이 논문 1건에 한 줄
--   · 공개 링크(/b, 로그인 없음)에서 누르면 voter_key — 브라우저마다 만든 값의 해시. 누구인지는 모른다
--
-- 정책을 두지 않는다 = 서버(service_role)만 읽고 쓴다.
-- 앱은 서버 액션에서 로그인·공개 여부를 확인한 뒤에만 쓴다 (lib/actions/briefing-feedback-actions.ts).
--
-- 여러 번 실행해도 안전하다.
-- =============================================================

create table if not exists public.briefing_feedback (
  id uuid primary key default gen_random_uuid(),
  paper_id uuid not null references public.briefing_papers(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete cascade,
  voter_key text,
  vote text not null,
  reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint briefing_feedback_vote_check check (vote in ('up', 'down')),
  constraint briefing_feedback_reason_check check (reason is null or char_length(reason) <= 200),
  -- 앱(user_id) 또는 공개 링크(voter_key) 중 하나만
  constraint briefing_feedback_who_check check ((user_id is null) <> (voter_key is null)),
  -- 한 사람(브라우저)이 논문 1건에 한 줄. null 은 서로 다른 값으로 치므로 두 제약이 서로 막지 않는다
  constraint briefing_feedback_user_once unique (paper_id, user_id),
  constraint briefing_feedback_voter_once unique (paper_id, voter_key)
);

create index if not exists idx_briefing_feedback_updated on public.briefing_feedback (updated_at desc);

alter table public.briefing_feedback enable row level security;
-- 정책 없음: anon·authenticated 는 읽지도 쓰지도 못한다 (세미나실 화면 계정 포함).

comment on table public.briefing_feedback is '공부합시다 논문 추천·비추천. 서버만 읽고 쓴다(정책 없음).';
