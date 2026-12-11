-- Remembers "Keep both" answers to the similar-document suggestion so it is not shown again.
-- Pairs are stored once with the smaller UUID first.
CREATE TABLE duplicate_dismissals (
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_a_id   UUID NOT NULL REFERENCES document_groups(id) ON DELETE CASCADE,
  group_b_id   UUID NOT NULL REFERENCES document_groups(id) ON DELETE CASCADE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (group_a_id, group_b_id),
  CHECK (group_a_id < group_b_id)
);

CREATE INDEX idx_duplicate_dismissals_user ON duplicate_dismissals(user_id);
