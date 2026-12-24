-- NexSearch 2.1: единая CRM (лиды, контакты, компании) и пошаговые сделки.
-- Миграция только добавляет объекты и колонки; существующие данные сохраняются.
ALTER TABLE employees ADD COLUMN IF NOT EXISTS can_sb_check boolean NOT NULL DEFAULT false;

-- Канбан лидов: фиксированная первая колонка («Новый/Неразобранное») хранится как stage=''.
ALTER TABLE employee_leads ADD COLUMN IF NOT EXISTS stage text NOT NULL DEFAULT '';
ALTER TABLE employee_leads ADD COLUMN IF NOT EXISTS zone text NOT NULL DEFAULT '';
ALTER TABLE employee_leads DROP CONSTRAINT IF EXISTS employee_leads_zone_check;
ALTER TABLE employee_leads ADD CONSTRAINT employee_leads_zone_check CHECK (zone IN ('','tlk','refused'));

CREATE TABLE IF NOT EXISTS employee_lead_stages (
 employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
 name text NOT NULL,
 position integer NOT NULL DEFAULT 0,
 PRIMARY KEY(employee_id, name));
CREATE INDEX IF NOT EXISTS employee_lead_stages_order ON employee_lead_stages(employee_id, position);

-- Профиль компании в CRM.
ALTER TABLE companies ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'client';
ALTER TABLE companies DROP CONSTRAINT IF EXISTS companies_role_check;
ALTER TABLE companies ADD CONSTRAINT companies_role_check CHECK (role IN ('client','carrier','intermediary'));
ALTER TABLE companies ADD COLUMN IF NOT EXISTS extra_info text NOT NULL DEFAULT '';

