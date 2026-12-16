-- PostgreSQL 15+. No operational seed data or workbook example values.
CREATE SCHEMA IF NOT EXISTS bmm;
REVOKE ALL ON SCHEMA bmm FROM PUBLIC;

-- The complete application document preserves calculation rules, import
-- provenance, approvals and future-compatible fields. Relational projections
-- below are refreshed atomically by save_workspace, never written separately.
CREATE TABLE bmm.workspaces (
  owner_id text NOT NULL,
  workspace_id text NOT NULL,
  revision bigint NOT NULL CHECK (revision > 0),
  document jsonb NOT NULL CHECK (jsonb_typeof(document) = 'object' AND document->>'schema' = '1'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, workspace_id)
);

CREATE TABLE bmm.template_files (
  owner_id text NOT NULL,
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  file_name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('ss', 'general')),
  bytes bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 31457280),
  profile jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, sha256)
);

CREATE TABLE bmm.workspace_templates (
  owner_id text NOT NULL,
  workspace_id text NOT NULL,
  slot text NOT NULL,
  sha256 text NOT NULL,
  PRIMARY KEY (owner_id, workspace_id, slot),
  FOREIGN KEY (owner_id, workspace_id) REFERENCES bmm.workspaces ON DELETE CASCADE,
  FOREIGN KEY (owner_id, sha256) REFERENCES bmm.template_files
);

CREATE TABLE bmm.contract_items (
  owner_id text NOT NULL,
  workspace_id text NOT NULL,
  item_code text NOT NULL,
  description text NOT NULL,
  unit text NOT NULL,
  unit_price numeric NOT NULL CHECK (unit_price >= 0),
  contract_quantity numeric NOT NULL,
  record jsonb NOT NULL,
  PRIMARY KEY (owner_id, workspace_id, item_code),
  FOREIGN KEY (owner_id, workspace_id) REFERENCES bmm.workspaces ON DELETE CASCADE
);

CREATE TABLE bmm.service_orders (
  owner_id text NOT NULL,
  workspace_id text NOT NULL,
  ss_id text NOT NULL,
  name text NOT NULL,
  included boolean NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  approved boolean NOT NULL,
  record jsonb NOT NULL,
  PRIMARY KEY (owner_id, workspace_id, ss_id),
  FOREIGN KEY (owner_id, workspace_id) REFERENCES bmm.workspaces ON DELETE CASCADE
);

CREATE TABLE bmm.item_measurements (
  owner_id text NOT NULL,
  workspace_id text NOT NULL,
  ss_id text NOT NULL,
  item_code text NOT NULL,
  quantity numeric NOT NULL,
  origin jsonb,
  PRIMARY KEY (owner_id, workspace_id, ss_id, item_code),
  FOREIGN KEY (owner_id, workspace_id, ss_id) REFERENCES bmm.service_orders ON DELETE CASCADE,
  FOREIGN KEY (owner_id, workspace_id, item_code) REFERENCES bmm.contract_items ON DELETE CASCADE
);

CREATE TABLE bmm.prior_quantities (
  owner_id text NOT NULL,
  workspace_id text NOT NULL,
  item_code text NOT NULL,
  quantity numeric NOT NULL,
  PRIMARY KEY (owner_id, workspace_id, item_code),
  FOREIGN KEY (owner_id, workspace_id, item_code) REFERENCES bmm.contract_items ON DELETE CASCADE
);

CREATE TABLE bmm.measurement_closures (
  owner_id text NOT NULL,
  workspace_id text NOT NULL,
  closure_id text NOT NULL,
  measurement text NOT NULL,
  revision integer NOT NULL CHECK (revision >= 0),
  total numeric NOT NULL,
  closed_at timestamptz NOT NULL,
  record jsonb NOT NULL,
  PRIMARY KEY (owner_id, workspace_id, closure_id),
  FOREIGN KEY (owner_id, workspace_id) REFERENCES bmm.workspaces ON DELETE CASCADE
);
CREATE INDEX measurement_closures_period ON bmm.measurement_closures (owner_id, workspace_id, measurement);

CREATE TABLE bmm.save_receipts (
  owner_id text NOT NULL,
  workspace_id text NOT NULL,
  write_id uuid NOT NULL,
  revision bigint NOT NULL,
  payload_hash text NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, workspace_id, write_id),
  FOREIGN KEY (owner_id, workspace_id) REFERENCES bmm.workspaces ON DELETE CASCADE
);

