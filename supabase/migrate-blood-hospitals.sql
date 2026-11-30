-- =============================================================
-- 혈액 대장 — 병원 이름 통일 + 강아지 혈액 거점병원
-- Supabase SQL Editor 에서 통째로 실행하세요. 여러 번 실행해도 안전합니다.
--
-- 왜 필요한가
--   병원 이름을 손으로 적어서 "비엔", "비엔동물병원", "부천비엔동물병원" 처럼 같은 병원이
--   여러 이름으로 기록돼 있습니다. 또 거점병원(비엔·헬릭스)에서 받은 강아지 혈액은
--   거래명세서·금액을 챙길 필요가 없는데, 대장에서 그걸 구분할 수 없었습니다.
--
-- 무엇을 하나
--   1) blood_hospitals — 병원 목록 (표준 이름, 강아지 혈액 거점 여부)
--   2) blood_hospital_aliases — 병원의 "다른 이름" (예: 부천비엔 → 비엔동물의료센터)
--   3) blood_records.hospital_id / hospital_name_raw — 기록이 가리키는 병원, 원래 적혀 있던 이름
--   4) 기록이 저장될 때마다 병원 이름을 표준 이름으로 맞추는 장치(trigger)
--   5) 결제 방식에 'hub'(거점 · 정산 없음) 추가
--   6) 지난 기록 정리 — 병원 묶기, 거점 강아지 수령 중 "확인"으로 끝난 기록은 "거점"으로
--   7) 병원 관리 화면이 쓰는 함수 (이름 바꾸기·합치기, 관리자만)
--
-- 기록의 "수정 시각"(updated_at)은 바꾸지 않습니다 (이 표에는 수정 시각을 바꾸는 장치가 없음).
-- 원래 적혀 있던 이름은 hospital_name_raw 에 남습니다.
-- =============================================================

-- ── 1. 이름 비교용 열쇠 ───────────────────────────────────────
-- 띄어쓰기·기호·대소문자를 뺀 글자. "부천 비엔" = "부천비엔", "Kabb" = "KABB"
-- 앱의 bloodHospitalKey() (src/lib/blood/hospital.ts) 와 반드시 같은 규칙이어야 합니다.
create or replace function public.blood_hospital_key(p text)
returns text
language sql
immutable
as $$
  select regexp_replace(lower(normalize(coalesce(p, ''), NFKC)), '[^0-9a-z가-힣]', '', 'g');
$$;

-- ── 2. 병원 목록 · 다른 이름 ──────────────────────────────────
create table if not exists public.blood_hospitals (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  name_key text generated always as (public.blood_hospital_key(name)) stored,
  -- 강아지 혈액 거점병원: 여기서 받은 강아지 혈액은 명세서·금액을 챙기지 않는다 (고양이 혈액·출고는 해당 없음)
  dog_hub boolean not null default false,
  created_at timestamptz not null default now(),
  constraint blood_hospitals_key_unique unique (name_key),
  constraint blood_hospitals_key_not_empty check (name_key <> '')
);

create table if not exists public.blood_hospital_aliases (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.blood_hospitals(id) on delete cascade,
  alias text not null,
  alias_key text generated always as (public.blood_hospital_key(alias)) stored,
  created_at timestamptz not null default now(),
  constraint blood_hospital_aliases_key_unique unique (alias_key),
  constraint blood_hospital_aliases_key_not_empty check (alias_key <> '')
);
create index if not exists blood_hospital_aliases_hospital_idx on public.blood_hospital_aliases (hospital_id);

alter table public.blood_hospitals enable row level security;
alter table public.blood_hospital_aliases enable row level security;

-- 병원 목록은 직원 누구나 읽는다(혈액 등록 화면). 새 병원 추가는 누구나 — 단 거점 지정은 관리자만.
drop policy if exists "blood_hospitals read" on public.blood_hospitals;
create policy "blood_hospitals read" on public.blood_hospitals
  for select to authenticated using (true);
