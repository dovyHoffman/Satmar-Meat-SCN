-- read-only: the heaviest queries (normalized text, no data values) to find what runs the database out of memory
select json_agg(x) as r from (
  select calls, round(total_exec_time::numeric/1000) as total_s, round(mean_exec_time::numeric) as avg_ms, rows,
         round((shared_blks_read+temp_blks_written)::numeric*8/1024) as io_mb, left(regexp_replace(query,'\s+',' ','g'),220) as q
    from pg_stat_statements where dbid=(select oid from pg_database where datname=current_database())
   order by total_exec_time desc limit 18) x;
select json_build_object('conns',(select count(*) from pg_stat_activity),'by_app',(select json_agg(json_build_object('app',application_name,'n',n)) from (select application_name,count(*) n from pg_stat_activity group by 1 order by 2 desc limit 8) a),
 'work_mem',current_setting('work_mem'),'shared_buffers',current_setting('shared_buffers'),'max_conn',current_setting('max_connections'),
 'cron',(select json_agg(json_build_object('s',schedule,'cmd',left(command,90))) from cron.job)) as r;
