-- Deletes ALL orders (and their items): use it once to clear the test orders before opening to real customers.
-- It does NOT touch products, settings, routes or the admin user. Run it in Supabase > SQL Editor.
-- Orders cannot be recovered afterwards.

-- 1. Look first: how many orders are there?
select count(*) as orders_to_delete from public.orders;

-- 2. Delete (order_items go with them: on delete cascade).
delete from public.orders;

-- 3. Payment proofs uploaded by test orders (private bucket "proofs").
-- Supabase does not allow deleting from storage.objects in SQL (it would leave orphaned files).
-- Do it from the dashboard instead: Storage > proofs > select all files and folders > Delete.

-- 4. Start numbering again at AC-0001.
alter sequence public.order_seq restart with 1;
