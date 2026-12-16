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
