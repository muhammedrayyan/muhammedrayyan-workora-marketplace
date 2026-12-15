-- GoWorkora merchandise shop (/merchandise). Anyone can buy, signed in or
-- not. Prices live here, never in the browser: the merch-checkout function
-- reads them to build the Stripe Checkout (USD, test mode), and stripe-webhook
-- marks the order paid with process_merch_webhook_event once Stripe confirms.
-- Orders are written only by those two functions (service role).

create table if not exists public.merch_products (
  id text primary key check (id ~ '^[a-z][a-z0-9-]{2,39}$'),
  name text not null check (length(name) between 2 and 80),
  description text not null default '' check (length(description) <= 400),
  category text not null check (category in ('apparel', 'accessories', 'desk')),
  price_minor integer not null check (price_minor between 100 and 100000),
  currency text not null default 'USD' check (currency = 'USD'),
  sizes text[] check (sizes is null or cardinality(sizes) between 1 and 8),
  image_path text not null check (image_path ~ '^/assets/merch/[a-z0-9-]+\.svg$'),
  badge text check (badge is null or length(badge) <= 24),
  active boolean not null default true,
  sort_order integer not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.merch_orders (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  status text not null default 'pending' check (status in ('pending', 'paid', 'cancelled', 'fulfilled', 'refunded')),
  buyer_user_id uuid references auth.users(id) on delete set null,
  email text,
  items jsonb not null check (jsonb_typeof(items) = 'array'),
  subtotal_minor integer not null check (subtotal_minor > 0),
  shipping_minor integer,
  total_minor integer,
  currency text not null default 'USD' check (currency = 'USD'),
  shipping_name text,
  shipping_address jsonb,
  request_fingerprint text,
  stripe_checkout_session_id text unique,
  stripe_payment_intent_id text,
  paid_event_id text,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists merch_orders_fingerprint_idx on public.merch_orders (request_fingerprint, created_at desc);
create index if not exists merch_orders_buyer_idx on public.merch_orders (buyer_user_id, created_at desc);

alter table public.merch_products enable row level security;
alter table public.merch_orders enable row level security;

drop policy if exists merch_products_read on public.merch_products;
create policy merch_products_read on public.merch_products for select to anon, authenticated using (active or public.is_admin());

-- A signed-in buyer sees their own orders; administrators see all. No one writes directly.
drop policy if exists merch_orders_read on public.merch_orders;
create policy merch_orders_read on public.merch_orders for select to authenticated
  using (buyer_user_id = auth.uid() or public.is_admin());

revoke all on public.merch_products from anon, authenticated;
revoke all on public.merch_orders from anon, authenticated;
grant select on public.merch_products to anon, authenticated;
grant select on public.merch_orders to authenticated;

/**
 * Stripe confirmed (or expired) a shop checkout. Idempotent: a repeated event,
 * or one for an order already paid, changes nothing. Amounts come from Stripe.
 */
create or replace function public.process_merch_webhook_event(
  p_provider_event_id text,
  p_event_type text,
  p_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  order_id uuid := nullif(p_payload->>'order_id', '')::uuid;
  current_order public.merch_orders%rowtype;
begin
  select * into current_order from public.merch_orders where id = order_id for update;
  if not found then
    return jsonb_build_object('processed', true, 'status', 'ignored_unknown_order');
  end if;
  if current_order.paid_event_id = p_provider_event_id then
    return jsonb_build_object('processed', true, 'duplicate', true, 'status', current_order.status);
  end if;

  if p_event_type = 'checkout.session.completed' and p_payload->>'payment_status' = 'paid' then
    if current_order.status <> 'pending' then
      return jsonb_build_object('processed', true, 'duplicate', true, 'status', current_order.status);
    end if;
    update public.merch_orders set
      status = 'paid',
      email = coalesce(nullif(p_payload->>'email', ''), email),
      shipping_name = nullif(p_payload->>'shipping_name', ''),
      shipping_address = case when jsonb_typeof(p_payload->'shipping_address') = 'object' then p_payload->'shipping_address' end,
      -- Stripe doesn't always send the shipping cost on the event: total minus the items is the same thing.
      shipping_minor = coalesce(nullif(p_payload->>'shipping_minor', '')::integer, nullif(p_payload->>'amount_total', '')::integer - subtotal_minor),
      total_minor = nullif(p_payload->>'amount_total', '')::integer,
      stripe_payment_intent_id = nullif(p_payload->>'payment_intent_id', ''),
      paid_event_id = p_provider_event_id,
      paid_at = now(),
      updated_at = now()
    where id = order_id;
    return jsonb_build_object('processed', true, 'status', 'paid');
  end if;

  if p_event_type = 'checkout.session.expired' and current_order.status = 'pending' then
    update public.merch_orders set status = 'cancelled', updated_at = now() where id = order_id;
    return jsonb_build_object('processed', true, 'status', 'cancelled');
  end if;
  return jsonb_build_object('processed', true, 'status', 'ignored');
end;
$$;
revoke all on function public.process_merch_webhook_event(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.process_merch_webhook_event(text, text, jsonb) to service_role;

-- The launch range. Prices are placeholders until the range is confirmed.
insert into public.merch_products (id, name, description, category, price_minor, sizes, image_path, badge, sort_order) values
  ('plan-track-tee', 'Plan · Track · Verify · Pay tee', 'Heavyweight cotton tee in night black, with the four steps printed in gold across the chest.', 'apparel', 3200, array['XS','S','M','L','XL','XXL'], '/assets/merch/plan-track-tee.svg', 'New', 10),
  ('ora-hoodie', 'Ora hoodie', 'Brushed-fleece hoodie with the gold GoWorkora mark on the chest and “Ask Ora” on the sleeve.', 'apparel', 6800, array['S','M','L','XL','XXL'], '/assets/merch/ora-hoodie.svg', 'Bestseller', 20),
  ('gold-mark-cap', 'Gold mark cap', 'Six-panel cotton cap with an embroidered gold mark and an adjustable strap. One size.', 'apparel', 2800, null, '/assets/merch/gold-mark-cap.svg', null, 30),
  ('done-means-mug', '“Done means” mug', 'A 12 oz ceramic mug with the checklist every good milestone starts with. Dishwasher safe.', 'desk', 1800, null, '/assets/merch/done-means-mug.svg', null, 40),
  ('milestone-notebook', 'Milestone notebook', 'A5 dot-grid notebook, 120 pages, with a gold-foil milestone tracker inside the cover.', 'desk', 1600, null, '/assets/merch/milestone-notebook.svg', null, 50),
  ('escrow-tote', 'Held safely tote', 'Heavy canvas tote that holds a laptop and the day’s work, printed with “Held safely until approved”.', 'accessories', 2200, null, '/assets/merch/escrow-tote.svg', null, 60),
  ('sticker-pack', 'Sticker pack', 'Six matte vinyl stickers: the mark, Ora, and the four steps. Laptop and bottle friendly.', 'accessories', 800, null, '/assets/merch/sticker-pack.svg', null, 70)
on conflict (id) do nothing;
