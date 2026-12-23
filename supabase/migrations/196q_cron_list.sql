-- read only: names and schedules of the scheduled jobs (no commands)
select jobname, schedule, active from cron.job order by jobid;
