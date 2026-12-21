-- read-only check: LT invoices and payments (amounts only)
select json_build_object(
 'inv',(select json_agg(json_build_object('no',inv_no,'d',inv_date,'a',amount,'n',note,'v',voided) order by inv_date) from invoices where company='LT'),
 'pay',(select json_agg(p order by p.created_at) from (select * from payments where company='LT') p)
) as r;
