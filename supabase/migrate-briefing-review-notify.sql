-- =============================================================
-- 공부합시다 검수 알림 — 2026-11-30 (여러 번 실행해도 안전). migrate-briefing-review.sql 다음에 실행.
--
-- 검수 알림 글(/briefing/admin/review/message)에 검수 링크를 넣으려고, "알림 메시지에 넣을 링크"로 만든 링크만
-- 비밀값을 서버 키로 암호화해 둔다(token_enc). Aside 루틴이 그 글을 네이버웍스로 원장님께 보낸다.
-- notify_email · last_notified_at 은 봇으로 보내려던 칸인데, 크론·봇 대신 Aside 로 바꾸면서 쓰지 않는다.
-- 표에는 정책이 없다 = 서버만 읽는다.
-- =============================================================

alter table public.briefing_review_links add column if not exists notify_email text;
alter table public.briefing_review_links add column if not exists token_enc text;
alter table public.briefing_review_links add column if not exists last_notified_at timestamptz;

select count(*) as "알림 칸(3)"
  from information_schema.columns
 where table_name = 'briefing_review_links'
   and column_name in ('notify_email', 'token_enc', 'last_notified_at');
