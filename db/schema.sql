CREATE TABLE IF NOT EXISTS docs (
  coll text NOT NULL,
  id   text NOT NULL,
  data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (coll, id)
);
CREATE INDEX IF NOT EXISTS docs_email_idx ON docs ((data->>'email')) WHERE coll = 'students';