drop policy if exists "blood_hospitals insert" on public.blood_hospitals;
create policy "blood_hospitals insert" on public.blood_hospitals
  for insert to authenticated with check (dog_hub = false or public.is_admin());
drop policy if exists "blood_hospitals admin update" on public.blood_hospitals;
create policy "blood_hospitals admin update" on public.blood_hospitals
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "blood_hospitals admin delete" on public.blood_hospitals;
create policy "blood_hospitals admin delete" on public.blood_hospitals
  for delete to authenticated using (public.is_admin());

drop policy if exists "blood_hospital_aliases read" on public.blood_hospital_aliases;
create policy "blood_hospital_aliases read" on public.blood_hospital_aliases
  for select to authenticated using (true);
drop policy if exists "blood_hospital_aliases admin write" on public.blood_hospital_aliases;
create policy "blood_hospital_aliases admin write" on public.blood_hospital_aliases
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- 세미나실 화면 계정 막기 (migrate-display-account.sql 을 이미 실행했다면 새 표에도 같은 제한)
do $$
declare
  t text;
begin
  if to_regprocedure('public.is_display()') is null then
    return;
  end if;
  foreach t in array array['blood_hospitals', 'blood_hospital_aliases'] loop
    execute format('drop policy if exists "block_display_account" on public.%I', t);
    execute format(
      'create policy "block_display_account" on public.%I as restrictive for all to authenticated '
      'using (not (select public.is_display())) with check (not (select public.is_display()))',
      t
    );
  end loop;
end $$;

-- ── 3. 기록 → 병원 ───────────────────────────────────────────
alter table public.blood_records add column if not exists hospital_id uuid references public.blood_hospitals(id) on delete set null;
alter table public.blood_records add column if not exists hospital_name_raw text;
create index if not exists blood_records_hospital_idx on public.blood_records (hospital_id);

-- 적힌 이름 → 병원 id (표준 이름 먼저, 그다음 다른 이름). 못 찾으면 null
create or replace function public.resolve_blood_hospital(p text)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select id from public.blood_hospitals where name_key = public.blood_hospital_key(p)),
    (select hospital_id from public.blood_hospital_aliases where alias_key = public.blood_hospital_key(p))
  );
$$;

-- ── 4. 저장할 때 병원 이름 맞추기 ────────────────────────────
--   · 병원을 골라서(hospital_id) 저장하면 → 이름을 그 병원의 표준 이름으로
--   · 이름만 적어 저장하면(예전 화면) → 같은 병원을 찾아 붙이고, 없으면 새 병원으로 만든다
create or replace function public.blood_records_hospital()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  canonical text;
  hid uuid;
begin
  if new.hospital_id is null
     or (tg_op = 'UPDATE'
         and new.hospital_name is distinct from old.hospital_name
         and new.hospital_id is not distinct from old.hospital_id) then
    if public.blood_hospital_key(new.hospital_name) = '' then
      return new;
    end if;
    hid := public.resolve_blood_hospital(new.hospital_name);
    if hid is null then
      insert into public.blood_hospitals (name) values (btrim(regexp_replace(new.hospital_name, '\s+', ' ', 'g')))
      on conflict (name_key) do nothing
      returning id into hid;
      if hid is null then
        hid := public.resolve_blood_hospital(new.hospital_name);
      end if;
    end if;
    new.hospital_id := hid;
  end if;

  select name into canonical from public.blood_hospitals where id = new.hospital_id;
  if canonical is not null and new.hospital_name is distinct from canonical then
    new.hospital_name_raw := coalesce(new.hospital_name_raw, new.hospital_name);
    new.hospital_name := canonical;
  end if;
  return new;
end;
$$;

drop trigger if exists blood_records_hospital on public.blood_records;
create trigger blood_records_hospital
  before insert or update of hospital_name, hospital_id on public.blood_records
  for each row execute function public.blood_records_hospital();