CREATE VIEW bmm.current_measurements AS
SELECT owner_id, workspace_id, revision,
  document#>>'{settings,contract}' AS contract,
  document#>>'{settings,measurement}' AS measurement,
  nullif(document#>>'{settings,start}', '')::date AS period_start,
  nullif(document#>>'{settings,end}', '')::date AS period_end,
  (document#>>'{settings,previousAmount}')::numeric AS previous_amount,
  (document#>>'{settings,contractValue}')::numeric AS contract_value,
  updated_at
FROM bmm.workspaces;

CREATE VIEW bmm.current_item_values AS
SELECT q.owner_id, q.workspace_id, q.ss_id, q.item_code, q.quantity,
  i.unit_price, q.quantity * i.unit_price AS amount,
  q.origin->>'kind' AS origin_kind, q.origin
FROM bmm.item_measurements q
JOIN bmm.contract_items i USING (owner_id, workspace_id, item_code);

-- One statement / one transaction on both TCP PostgreSQL and Neon HTTP.
-- An advisory lock also covers simultaneous first writes to an empty workspace.
CREATE FUNCTION bmm.save_workspace(
  p_owner text, p_workspace text, p_expected bigint,
  p_write uuid, p_hash text, p_document jsonb
) RETURNS bigint LANGUAGE plpgsql SET search_path = pg_catalog, bmm AS $$
DECLARE v_revision bigint; v_receipt bmm.save_receipts%ROWTYPE;
BEGIN
  IF p_owner IS NULL OR p_owner = '' OR p_workspace IS NULL OR p_workspace = '' OR p_expected < 0 THEN
    RAISE EXCEPTION 'invalid workspace' USING ERRCODE = '22023';
  END IF;
  IF p_document->>'id' IS DISTINCT FROM p_workspace OR p_document->>'schema' IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'invalid document' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_owner || chr(31) || p_workspace, 0));
  SELECT revision INTO v_revision FROM bmm.workspaces WHERE owner_id = p_owner AND workspace_id = p_workspace FOR UPDATE;
  SELECT * INTO v_receipt FROM bmm.save_receipts WHERE owner_id = p_owner AND workspace_id = p_workspace AND write_id = p_write;
  IF FOUND THEN
    IF v_receipt.payload_hash <> p_hash OR v_receipt.revision <> v_revision THEN
      RAISE EXCEPTION 'stale write' USING ERRCODE = '40001';
    END IF;
    RETURN v_receipt.revision;
  END IF;
  IF coalesce(v_revision, 0) <> p_expected THEN
    RAISE EXCEPTION 'stale write' USING ERRCODE = '40001';
  END IF;
  v_revision := coalesce(v_revision, 0) + 1;
  INSERT INTO bmm.workspaces (owner_id, workspace_id, revision, document)
    VALUES (p_owner, p_workspace, v_revision, p_document)
    ON CONFLICT (owner_id, workspace_id) DO UPDATE
      SET revision = EXCLUDED.revision, document = EXCLUDED.document, updated_at = now();

  DELETE FROM bmm.workspace_templates WHERE owner_id = p_owner AND workspace_id = p_workspace;
  INSERT INTO bmm.workspace_templates (owner_id, workspace_id, slot, sha256)
    SELECT p_owner, p_workspace, key, value FROM jsonb_each_text(coalesce(p_document->'templateRefs', '{}'::jsonb));

  DELETE FROM bmm.item_measurements WHERE owner_id = p_owner AND workspace_id = p_workspace;
  DELETE FROM bmm.prior_quantities WHERE owner_id = p_owner AND workspace_id = p_workspace;
  DELETE FROM bmm.service_orders WHERE owner_id = p_owner AND workspace_id = p_workspace;
  DELETE FROM bmm.contract_items WHERE owner_id = p_owner AND workspace_id = p_workspace;
  INSERT INTO bmm.contract_items (owner_id, workspace_id, item_code, description, unit, unit_price, contract_quantity, record)
    SELECT p_owner, p_workspace, i->>'id', coalesce(i->>'description',''), coalesce(i->>'unit',''),
      (i->>'price')::numeric, (i->>'contractQty')::numeric, i FROM jsonb_array_elements(p_document->'items') i;
  INSERT INTO bmm.service_orders (owner_id, workspace_id, ss_id, name, included, revision, approved, record)
    SELECT p_owner, p_workspace, s->>'id', coalesce(s->>'name',''), (s->>'included')::boolean,
      (s->>'revision')::integer, (s->>'approved')::boolean, s FROM jsonb_array_elements(p_document->'ss') s;
  INSERT INTO bmm.item_measurements (owner_id, workspace_id, ss_id, item_code, quantity, origin)
    SELECT p_owner, p_workspace, s->>'id', q.key, (q.value#>>'{}')::numeric, s->'origins'->q.key
      FROM jsonb_array_elements(p_document->'ss') s CROSS JOIN LATERAL jsonb_each(s->'quantities') q;
  INSERT INTO bmm.prior_quantities (owner_id, workspace_id, item_code, quantity)
    SELECT p_owner, p_workspace, key, (value#>>'{}')::numeric FROM jsonb_each(coalesce(p_document->'previousQuantities','{}'::jsonb));

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(coalesce(p_document->'closures','[]'::jsonb)) c
      JOIN bmm.measurement_closures old ON old.owner_id = p_owner AND old.workspace_id = p_workspace AND old.closure_id = c->>'id'
      WHERE old.record IS DISTINCT FROM c
  ) THEN RAISE EXCEPTION 'closed revision is immutable' USING ERRCODE = '22023'; END IF;
  INSERT INTO bmm.measurement_closures (owner_id, workspace_id, closure_id, measurement, revision, total, closed_at, record)
    SELECT p_owner, p_workspace, c->>'id', c->>'measurement', (c->>'revision')::integer,
      (c->>'total')::numeric, (c->>'at')::timestamptz, c FROM jsonb_array_elements(coalesce(p_document->'closures','[]'::jsonb)) c
    ON CONFLICT (owner_id, workspace_id, closure_id) DO NOTHING;
  INSERT INTO bmm.save_receipts (owner_id, workspace_id, write_id, revision, payload_hash)
    VALUES (p_owner, p_workspace, p_write, v_revision, p_hash);
  RETURN v_revision;
END;
$$;

REVOKE ALL ON ALL TABLES IN SCHEMA bmm FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA bmm FROM PUBLIC;

-- JSONB normalizes key order. Existing workbook calculation/closure signatures
-- depend on JSON.stringify order, so retain the exact serialized document too.
-- Existing rows remain readable via the JSONB fallback until their next save.
ALTER TABLE bmm.workspaces ADD COLUMN document_text text;
ALTER TABLE bmm.workspaces ADD CONSTRAINT document_text_matches
  CHECK (document_text IS NULL OR document_text::jsonb = document);

CREATE FUNCTION bmm.save_workspace(
  p_owner text, p_workspace text, p_expected bigint,
  p_write uuid, p_hash text, p_document_text text
) RETURNS bigint LANGUAGE plpgsql SET search_path = pg_catalog, bmm AS $$
DECLARE v_revision bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_owner || chr(31) || p_workspace, 0));
  -- Both representations change within the same transaction. A failed CAS or
  -- validation rolls this update back along with every relational projection.
  UPDATE bmm.workspaces SET document_text = NULL
    WHERE owner_id = p_owner AND workspace_id = p_workspace;
  v_revision := bmm.save_workspace(p_owner,p_workspace,p_expected,p_write,p_hash,p_document_text::jsonb);
  UPDATE bmm.workspaces SET document_text = p_document_text
    WHERE owner_id = p_owner AND workspace_id = p_workspace;
  RETURN v_revision;
END;
$$;
REVOKE ALL ON FUNCTION bmm.save_workspace(text,text,bigint,uuid,text,text) FROM PUBLIC;


CREATE TABLE bmm.schema_migrations(version text PRIMARY KEY);
INSERT INTO bmm.schema_migrations(version) VALUES('001_bmm'),('002_document_order');

CREATE TABLE bmm.sinapse_contracts (
  contrato_id integer PRIMARY KEY REFERENCES public.contratos(id) ON DELETE CASCADE,
  owner_id text NOT NULL UNIQUE
);
ALTER TABLE bmm.workspaces ADD CONSTRAINT sinapse_workspace_contract
  FOREIGN KEY(owner_id) REFERENCES bmm.sinapse_contracts(owner_id) ON DELETE CASCADE;
ALTER TABLE bmm.template_files ADD CONSTRAINT sinapse_template_contract
  FOREIGN KEY(owner_id) REFERENCES bmm.sinapse_contracts(owner_id) ON DELETE CASCADE;
CREATE TABLE bmm.sinapse_publications (
  owner_id text NOT NULL,
  workspace_id text NOT NULL,
  closure_id text NOT NULL,
  boletim_id integer NOT NULL REFERENCES public.boletins_medicao(id) ON DELETE CASCADE,
  usuario_id integer REFERENCES public.usuarios(id) ON DELETE SET NULL,
  enviado_em timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(owner_id,workspace_id,closure_id),
  FOREIGN KEY(owner_id,workspace_id,closure_id) REFERENCES bmm.measurement_closures ON DELETE CASCADE
);
REVOKE ALL ON ALL TABLES IN SCHEMA bmm FROM PUBLIC;
