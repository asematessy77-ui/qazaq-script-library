-- Кем человек пришёл на платформу: читателем или сценаристом. Права доступа задаёт role, не это поле.
alter table users add column account_type text not null default 'reader' check (account_type in ('reader','writer'));
update users set account_type = 'writer' where occupation = 'screenwriter' or id in (select user_id from submissions);
alter table users alter column account_type drop default;
