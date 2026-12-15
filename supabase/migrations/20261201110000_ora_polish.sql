-- Ask Ora polish: conversation memory.
--
-- ora_conversations.state holds what a chat is currently about (the task,
-- contract, milestone and freelancer it last discussed, and the applicant or
-- task list it last showed, in order) so follow-ups like "fund it", "the
-- second one" or "and last month?" resolve. The ask-ora function writes it
-- (service role) after each answer; it only narrows which of the client's own
-- rows a request means, and every action still goes through the same checks
-- and confirmations. It is the owner's data like the rest of the chat: the
-- existing owner-only select policy covers it and clients still cannot write.
--
-- Re-runnable: every statement is idempotent.

alter table public.ora_conversations add column if not exists state jsonb not null default '{}'::jsonb;

alter table public.ora_conversations drop constraint if exists ora_conversations_state_check;
alter table public.ora_conversations add constraint ora_conversations_state_check
  check (jsonb_typeof(state) = 'object' and pg_column_size(state) <= 16384);

comment on column public.ora_conversations.state is 'Ask Ora conversation memory: the task, contract, milestone, freelancer and last list the chat is about, so follow-ups resolve. Written only by the ask-ora function; owner-only like the chat.';
