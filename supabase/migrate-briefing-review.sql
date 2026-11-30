-- =============================================================
-- 공부합시다(논문 브리핑) 검수 — 2026-11-30 (여러 번 실행해도 안전)
--
-- 1) 논문: 날짜 고정 여부(date_pinned), 빼기(rejected_at·review_note), 누가 검수했나(reviewer_label)
--    · date_pinned = true  : 그 날짜(또는 날짜 미정)에 사람이 둔 논문. 앱이 옮기지 않는다. 기존 논문은 모두 true.
--    · date_pinned = false : 검수가 끝나면 앱이 자리가 남은 가장 가까운 날에 넣는다. 자동으로 찾은 논문이 이렇게 들어온다.
-- 2) 날짜별 건수(briefing_issues.planned_count). 비어 있으면 기본 건수(briefing_settings.papers_per_day). 0 = 그날은 쉼.
-- 3) 검수 링크(briefing_review_links): 수오더 계정 없이 여는 검수 화면 주소. 비밀값은 해시만 저장한다.
--    정책이 없다 = 서버(service_role)만 읽고 쓴다. 브라우저에서는 절대 읽을 수 없다.
-- 4) briefing_apply_plan(): 관리자 + 서버(검수 링크로 들어온 검수자 대신 서버가 부른다)
-- 5) 사용자 결정 반영: 하루 기본 1건, 자동으로 찾아 예약돼 있던 논문은 검수 대기로 되돌린다.
-- =============================================================

-- ── 1) 논문 ──────────────────────────────────────────────────
alter table public.briefing_papers add column if not exists date_pinned boolean not null default true;
alter table public.briefing_papers add column if not exists rejected_at timestamptz;
alter table public.briefing_papers add column if not exists review_note text;
alter table public.briefing_papers add column if not exists reviewer_label text;

-- ── 2) 날짜별 건수 ───────────────────────────────────────────
alter table public.briefing_issues add column if not exists planned_count int;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'briefing_issues_planned_count_range') then
    alter table public.briefing_issues
      add constraint briefing_issues_planned_count_range check (planned_count is null or planned_count between 0 and 6);
  end if;
end $$;

-- ── 3) 검수 링크 ─────────────────────────────────────────────
create table if not exists public.briefing_review_links (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,          -- sha256(링크 비밀값). 비밀값 자체는 저장하지 않는다
  label text not null,                      -- 누구에게 준 링크인가 (예: 원장님)
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_used_at timestamptz
);
alter table public.briefing_review_links enable row level security;
-- 정책 없음 = 서버만

-- ── 4) 배치 함수: 관리자 또는 서버 ────────────────────────────
create or replace function public.briefing_apply_plan(p_items jsonb, p_days jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_now timestamptz := now();
begin
  if not (public.is_admin() or coalesce(auth.role(), '') = 'service_role') then
    raise exception 'forbidden';
  end if;

  insert into public.briefing_issues (issue_date, created_by)
  select distinct (d->>'date')::date, auth.uid()
    from jsonb_array_elements(coalesce(p_days, '[]'::jsonb)) d
  on conflict (issue_date) do nothing;

  if exists (
    select 1
      from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) it
      join public.briefing_papers p on p.id = (it->>'id')::uuid
      join public.briefing_issues i on i.id = p.issue_id
     where i.status = 'published' or (i.status = 'scheduled' and i.scheduled_at <= v_now)
  ) or exists (
    select 1
      from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) it
      join public.briefing_issues i on i.issue_date = (it->>'date')::date
     where i.status = 'published' or (i.status = 'scheduled' and i.scheduled_at <= v_now)
  ) or exists (
    select 1
      from jsonb_array_elements(coalesce(p_days, '[]'::jsonb)) d
      join public.briefing_issues i on i.issue_date = (d->>'date')::date
     where i.status = 'published' or (i.status = 'scheduled' and i.scheduled_at <= v_now)
  ) then
    raise exception 'BRIEFING_LOCKED';
  end if;

  if exists (
    select 1
      from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) it
      left join public.briefing_issues i on i.issue_date = (it->>'date')::date
     where i.id is null
  ) then
    raise exception 'BRIEFING_NO_ISSUE';
  end if;

  perform set_config('soo.keep_updated_at', 'on', true);
  set constraints public.briefing_papers_order_unique deferred;

  update public.briefing_papers p
     set issue_id = i.id,
         display_order = (it->>'ord')::int
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) it
    join public.briefing_issues i on i.issue_date = (it->>'date')::date
   where p.id = (it->>'id')::uuid
     and (p.issue_id is distinct from i.id or p.display_order is distinct from (it->>'ord')::int);

  update public.briefing_issues i
     set status = d->>'status',
         scheduled_at = nullif(d->>'scheduled_at', '')::timestamptz
    from jsonb_array_elements(coalesce(p_days, '[]'::jsonb)) d
   where i.issue_date = (d->>'date')::date
     and i.status <> 'published'
     and (d->>'status') in ('draft', 'scheduled')
     and (i.status is distinct from d->>'status'
          or i.scheduled_at is distinct from nullif(d->>'scheduled_at', '')::timestamptz);
end;
$$;

-- ── 5) 사용자 결정 반영 (2026-11-30) ─────────────────────────
-- 하루 기본 1건
update public.briefing_settings set papers_per_day = 1, min_papers = 1 where id;

-- 자동으로 찾아 예약돼 있던(아직 직원에게 안 보이는) 논문 → 검수 대기. 날짜도 풀어서 검수 후 앱이 다시 넣는다.
update public.briefing_papers p
   set review_status = 'draft', reviewed_by = null, reviewed_at = null, date_pinned = false
  from public.briefing_issues i
 where i.id = p.issue_id
   and p.admin_memo like '자동 찾기%'
   and p.review_status = 'reviewed'
   and i.status <> 'published'
   and not (i.status = 'scheduled' and i.scheduled_at <= now());

-- 검수 대기 논문이 생긴 예약 묶음은 예약을 푼다 (08:30에 빈 브리핑이 열리지 않게)
update public.briefing_issues i
   set status = 'draft', scheduled_at = null
 where i.status = 'scheduled'
   and i.scheduled_at > now()
   and exists (select 1 from public.briefing_papers p where p.issue_id = i.id and p.review_status = 'draft');

-- ── 확인 ─────────────────────────────────────────────────────
select
  (select count(*) from information_schema.columns where table_name = 'briefing_papers' and column_name in ('date_pinned', 'rejected_at', 'review_note', 'reviewer_label')) as "논문 새 칸(4)",
  (select count(*) from information_schema.columns where table_name = 'briefing_issues' and column_name = 'planned_count') as "날짜별 건수 칸(1)",
  (select count(*) from pg_class where relname = 'briefing_review_links') as "검수 링크 표(1)",
  (select papers_per_day from public.briefing_settings) as "하루 기본 건수(1)",
  (select count(*) from public.briefing_papers where review_status = 'draft' and date_pinned = false) as "검수 대기로 돌린 논문";
