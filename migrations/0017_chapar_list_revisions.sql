-- Sparse validators for exceptional changes only. No per-user writes on chat sends.
CREATE TABLE IF NOT EXISTS chapar_list_revisions (
  entry TEXT PRIMARY KEY,
  stamp TEXT NOT NULL
);
