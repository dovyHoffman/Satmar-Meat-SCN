-- Private bucket for the phone-menu recordings (mp3). Only the eleven-tts function (service role) writes; it hands out short-lived links.
insert into storage.buckets (id, name, public) values ('menu-recordings', 'menu-recordings', false) on conflict (id) do nothing;
select 'ok' as r;
