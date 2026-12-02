-- NexSearch 1.6.4. Keep dedupe keys when a user clears notification history.
ALTER TABLE carriers ADD COLUMN IF NOT EXISTS inn text NOT NULL DEFAULT '';
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
CREATE INDEX IF NOT EXISTS tasks_open_due_owner ON followup_tasks(due_at,employee_id) WHERE status='open';
CREATE INDEX IF NOT EXISTS notifications_visible_owner ON notifications(employee_id,created_at DESC) WHERE deleted_at IS NULL;
CREATE TABLE IF NOT EXISTS assistant_conversations (
 employee_id uuid PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,
 state jsonb NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE assistant_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE assistant_conversations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS assistant_owner ON assistant_conversations;
CREATE POLICY assistant_owner ON assistant_conversations
 USING (employee_id::text=current_setting('nexol.employee_id',true))
 WITH CHECK (employee_id::text=current_setting('nexol.employee_id',true));
CREATE TABLE IF NOT EXISTS assistant_chats (
 employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
 id uuid NOT NULL,
 title text NOT NULL,
 state jsonb NOT NULL DEFAULT '{}',
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(employee_id,id));
ALTER TABLE assistant_chats ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
CREATE INDEX IF NOT EXISTS assistant_chats_recent ON assistant_chats(employee_id,updated_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS assistant_chat_turns (
 employee_id uuid NOT NULL,
 chat_id uuid NOT NULL,
 id uuid NOT NULL,
 position bigint GENERATED ALWAYS AS IDENTITY,
 message text,
 answer jsonb NOT NULL,
 PRIMARY KEY(employee_id,chat_id,id),
 FOREIGN KEY(employee_id,chat_id) REFERENCES assistant_chats(employee_id,id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS assistant_chat_turns_order ON assistant_chat_turns(employee_id,chat_id,position DESC);
DO $$ DECLARE tab text; BEGIN
 FOREACH tab IN ARRAY ARRAY['assistant_chats','assistant_chat_turns'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',tab);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',tab);
  EXECUTE format('DROP POLICY IF EXISTS assistant_owner ON %I',tab);
  EXECUTE format('CREATE POLICY assistant_owner ON %I USING (employee_id::text=current_setting(''nexol.employee_id'',true)) WITH CHECK (employee_id::text=current_setting(''nexol.employee_id'',true))',tab);
 END LOOP;
END $$;
INSERT INTO schema_meta(version) VALUES(19) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS deals (
 id uuid PRIMARY KEY,
 number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 employee_id uuid NOT NULL REFERENCES employees(id),
 company_id uuid NOT NULL REFERENCES companies(id),
 carrier_id uuid REFERENCES carriers(id),
 stage text NOT NULL DEFAULT 'draft' CHECK(stage IN ('draft','confirmed','transit','delivered','closed','cancelled')),
 details jsonb NOT NULL DEFAULT '{}',
 fixed_at timestamptz, fixed_by uuid REFERENCES employees(id),
 revision integer NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS deals_owner_date ON deals(employee_id,updated_at DESC);
CREATE INDEX IF NOT EXISTS deals_carrier ON deals(carrier_id);
ALTER TABLE deals ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT '';
ALTER TABLE deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE deals FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS deals_scope ON deals;
CREATE POLICY deals_scope ON deals USING (nexsearch_can_read(employee_id)) WITH CHECK (nexsearch_can_read(employee_id));

CREATE TABLE IF NOT EXISTS deal_payments (
 id uuid PRIMARY KEY, deal_id uuid NOT NULL REFERENCES deals(id),
 side text NOT NULL CHECK(side IN ('client','carrier')),
 amount numeric(16,2) NOT NULL CHECK(amount>0),
 paid_on date NOT NULL, reference text NOT NULL DEFAULT '',
 recorded_by uuid NOT NULL REFERENCES employees(id),
 created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS deal_payments_deal ON deal_payments(deal_id,paid_on);

CREATE TABLE IF NOT EXISTS deal_documents (
 id uuid PRIMARY KEY, deal_id uuid NOT NULL REFERENCES deals(id),
 name text NOT NULL, mime text NOT NULL, content bytea NOT NULL,
 digest bytea NOT NULL, size_bytes integer NOT NULL CHECK(size_bytes BETWEEN 1 AND 3670016),
 kind text NOT NULL DEFAULT 'unknown',
 side text NOT NULL CHECK(side IN ('auto','client','carrier')),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','filed','review')),
 question text NOT NULL DEFAULT '',
 extracted jsonb NOT NULL DEFAULT '{}',
 created_by uuid NOT NULL REFERENCES employees(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(deal_id,digest));

DO $$ DECLARE tab text; BEGIN
 FOREACH tab IN ARRAY ARRAY['deal_payments','deal_documents'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',tab);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',tab);
  EXECUTE format('DROP POLICY IF EXISTS deals_scope ON %I',tab);
  EXECUTE format('CREATE POLICY deals_scope ON %I USING (EXISTS (SELECT 1 FROM deals WHERE id=deal_id)) WITH CHECK (EXISTS (SELECT 1 FROM deals WHERE id=deal_id))',tab);
 END LOOP;
END $$;

CREATE TABLE IF NOT EXISTS deal_loading (
 deal_id uuid PRIMARY KEY REFERENCES deals(id),
 project jsonb NOT NULL,
 revision integer NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT now(),
 employee_id uuid NOT NULL REFERENCES employees(id));
ALTER TABLE deal_loading ENABLE ROW LEVEL SECURITY;
ALTER TABLE deal_loading FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS deals_scope ON deal_loading;
CREATE POLICY deals_scope ON deal_loading
 USING (EXISTS (SELECT 1 FROM deals WHERE id=deal_id))
 WITH CHECK (EXISTS (SELECT 1 FROM deals WHERE id=deal_id));
