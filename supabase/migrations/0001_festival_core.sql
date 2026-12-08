create extension if not exists pgcrypto;

create type public.event_type as enum ('individual','group');
create type public.competition_mode as enum ('on_stage','off_stage');
create type public.event_status as enum ('draft','open','closed','completed');
create type public.registration_status as enum ('confirmed','cancelled','rejected');
create type public.result_status as enum ('draft','published');
create type public.admin_role as enum ('super_admin','event_coordinator','result_manager');
create type public.department_scoring_policy as enum ('same_department_only','each_represented_department','team_leader_department');

create table public.departments (
 id uuid primary key default gen_random_uuid(), name text not null unique,
 abbreviation text not null unique, is_active boolean not null default true,
 created_at timestamptz not null default now()
);
create table public.students (
 id uuid primary key default gen_random_uuid(), auth_user_id uuid unique references auth.users(id) on delete set null,
 admission_number text not null unique, name text not null, department_id uuid not null references public.departments(id),
 semester integer not null check (semester between 1 and 12), is_verified boolean not null default false,
 is_blocked boolean not null default false, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index students_department_idx on public.students(department_id);
create table public.admins (
 id uuid primary key default gen_random_uuid(), auth_user_id uuid not null unique references auth.users(id) on delete cascade,
 name text not null, email text not null unique, role public.admin_role not null,
 is_active boolean not null default true, created_at timestamptz not null default now()
);
create table public.admin_event_assignments (
 admin_id uuid not null references public.admins(id) on delete cascade,
 event_id uuid not null references public.events(id) on delete cascade,
 primary key(admin_id,event_id)
);
create table public.events (
 id uuid primary key default gen_random_uuid(), name text not null, slug text not null unique, description text,
 event_type public.event_type not null, competition_mode public.competition_mode not null,
 min_team_size integer not null default 1, max_team_size integer not null default 1,
 scoring_policy public.department_scoring_policy not null default 'same_department_only',
 registration_deadline timestamptz, event_date date, start_time time, venue text,
 status public.event_status not null default 'draft', created_by uuid references public.admins(id),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 check (min_team_size >= 1 and max_team_size >= min_team_size),
 check (event_type = 'group' or (min_team_size = 1 and max_team_size = 1))
);
create index events_status_idx on public.events(status); create index events_date_idx on public.events(event_date);
create table public.event_rules (
 id uuid primary key default gen_random_uuid(), event_id uuid not null references public.events(id) on delete cascade,
 title text, description text, file_url text, display_order integer not null default 0, created_at timestamptz not null default now()
);
create table public.event_eligible_departments (
 event_id uuid not null references public.events(id) on delete cascade,
 department_id uuid not null references public.departments(id), primary key(event_id,department_id)
);
create table public.registrations (
 id uuid primary key default gen_random_uuid(), event_id uuid not null references public.events(id),
 registration_type public.event_type not null, team_name text,
 team_leader_id uuid not null references public.students(id), status public.registration_status not null default 'confirmed',
 registered_at timestamptz not null default now(), cancelled_at timestamptz,
 unique(event_id,id), check ((registration_type='individual' and team_name is null) or registration_type='group')
);
create index registrations_event_idx on public.registrations(event_id);
create index registrations_leader_idx on public.registrations(team_leader_id);
create table public.registration_members (
 id uuid primary key default gen_random_uuid(), registration_id uuid not null references public.registrations(id) on delete cascade,
 student_id uuid not null references public.students(id), unique(registration_id,student_id)
);
create index registration_members_student_idx on public.registration_members(student_id);
create table public.results (
 id uuid primary key default gen_random_uuid(), event_id uuid not null references public.events(id),
 registration_id uuid not null references public.registrations(id), position integer not null check(position between 1 and 3),
 points integer not null check(points >= 0), status public.result_status not null default 'draft',
 entered_by uuid references public.admins(id), published_by uuid references public.admins(id),
 published_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(event_id,registration_id), unique(event_id,position)
);
create table public.result_department_points (
 id uuid primary key default gen_random_uuid(), result_id uuid not null references public.results(id) on delete cascade,
 department_id uuid not null references public.departments(id), points integer not null check(points>=0),
 unique(result_id,department_id)
);
create table public.announcements (
 id uuid primary key default gen_random_uuid(), title text not null, content text not null,
 is_published boolean not null default false, created_by uuid references public.admins(id), created_at timestamptz not null default now()
);
create table public.audit_logs (
 id uuid primary key default gen_random_uuid(), admin_id uuid references public.admins(id), action text not null,
 entity_type text not null, entity_id uuid, old_data jsonb, new_data jsonb, reason text, created_at timestamptz not null default now()
);
create table public.festival_settings (
 key text primary key, value jsonb not null, updated_at timestamptz not null default now()
);
insert into public.festival_settings(key,value) values
 ('participation_limits','{"individual_on_stage":5,"group_on_stage":3,"total_on_stage":8}'::jsonb),
 ('individual_points','{"1":5,"2":3,"3":1}'::jsonb),
 ('group_points','{"1":10,"2":6,"3":2}'::jsonb),
 ('tie_policy','{"mode":"shared_rank"}'::jsonb)
on conflict(key) do nothing;
insert into public.departments(name,abbreviation) values
 ('Computer Science and Engineering','CSE'),('Electronics and Communication Engineering','ECE'),
 ('Mechanical Engineering','ME'),('Civil Engineering','CE'),('Electrical and Electronics Engineering','EEE'),
 ('Business Administration','BBA') on conflict do nothing;

-- Private-by-default. Public pages expose only active departments, open events,
-- and published results; all writes go through trusted server functions.
alter table public.departments enable row level security;
alter table public.students enable row level security;
alter table public.admins enable row level security;
alter table public.admin_event_assignments enable row level security;
alter table public.events enable row level security;
alter table public.event_rules enable row level security;
alter table public.event_eligible_departments enable row level security;
alter table public.registrations enable row level security;
alter table public.registration_members enable row level security;
alter table public.results enable row level security;
alter table public.result_department_points enable row level security;
alter table public.announcements enable row level security;
alter table public.audit_logs enable row level security;
alter table public.festival_settings enable row level security;

create policy departments_public_active on public.departments for select to anon, authenticated using (is_active);
create policy events_public_open on public.events for select to anon, authenticated using (status='open');
create policy rules_for_open_events on public.event_rules for select to anon, authenticated
 using (exists(select 1 from public.events e where e.id=event_id and e.status='open'));
create policy eligibility_for_open_events on public.event_eligible_departments for select to anon, authenticated
 using (exists(select 1 from public.events e where e.id=event_id and e.status='open'));
create policy results_public_published on public.results for select to anon, authenticated using (status='published');
create policy allocations_for_published_results on public.result_department_points for select to anon, authenticated
 using (exists(select 1 from public.results r where r.id=result_id and r.status='published'));
create policy announcements_public_published on public.announcements for select to anon, authenticated using (is_published);

create or replace function public.current_admin_role()
returns public.admin_role language sql stable security definer set search_path=public,auth as $$
 select role from public.admins where auth_user_id=auth.uid() and is_active limit 1
$$;
revoke all on function public.current_admin_role() from public;
grant execute on function public.current_admin_role() to authenticated;

create policy own_student_profile on public.students for select to authenticated using(auth_user_id=auth.uid());
create policy own_admin_record on public.admins for select to authenticated using(auth_user_id=auth.uid());
create policy own_registrations on public.registrations for select to authenticated using (
 exists(select 1 from public.registration_members m join public.students s on s.id=m.student_id where m.registration_id=registrations.id and s.auth_user_id=auth.uid())
 or exists(select 1 from public.students s where s.id=registrations.team_leader_id and s.auth_user_id=auth.uid())
);
create policy own_registration_members on public.registration_members for select to authenticated using (
 exists(select 1 from public.students s where s.id=student_id and s.auth_user_id=auth.uid())
);
create policy own_results on public.results for select to authenticated using (
 status='published' or exists(select 1 from public.registration_members m join public.students s on s.id=m.student_id where m.registration_id=results.registration_id and s.auth_user_id=auth.uid())
);

-- Public read models contain published placements only, never admission numbers.
create view public.published_event_results as
 select e.id as event_id,e.name as event_name,e.event_type,r.position,r.points,
        reg.team_name, jsonb_agg(distinct jsonb_build_object('name',s.name,'department',d.abbreviation)) as participants,
        r.published_at
 from public.results r join public.events e on e.id=r.event_id
 join public.registrations reg on reg.id=r.registration_id
 join public.registration_members rm on rm.registration_id=reg.id
 join public.students s on s.id=rm.student_id join public.departments d on d.id=s.department_id
 where r.status='published'
 group by e.id,e.name,e.event_type,r.position,r.points,reg.team_name,r.published_at;
grant select on public.published_event_results to anon,authenticated;

create view public.public_department_leaderboard as
 select d.id as department_id,d.name,d.abbreviation,
        coalesce(sum(p.points),0)::integer as points,
        count(*) filter(where r.position=1)::integer as first_place,
        count(*) filter(where r.position=2)::integer as second_place,
        count(*) filter(where r.position=3)::integer as third_place
 from public.departments d left join public.result_department_points p on p.department_id=d.id
 left join public.results r on r.id=p.result_id and r.status='published'
 where d.is_active group by d.id,d.name,d.abbreviation;
grant select on public.public_department_leaderboard to anon,authenticated;

-- Atomic registration endpoint. Caller identity comes from Supabase Auth;
-- client-provided student IDs are accepted only for verified roster members.
create or replace function public.register_for_event(p_event_id uuid,p_student_ids uuid[],p_team_name text default null)
returns uuid language plpgsql security definer set search_path=public,auth as $$
declare v_event public.events%rowtype; v_self uuid; v_count integer; v_ind integer; v_group integer; v_total integer;
 v_registration uuid; v_member_count integer; v_student uuid; v_bad boolean;
begin
 v_self:=auth.uid();
 if v_self is null then raise exception 'Sign in is required.' using errcode='28000'; end if;
 select * into v_event from public.events where id=p_event_id for update;
 if not found or v_event.status<>'open' then raise exception 'Registration is closed for this event.'; end if;
 if v_event.registration_deadline is not null and now()>v_event.registration_deadline then raise exception 'The registration deadline has passed.'; end if;
 if (v_event.event_type='group' and (p_team_name is null or trim(p_team_name)='')) or (v_event.event_type='individual' and coalesce(array_length(p_student_ids,1),0)<>1) then
   raise exception 'Registration details do not match this event.';
 end if;
 if coalesce(array_length(p_student_ids,1),0)=0 or (v_event.event_type='individual' and array_length(p_student_ids,1)<>1) then raise exception 'Add the required participants.'; end if;
 if v_event.event_type='group' and (array_length(p_student_ids,1)<v_event.min_team_size or array_length(p_student_ids,1)>v_event.max_team_size) then raise exception 'Team size is outside the event limits.'; end if;
 if (select count(distinct x) from unnest(p_student_ids) x)<>array_length(p_student_ids,1) then raise exception 'A student appears more than once in the team.'; end if;
 if not exists(select 1 from public.students s where s.auth_user_id=v_self and s.is_verified and not s.is_blocked and s.id=any(p_student_ids)) then raise exception 'The verified student must be included in the registration.'; end if;
 -- Lock every participant in a stable order to serialize simultaneous requests.
 perform s.id from public.students s where s.id=any(p_student_ids) order by s.id for update;
 select count(*) into v_count from public.students s where s.id=any(p_student_ids) and (not s.is_verified or s.is_blocked);
 if v_count>0 then raise exception 'One or more students are not eligible to register.'; end if;
 if exists(select 1 from public.event_eligible_departments where event_id=p_event_id)
   and exists(select 1 from unnest(p_student_ids) x join public.students s on s.id=x
     where not exists(select 1 from public.event_eligible_departments ed where ed.event_id=p_event_id and ed.department_id=s.department_id))
   then raise exception 'A participant department is not eligible for this event.'; end if;
 if exists(select 1 from public.registration_members rm join public.registrations r on r.id=rm.registration_id where r.event_id=p_event_id and r.status='confirmed' and rm.student_id=any(p_student_ids)) then raise exception 'A student is already registered for this event.'; end if;
 if v_event.competition_mode='on_stage' then
   foreach v_student in array p_student_ids loop
     select count(*) filter(where e.event_type='individual'),count(*) filter(where e.event_type='group')
       into v_ind,v_group from public.registration_members rm join public.registrations r on r.id=rm.registration_id
       join public.events e on e.id=r.event_id where rm.student_id=v_student and r.status='confirmed' and e.competition_mode='on_stage';
     if v_event.event_type='individual' and v_ind+1>coalesce((select (value->>'individual_on_stage')::int from public.festival_settings where key='participation_limits'),5) then raise exception 'Individual On-Stage limit reached.'; end if;
     if v_event.event_type='group' and v_group+1>coalesce((select (value->>'group_on_stage')::int from public.festival_settings where key='participation_limits'),3) then raise exception 'Group On-Stage limit reached.'; end if;
     if v_ind+v_group+1>coalesce((select (value->>'total_on_stage')::int from public.festival_settings where key='participation_limits'),8) then raise exception 'Total On-Stage limit reached.'; end if;
   end loop;
 end if;
 insert into public.registrations(event_id,registration_type,team_name,team_leader_id)
 values(p_event_id,v_event.event_type,nullif(trim(p_team_name),''),(select id from public.students where auth_user_id=v_self)) returning id into v_registration;
 insert into public.registration_members(registration_id,student_id) select v_registration,x from unnest(p_student_ids) x;
 return v_registration;
end; $$;
revoke all on function public.register_for_event(uuid,uuid[],text) from public;
grant execute on function public.register_for_event(uuid,uuid[],text) to authenticated;

-- Publish all placements and their department allocations as one transaction.
-- p_awards is [{"registration_id":"uuid","position":1}, ...].
create or replace function public.publish_event_results(p_event_id uuid,p_awards jsonb,p_reason text default null)
returns void language plpgsql security definer set search_path=public,auth as $$
declare v_admin public.admins%rowtype; v_event public.events%rowtype; v_award jsonb;
 v_reg uuid; v_pos integer; v_points integer; v_policy public.department_scoring_policy;
 v_dept_count integer; v_departments uuid[]; v_leader_dept uuid; v_old jsonb;
begin
 select * into v_admin from public.admins where auth_user_id=auth.uid() and is_active for update;
 if not found or v_admin.role not in ('super_admin','result_manager') then raise exception 'You are not authorized to publish results.' using errcode='42501'; end if;
 select * into v_event from public.events where id=p_event_id for update;
 if not found then raise exception 'Event not found.'; end if;
 if jsonb_typeof(p_awards)<>'array' or jsonb_array_length(p_awards)>3 then raise exception 'Provide up to three placements.'; end if;
 if exists(select 1 from jsonb_array_elements(p_awards) a group by (a->>'position') having count(*)>1)
   or exists(select 1 from jsonb_array_elements(p_awards) a where (a->>'position')::int not between 1 and 3)
   then raise exception 'Each placement must be unique and between first and third.'; end if;
 if exists(select 1 from jsonb_array_elements(p_awards) a group by (a->>'registration_id') having count(*)>1)
   then raise exception 'A registration cannot receive multiple placements.'; end if;
 if v_admin.role='event_coordinator' and not exists(select 1 from public.admin_event_assignments where admin_id=v_admin.id and event_id=p_event_id)
   then raise exception 'This event is outside your assigned scope.' using errcode='42501'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('position',position,'registration_id',registration_id,'points',points)),'[]'::jsonb)
   into v_old from public.results where event_id=p_event_id and status='published';
 -- Replace this event's prior published awards atomically (corrections require a reason).
 if jsonb_array_length(v_old)>0 and coalesce(trim(p_reason),'')='' then raise exception 'Enter a reason when correcting published results.'; end if;
 delete from public.results where event_id=p_event_id;
 for v_award in select value from jsonb_array_elements(p_awards) loop
   v_reg:=(v_award->>'registration_id')::uuid; v_pos:=(v_award->>'position')::integer;
   if not exists(select 1 from public.registrations where id=v_reg and event_id=p_event_id and status='confirmed') then raise exception 'A selected participant is not registered for this event.'; end if;
   if v_event.event_type='individual' then
     v_points:=coalesce((select (value->>v_pos::text)::int from public.festival_settings where key='individual_points'),case v_pos when 1 then 5 when 2 then 3 else 1 end);
   else
     v_points:=coalesce((select (value->>v_pos::text)::int from public.festival_settings where key='group_points'),case v_pos when 1 then 10 when 2 then 6 else 2 end);
   end if;
   insert into public.results(event_id,registration_id,position,points,status,entered_by,published_by,published_at)
     values(p_event_id,v_reg,v_pos,v_points,'published',v_admin.id,v_admin.id,now());
   select scoring_policy into v_policy from public.events where id=p_event_id;
   select array_agg(distinct s.department_id order by s.department_id),count(distinct s.department_id),max(s.department_id) filter(where s.id=reg.team_leader_id)
     into v_departments,v_dept_count,v_leader_dept from public.registration_members rm join public.students s on s.id=rm.student_id
     join public.registrations reg on reg.id=rm.registration_id where rm.registration_id=v_reg group by reg.team_leader_id;
   if v_event.event_type='individual' or v_policy='team_leader_department' then
     if v_event.event_type='individual' then v_leader_dept:=v_departments[1]; end if;
     insert into public.result_department_points(result_id,department_id,points) select id,v_leader_dept,v_points from public.results where event_id=p_event_id and registration_id=v_reg;
   elsif v_policy='same_department_only' then
     if v_dept_count<>1 then raise exception 'This event requires a single-department team.'; end if;
     insert into public.result_department_points(result_id,department_id,points) select id,v_departments[1],v_points from public.results where event_id=p_event_id and registration_id=v_reg;
   else
     foreach v_leader_dept in array v_departments loop
       insert into public.result_department_points(result_id,department_id,points) select id,v_leader_dept,v_points from public.results where event_id=p_event_id and registration_id=v_reg;
     end loop;
   end if;
 end loop;
 update public.events set status='completed',updated_at=now() where id=p_event_id;
 insert into public.audit_logs(admin_id,action,entity_type,entity_id,old_data,new_data,reason)
 values(v_admin.id,case when jsonb_array_length(v_old)>0 then 'corrected_and_published' else 'published' end,'event_results',p_event_id,v_old,p_awards,p_reason);
end; $$;
revoke all on function public.publish_event_results(uuid,jsonb,text) from public;
grant execute on function public.publish_event_results(uuid,jsonb,text) to authenticated;
