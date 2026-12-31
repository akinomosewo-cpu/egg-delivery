-- iPhone notifications: tells the notify-iphone function when something happens
-- on a delivery. Safe to run more than once. Deletes no data.

-- 1. The old list of allowed event names refuses the newer receipt checks
alter table delivery_events drop constraint if exists delivery_events_event_type_check;

-- 2. Lets the database call the function in the background
create extension if not exists pg_net;

create or replace function notify_iphone() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.event_type in ('claimed', 'delivered', 'partial_delivered', 'crates_submitted', 'receipt_mismatch') then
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

drop trigger if exists notify_iphone on delivery_events;
create trigger notify_iphone after insert on delivery_events
  for each row execute function notify_iphone();
