-- GoSpark packs are priced in USD, matching account currency. Pack sizes are
-- unchanged. The stripe-buy-gosparks Edge Function reads the amount and
-- currency from the purchase row (copied from this table), so no function
-- change is needed. Existing purchase records keep their original currency.

update public.gospark_packs
set currency = 'USD',
    amount_minor = case code
      when 'spark-20' then 400
      when 'spark-50' then 800
      when 'spark-100' then 1300
      else amount_minor
    end,
    updated_at = now()
where code in ('spark-20', 'spark-50', 'spark-100');

-- Any other pack still priced in AUD moves to USD at a rounded rate.
update public.gospark_packs
set currency = 'USD',
    amount_minor = greatest(100, (round(amount_minor * 0.65 / 100.0) * 100)::integer),
    updated_at = now()
where currency = 'AUD';
