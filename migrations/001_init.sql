create extension if not exists pg_trgm;

-- Поиск без учёта регистра и казахских букв: «қыз» находится по «кыз».
create function norm(s text) returns text language sql immutable parallel safe as
$$ select translate(lower(coalesce(s, '') collate "und-x-icu"), 'әғқңөұүһіё', 'агкноуухие') $$;

create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email)),
  password_hash text not null,
  first_name text not null,
  last_name text not null,
  phone text,
  city text,
  occupation text not null,
  role text not null default 'user' check (role in ('user','moderator','admin')),
  locale text not null default 'ru' check (locale in ('kk','ru','en')),
  email_verified_at timestamptz,
  blocked_at timestamptz,
  last_login_at timestamptz,
  created_at timestamptz not null default now()
);

create table sessions (
  token_hash text primary key,
  user_id uuid not null references users on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index on sessions (user_id);

create table auth_tokens (
  token_hash text primary key,
  user_id uuid not null references users on delete cascade,
  kind text not null check (kind in ('verify','reset')),
  expires_at timestamptz not null
);
create index on auth_tokens (user_id);

create table consents (
  id bigint generated always as identity primary key,
  user_id uuid not null references users on delete cascade,
  kind text not null check (kind in ('personal_data','terms')),
  doc_version text not null,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz
);
create unique index on consents (user_id, kind) where revoked_at is null;

create table files (
  id uuid primary key default gen_random_uuid(),
  original_name text not null,
  mime text not null,
  size bigint not null,
  sha256 text not null,
  pages int,
  created_at timestamptz not null default now()
);

create table authors (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name_kk text not null default '',
  name_ru text not null default '',
  name_en text not null default '',
  bio_kk text not null default '',
  bio_ru text not null default '',
  bio_en text not null default '',
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  check (name_kk || name_ru || name_en <> '')
);

create table submissions (
  id uuid primary key default gen_random_uuid(),
  number int generated always as identity unique,
  user_id uuid not null references users on delete cascade,
  status text not null default 'new'
    check (status in ('new','review','needs_info','approved','rejected','published')),
  title_kk text not null default '',
  title_ru text not null default '',
  title_en text not null default '',
  logline text not null,
  synopsis text not null default '',
  authors text not null,
  language text not null,
  format text not null,
  genres text[] not null,
  film_year int not null check (film_year between 1900 and 2100),
  director text not null,
  studio text not null default '',
  film_url text not null,
  rights_basis text not null check (rights_basis in ('sole_author','co_authors','rights_holder')),
  rights_comment text not null default '',
  script_file_id uuid not null references files,
  rights_file_id uuid references files,
  checked_release boolean not null default false,
  checked_rights boolean not null default false,
  rights_note text not null default '',
  withdrawn_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (title_kk || title_ru || title_en <> ''),
  check (rights_basis = 'sole_author' or rights_file_id is not null),
  -- Одобрение без проверки выхода фильма и прав невозможно даже в обход интерфейса.
  check (status not in ('approved','published') or (checked_release and checked_rights and rights_note <> '')),
  check (status <> 'published' or withdrawn_at is null)
);
create index on submissions (user_id);
create index on submissions (status, created_at);

create table submission_events (
  id bigint generated always as identity primary key,
  submission_id uuid not null references submissions on delete cascade,
  actor_id uuid references users on delete set null,
  by_team boolean not null,
  status text not null,
  comment text not null default '',
  created_at timestamptz not null default now()
);
create index on submission_events (submission_id);

create table scripts (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  submission_id uuid unique references submissions on delete cascade,
  title_kk text not null default '',
  title_ru text not null default '',
  title_en text not null default '',
  logline_kk text not null default '',
  logline_ru text not null default '',
  logline_en text not null default '',
  synopsis_kk text not null default '',
  synopsis_ru text not null default '',
  synopsis_en text not null default '',
  excerpt text not null default '',
  language text not null,
  format text not null,
  genres text[] not null,
  film_year int not null check (film_year between 1900 and 2100),
  director text not null,
  studio text not null default '',
  film_url text not null default '',
  file_id uuid not null references files,
  rights_note text not null default '',
  is_demo boolean not null default false,
  search text not null default '',
  published_at timestamptz,
  created_at timestamptz not null default now(),
  check (title_kk || title_ru || title_en <> ''),
  check (published_at is null or is_demo or rights_note <> '')
);
create index on scripts using gin (search gin_trgm_ops);
create index on scripts using gin (genres);
create index on scripts (published_at desc) where published_at is not null;

create table script_authors (
  script_id uuid not null references scripts on delete cascade,
  author_id uuid not null references authors on delete cascade,
  position int not null,
  primary key (script_id, author_id)
);
create index on script_authors (author_id);

create table downloads (
  id bigint generated always as identity primary key,
  user_id uuid references users on delete set null,
  script_id uuid references scripts on delete set null,
  script_title text not null,
  created_at timestamptz not null default now()
);
create index on downloads (user_id, created_at desc);
create index on downloads (script_id);
create index on downloads (created_at desc);

create table audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references users on delete set null,
  action text not null,
  entity text not null default '',
  details text not null default '',
  created_at timestamptz not null default now()
);
create index on audit_log (created_at desc);
