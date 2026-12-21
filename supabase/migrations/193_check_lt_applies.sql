-- read-only check: how LT payments are applied to invoices (amounts only)
select json_build_object('ap',(select json_agg(json_build_object('pay',p.amount,'paid_on',p.paid_on,'inv',i.inv_no,'amt',a.*)) from payment_applies a join payments p on p.id=a.payment_id left join invoices i on i.id=a.invoice_id where p.company='LT')) as r;
