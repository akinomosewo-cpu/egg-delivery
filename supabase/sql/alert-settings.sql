-- Alert settings (Admin > Manage) and the timed alerts.
-- Run after iphone-notifications.sql. Safe to run more than once. Deletes no
-- data, and never changes a switch that's already been set.

-- 1. One switch per alert, shared by every admin phone
create table if not exists public.alert_settings (
  kind text primary key,
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);
insert into public.alert_settings (kind) values
  ('receipt_mismatch'), ('no_scan'), ('claimed'), ('partial_delivered'), ('delivered'),
  ('crates_submitted'), ('unclaimed'), ('route_started'), ('arrived'),
  ('debt_resolved'), ('problem'), ('not_claimed'), ('too_long'), ('crates_owed'), ('day_summary')
on conflict (kind) do nothing;

alter table public.alert_settings enable row level security;
drop policy if exists "read alert settings" on public.alert_settings;
create policy "read alert settings" on public.alert_settings for select using (true);
drop policy if exists "change alert settings" on public.alert_settings;
create policy "change alert settings" on public.alert_settings for update using (true) with check (true);
grant select, update on public.alert_settings to anon, authenticated;
grant all on public.alert_settings to service_role;

-- 2. Remembers which timed alerts went out, so none is sent twice.
--    Only the function can see it.
create table if not exists public.alerts_sent (
  key text primary key,
  sent_at timestamptz not null default now()
);
alter table public.alerts_sent enable row level security;
grant all on public.alerts_sent to service_role;

-- 3. Also tell the function when a payment went through without a scan
create or replace function public.notify_iphone() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.event_type in ('claimed', 'unclaimed', 'route_started', 'arrived', 'delivered', 'partial_delivered', 'crates_submitted',
                       'debt_resolved', 'empty_crates_collected', 'receipt_mismatch')
     or (new.event_type = 'receipt_ok' and new.detail ~ '(Scanner turned off|couldn''t be read)') then
    perform net.http_post(
      url := 'https://jvyzafgapfqvtxxddbuq.supabase.co/functions/v1/notify-iphone',
      headers := '{"Content-Type": "application/json", "Authorization": "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imp2eXphZmdhcGZxdnR4eGRkYnVxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ5MTM2NTAsImV4cCI6MjEwMDQ4OTY1MH0.7HIR-5MvEsQWM3lusu6vL6S8SkdbGRcLjdI5UFfGapI"}'::jsonb,
      body := jsonb_build_object('event_id', new.id),
      timeout_milliseconds := 10000
    );
  end if;
  return new;
exception when others then
  return new; -- a notification problem must never stop a delivery from saving
end;
$$;

-- 4. Every 15 minutes from 7am to 10pm in Abuja (6:00 to 21:00 UTC), look for
--    the things that should have happened and didn't
create extension if not exists pg_cron;
select cron.schedule('iphone-timed-alerts', '*/15 6-20 * * *', $job$
  select net.http_post(
    url := 'https://jvyzafgapfqvtxxddbuq.supabase.co/functions/v1/notify-iphone',
    headers := '{"Content-Type": "application/json", "Authorization": "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imp2eXphZmdhcGZxdnR4eGRkYnVxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ5MTM2NTAsImV4cCI6MjEwMDQ4OTY1MH0.7HIR-5MvEsQWM3lusu6vL6S8SkdbGRcLjdI5UFfGapI"}'::jsonb,
    body := '{"timed": true}'::jsonb,
    timeout_milliseconds := 20000
  );
$job$);

-- 5. The older notify-admin function told the admins' Android phones about the
--    same events a second time, and doesn't know about the switches. Found by
--    what it calls, because the trigger names are swapped in the live database:
--    "notify-admin-on-event" is really the one behind the customer texts.
do $$
declare t record;
begin
  for t in select tgname from pg_trigger
    where tgrelid = 'public.delivery_events'::regclass and not tgisinternal
      and pg_get_triggerdef(oid) like '%/functions/v1/notify-admin''%'
  loop
    execute format('drop trigger %I on public.delivery_events', t.tgname);
  end loop;
end $$;
