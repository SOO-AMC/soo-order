-- =============================================================
-- 약품 설명 (성분 · 분류 · 제형 · 한 줄 설명)
-- Supabase SQL Editor 에서 통째로 실행하세요. 여러 번 실행해도 안전합니다.
--
-- 왜 필요한가
--   품목에는 이름과 가격만 있어서 "우리 병원 안연고 목록과 가격" 같은 질문에 답할 수 없습니다.
--   품목마다 성분·분류·제형·한 줄 설명을 달아 두고, "물어보기"와 약품 한눈에 보기가 이것을 읽습니다.
--
-- 누구의 설명인가 — 품목 한 개에 한 줄
--   · 표준 품목(unified_products)  → unified_product_id
--   · 표준 품목에 아직 연결하지 않은 업체 가격표 품목(vendor_products, 명세서로 새로 들어온 것) → vendor_product_id
--   둘 중 하나만 채웁니다.
--
-- 채우는 방법
--   AI 가 이름을 보고 초안을 쓰고(source = 'ai'), 확신이 낮은 것만 웹 검색으로 확인합니다(source = 'web', 참고 주소는 source_urls).
--   사람이 고치면 source = 'manual'. 관리자가 확인하면 status = 'confirmed'.
--   한 번 채운 설명은 이 표에서 읽으므로 다시 검색하지 않습니다.
--
-- 이 파일은 **기존 표를 하나도 고치지 않습니다** (품목·가격·주문 그대로).
-- =============================================================

create table if not exists public.product_info (
  id uuid primary key default gen_random_uuid(),
  unified_product_id uuid references public.unified_products(id) on delete cascade,
  vendor_product_id uuid references public.vendor_products(id) on delete cascade,
  -- 설명을 쓸 때의 품목 이름 (이름이 바뀌었는지 알아보는 용도)
  name text not null,
  ingredient text not null default '',
  category text not null default '',
  form text not null default '',
  summary text not null default '',
  -- AI 가 이 품목이 무엇인지 확신하는가
  confidence text not null default 'low',
  source text not null default 'ai',
  source_urls jsonb not null default '[]'::jsonb,
  -- none = 검색할 필요 없음, needed = 웹 검색으로 확인할 것, done = 검색함, failed = 검색했지만 못 찾음
  search_state text not null default 'none',
  status text not null default 'draft',
  confirmed_by uuid references public.profiles(id) on delete set null,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint product_info_one_target check ((unified_product_id is null) <> (vendor_product_id is null)),
  constraint product_info_confidence check (confidence in ('high', 'low')),
  constraint product_info_source check (source in ('ai', 'web', 'manual')),
  constraint product_info_search_state check (search_state in ('none', 'needed', 'done', 'failed')),
  constraint product_info_status check (status in ('draft', 'confirmed')),
  constraint product_info_lengths check (
    char_length(name) <= 300 and char_length(ingredient) <= 200 and char_length(category) <= 40
    and char_length(form) <= 40 and char_length(summary) <= 300
  ),
  constraint product_info_unified_key unique (unified_product_id),
  constraint product_info_vendor_key unique (vendor_product_id)
);

create index if not exists product_info_search_idx on public.product_info (search_state) where search_state = 'needed';

-- 관리자만 읽고 씁니다 (표준 품목·가격표와 같은 범위). 세미나실 화면 계정은 관리자가 아니라 읽지 못합니다.
alter table public.product_info enable row level security;

drop policy if exists "product_info admin all" on public.product_info;
create policy "product_info admin all"
  on public.product_info for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- 확인: 표와 정책이 만들어졌는지
select
  (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'product_info') as "약품 설명 표",
  (select count(*) from pg_policies where schemaname = 'public' and tablename = 'product_info') as "정책 수",
  (select count(*) from public.product_info) as "지금 설명 수";