-- Справочник контактов, которые сотрудники заводят вручную.
CREATE TABLE IF NOT EXISTS contacts_directory (
 id uuid PRIMARY KEY,
 employee_id uuid NOT NULL REFERENCES employees(id),
 company_id uuid REFERENCES companies(id),
 name text NOT NULL,
 position text NOT NULL DEFAULT '',
 phone text NOT NULL DEFAULT '',
 email text NOT NULL DEFAULT '',
 note text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS contacts_directory_owner ON contacts_directory(employee_id, created_at DESC);

-- Пошаговые сделки: 12 шагов, архив, время открытия и закрытия.
ALTER TABLE deals ADD COLUMN IF NOT EXISTS step smallint NOT NULL DEFAULT 1;
ALTER TABLE deals DROP CONSTRAINT IF EXISTS deals_step_check;
ALTER TABLE deals ADD CONSTRAINT deals_step_check CHECK (step BETWEEN 1 AND 12);
ALTER TABLE deals ADD COLUMN IF NOT EXISTS opened_at timestamptz;
UPDATE deals SET opened_at=created_at WHERE opened_at IS NULL;
ALTER TABLE deals ALTER COLUMN opened_at SET DEFAULT now();
ALTER TABLE deals ALTER COLUMN opened_at SET NOT NULL;
ALTER TABLE deals ADD COLUMN IF NOT EXISTS closed_at timestamptz;
ALTER TABLE deals ADD COLUMN IF NOT EXISTS archived_at timestamptz;
CREATE INDEX IF NOT EXISTS deals_archived ON deals(employee_id, archived_at, updated_at DESC);

CREATE TABLE IF NOT EXISTS deal_steps (
 deal_id uuid NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
 step smallint NOT NULL CHECK (step BETWEEN 1 AND 12),
 note text NOT NULL DEFAULT '',
 visibility text NOT NULL DEFAULT 'private' CHECK (visibility IN ('public','private')),
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','skipped')),
 completed_at timestamptz,
 author_id uuid REFERENCES employees(id),
 completed_by uuid REFERENCES employees(id),
 notified_at timestamptz,
 revised_by uuid REFERENCES employees(id),
 revision integer NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(deal_id, step));

ALTER TABLE deal_documents ADD COLUMN IF NOT EXISTS step smallint NOT NULL DEFAULT 1;
ALTER TABLE deal_documents DROP CONSTRAINT IF EXISTS deal_documents_step_check;
ALTER TABLE deal_documents ADD CONSTRAINT deal_documents_step_check CHECK (step BETWEEN 1 AND 12);
ALTER TABLE deal_documents ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'private';
ALTER TABLE deal_documents DROP CONSTRAINT IF EXISTS deal_documents_visibility_check;
ALTER TABLE deal_documents ADD CONSTRAINT deal_documents_visibility_check CHECK (visibility IN ('public','private'));
CREATE INDEX IF NOT EXISTS deal_documents_step ON deal_documents(deal_id, step);

-- Задача «закрыть пропущенный шаг» связывается со сделкой и шагом.
ALTER TABLE followup_tasks ADD COLUMN IF NOT EXISTS deal_id uuid REFERENCES deals(id);
ALTER TABLE followup_tasks ADD COLUMN IF NOT EXISTS deal_step smallint;
CREATE INDEX IF NOT EXISTS tasks_deal_step ON followup_tasks(deal_id, deal_step) WHERE status='open';

DO $$ DECLARE tab text; BEGIN
 FOREACH tab IN ARRAY ARRAY['employee_lead_stages','contacts_directory','deal_steps'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',tab);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',tab);
  EXECUTE format('DROP POLICY IF EXISTS scope_read ON %I',tab);
  EXECUTE format('DROP POLICY IF EXISTS scope_write ON %I',tab);
  EXECUTE format('DROP POLICY IF EXISTS deals_scope ON %I',tab);
 END LOOP;
END $$;

CREATE POLICY scope_read ON employee_lead_stages FOR SELECT USING (nexsearch_can_read(employee_id));
CREATE POLICY scope_write ON employee_lead_stages FOR ALL
 USING (employee_id::text=current_setting('nexol.employee_id',true) OR current_setting('nexol.is_admin',true)='true')
 WITH CHECK (employee_id::text=current_setting('nexol.employee_id',true) OR current_setting('nexol.is_admin',true)='true');

-- Справочник контактов виден только владельцу (и администратору для обслуживания).
CREATE POLICY scope_read ON contacts_directory FOR SELECT
 USING (employee_id::text=current_setting('nexol.employee_id',true) OR current_setting('nexol.is_admin',true)='true');
CREATE POLICY scope_write ON contacts_directory FOR ALL
 USING (employee_id::text=current_setting('nexol.employee_id',true) OR current_setting('nexol.is_admin',true)='true')
 WITH CHECK (employee_id::text=current_setting('nexol.employee_id',true) OR current_setting('nexol.is_admin',true)='true');

-- Шаги и приватные документы наследуют доступ к сделке; приватность полей проверяется хостом.
CREATE POLICY deals_scope ON deal_steps FOR ALL
 USING (EXISTS (SELECT 1 FROM deals WHERE id=deal_id))
 WITH CHECK (EXISTS (SELECT 1 FROM deals WHERE id=deal_id));

-- Уведомления остаются личными, но сотрудник может уведомить руководителя своего отдела или директора
-- (шаги сделки «на подпись рук. отдела»).
DROP POLICY IF EXISTS notify_insert ON notifications;
CREATE POLICY notify_insert ON notifications FOR INSERT WITH CHECK (
 employee_id::text=current_setting('nexol.employee_id',true)
 OR current_setting('nexol.is_admin',true)='true'
 OR EXISTS (SELECT 1 FROM employees e WHERE e.id=employee_id AND e.active AND e.approved AND (
   e.role='director' OR (e.role='manager' AND e.department=current_setting('nexol.department',true)))));
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications FORCE ROW LEVEL SECURITY;

INSERT INTO schema_meta(version) VALUES(20) ON CONFLICT DO NOTHING;
