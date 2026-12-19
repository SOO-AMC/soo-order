-- 주문 화면에 품목의 분류·제형 표시 (예: "항생제 · 안연고")
--
-- 약품 설명(product_info)은 관리자만 읽는다. 직원이 품목을 고를 때 잘못 고르지 않게
-- 분류와 제형 두 칸만 돌려주는 함수를 둔다. 성분·설명·가격·참고 주소는 주지 않는다.
--
-- 보여 주는 조건: 관리자가 확인했거나 AI 가 확신한 설명만, 분류·제형을 둘 다 아는 것만.
-- (틀린 표시는 없는 것보다 나쁘다 — 확신 못 한 설명은 직원에게 보이지 않는다)
--
-- 먼저 실행돼 있어야 하는 것: migrate-product-info.sql (product_info), migrate-product-link.sql (is_staff)
-- 여러 번 실행해도 된다. 새 표를 만들지 않는다.

create or replace function public.product_kinds(p_ids uuid[])
returns table (id uuid, category text, form text)
language sql
stable
security definer
set search_path = public
as $$
  select i.unified_product_id, i.category, i.form
  from public.product_info i
  where public.is_staff()
    and i.unified_product_id = any ((coalesce(p_ids, '{}'::uuid[]))[1:50])
    and (i.status = 'confirmed' or i.confidence = 'high')
    and i.category not in ('', '알 수 없음', '품목 아님')
    and i.form not in ('', '알 수 없음');
$$;

revoke all on function public.product_kinds(uuid[]) from public;
grant execute on function public.product_kinds(uuid[]) to authenticated;

-- ── 확인 ─────────────────────────────────────────────────────
select
  (select count(*) from public.product_info where unified_product_id is not null) as "표준 품목 설명",
  (select count(*) from public.product_info
    where unified_product_id is not null
      and (status = 'confirmed' or confidence = 'high')
      and category not in ('', '알 수 없음', '품목 아님')
      and form not in ('', '알 수 없음')) as "직원에게 보이는 것";