-- ── 5. 결제 방식에 '거점' 추가 ───────────────────────────────
do $$
declare
  c record;
begin
  for c in
    select conname from pg_constraint
     where conrelid = 'public.blood_records'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%settlement_type%'
  loop
    execute format('alter table public.blood_records drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.blood_records add constraint blood_records_settlement_type_check
  check (settlement_type is null or settlement_type in ('invoice', 'transfer', 'confirm_only', 'hub'));

-- ── 6. 병원 목록 채우기 + 지난 기록 정리 ─────────────────────
-- (1) 같은 병원으로 묶을 이름 (2026-11-27 사용자 확인)
--     한국고양이혈액센터 와 고양이혈액은행 은 다른 곳.
--     "혈액은행"·"한국혈액은행" 은 어디인지 몰라 따로 둔다 — 병원 관리 화면에서 합칠 수 있음.
insert into public.blood_hospitals (name, dog_hub) values
  ('비엔동물의료센터', true),
  ('헬릭스동물메디컬센터', true),
  ('한국동물혈액은행', false),
  ('한국고양이혈액센터', false),
  ('고양이혈액은행', false),
  ('시그니처동물병원', false),
  ('넬동물병원', false),
  ('웨스턴동물병원', false),
  ('노원N동물병원', false)
on conflict (name_key) do nothing;

insert into public.blood_hospital_aliases (hospital_id, alias)
select h.id, a.alias
  from (values
    ('비엔동물의료센터', '비엔동물전문의료센터'),
    ('비엔동물의료센터', '비엔동물전문의로센터'),
    ('비엔동물의료센터', '비엔동물병원'),
    ('비엔동물의료센터', '비엔'),
    ('비엔동물의료센터', '부천비엔'),
    ('비엔동물의료센터', '비엔부천'),
    ('비엔동물의료센터', '부천비엔동물병원'),
    ('비엔동물의료센터', '부천비엔동물전문의료센터'),
    ('헬릭스동물메디컬센터', '헬릭스'),
    ('헬릭스동물메디컬센터', '헬릭스동물병원'),
    ('한국동물혈액은행', 'KABB'),
    ('한국고양이혈액센터', '고양이혈액센터'),
    ('넬동물병원', '넬'),
    ('웨스턴동물병원', '웨스턴'),
    ('노원N동물병원', '노원N')
  ) as a(hospital, alias)
  join public.blood_hospitals h on h.name_key = public.blood_hospital_key(a.hospital)
on conflict (alias_key) do nothing;

-- (2) 위에 없는 이름은 그 이름 그대로 병원 하나 (표기만 다르면 가장 많이 쓴 표기로)
insert into public.blood_hospitals (name)
select t.nm
  from (
    select distinct on (s.k) s.nm, s.k
      from (
        select btrim(regexp_replace(hospital_name, '\s+', ' ', 'g')) as nm,
               public.blood_hospital_key(hospital_name) as k,
               count(*) as n
          from public.blood_records
         where hospital_id is null
           and public.resolve_blood_hospital(hospital_name) is null
           and public.blood_hospital_key(hospital_name) <> ''
         group by 1, 2
      ) s
     order by s.k, s.n desc, s.nm
  ) t
on conflict (name_key) do nothing;

-- (3) 기록에 병원 붙이기 → 장치가 이름을 표준 이름으로 바꾸고 원래 이름은 hospital_name_raw 에 남긴다
update public.blood_records
   set hospital_id = public.resolve_blood_hospital(hospital_name)
 where hospital_id is null;

-- (4) 거점병원에서 받은 강아지 혈액 중 "확인"으로 끝난 기록 → "거점"
--     명세서·입금으로 처리된 기록은 실제 있었던 일이라 그대로 둔다. 아직 미확인인 기록도 그대로(관리자가 확인).
update public.blood_records r
   set settlement_type = 'hub'
  from public.blood_hospitals h
 where r.hospital_id = h.id
   and h.dog_hub
   and r.type = 'received'
   and r.animal_type = 'dog'
   and r.status = 'confirmed'
   and r.settlement_type = 'confirm_only';

-- ── 7. 병원 관리 화면용 함수 (관리자만) ──────────────────────

-- 병원 이름 바꾸기: 예전 이름은 "다른 이름"으로 남기고, 기록의 이름도 새 이름으로
create or replace function public.rename_blood_hospital(p_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  old_name text;
  new_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  k text := public.blood_hospital_key(p_name);
  other uuid;
begin
  if not public.is_admin() then
    raise exception 'NOT_ADMIN';
  end if;
  if k = '' then
    raise exception 'EMPTY_NAME';
  end if;
  select name into old_name from public.blood_hospitals where id = p_id;
  if old_name is null then
    raise exception 'NOT_FOUND';
  end if;
  other := public.resolve_blood_hospital(new_name);
  if other is not null and other <> p_id then
    raise exception 'NAME_TAKEN';
  end if;

  delete from public.blood_hospital_aliases where hospital_id = p_id and alias_key = k;
  update public.blood_hospitals set name = new_name where id = p_id;
  if public.blood_hospital_key(old_name) <> k then
    insert into public.blood_hospital_aliases (hospital_id, alias) values (p_id, old_name)
    on conflict (alias_key) do nothing;
  end if;
  update public.blood_records set hospital_name = new_name where hospital_id = p_id and hospital_name <> new_name;
end;
$$;

-- 두 병원 합치기: p_from 의 기록·다른 이름을 p_into 로 옮기고 p_from 을 지운다.
-- 거점 표시는 p_into 의 것을 쓴다.
create or replace function public.merge_blood_hospitals(p_from uuid, p_into uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  from_name text;
  into_name text;
  moved integer;
begin
  if not public.is_admin() then
    raise exception 'NOT_ADMIN';
  end if;
  if p_from = p_into then
    raise exception 'SAME_HOSPITAL';
  end if;
  select name into from_name from public.blood_hospitals where id = p_from;
  select name into into_name from public.blood_hospitals where id = p_into;
  if from_name is null or into_name is null then
    raise exception 'NOT_FOUND';
  end if;

  update public.blood_records
     set hospital_name_raw = coalesce(hospital_name_raw, hospital_name),
         hospital_id = p_into,
         hospital_name = into_name
   where hospital_id = p_from;
  get diagnostics moved = row_count;

  update public.blood_hospital_aliases set hospital_id = p_into where hospital_id = p_from;
  delete from public.blood_hospitals where id = p_from;
  insert into public.blood_hospital_aliases (hospital_id, alias) values (p_into, from_name)
  on conflict (alias_key) do nothing;
  return moved;
end;
$$;

revoke all on function public.rename_blood_hospital(uuid, text) from public, anon;
revoke all on function public.merge_blood_hospitals(uuid, uuid) from public, anon;
grant execute on function public.rename_blood_hospital(uuid, text) to authenticated;
grant execute on function public.merge_blood_hospitals(uuid, uuid) to authenticated;
grant execute on function public.resolve_blood_hospital(text) to authenticated;

-- =============================================================
-- 확인 (실행 후 결과를 보면 됩니다)
-- =============================================================
-- (1) 병원별 기록 수 — 비엔동물의료센터·헬릭스동물메디컬센터 가 거점(true)
select h.name, h.dog_hub, count(r.id) as records,
       string_agg(distinct r.hospital_name_raw, ', ') as original_names
  from public.blood_hospitals h
  left join public.blood_records r on r.hospital_id = h.id
 group by h.id
 order by records desc;

-- (2) 병원이 안 붙은 기록 — 비어 있어야 정상
select id, hospital_name from public.blood_records where hospital_id is null;
