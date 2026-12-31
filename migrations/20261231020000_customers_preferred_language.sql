-- customers.preferred_language: the language staff use when writing to this customer.
--
-- Spec: customer-language-reminders. 'en' = English, 'pcm' = Nigerian Pidgin. Staff set it by hand
-- on the customer page; nothing detects it. Existing customers and new ones default to 'en', so no
-- row changes meaning and nothing has to be backfilled.
-- Only the reminder draft reads this column. It is never sent to the AI model.
--
-- Access: SELECT and INSERT are table-level grants, so they already cover the new column. UPDATE is a
-- column-level grant, so the new column is added to it. Row access stays with the existing
-- customers_select_staff, customers_insert_staff and customers_update_staff policies (owner,
-- manager, service_adviser of the same workshop). No policy, trigger, index or other grant changes.
-- Adding a column with a constant default does not rewrite the table.
alter table public.customers
  add column preferred_language text not null default 'en'
    constraint customers_preferred_language_check check (preferred_language in ('en', 'pcm'));
comment on column public.customers.preferred_language is
  'Language for reminder messages to this customer: en (English) or pcm (Nigerian Pidgin). Set by staff.';
grant update (preferred_language) on public.customers to authenticated;
