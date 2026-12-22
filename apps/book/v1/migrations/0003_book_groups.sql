-- Groups on the shelf, nested as deep as you like (study > db, study > system design).
-- A book is in one group, or in none (the top of the shelf).
CREATE TABLE book_groups (
    id      TEXT PRIMARY KEY,
    name    TEXT NOT NULL,
    parent  TEXT REFERENCES book_groups(id) ON DELETE SET NULL,  -- NULL: at the top of the shelf
    created REAL NOT NULL
);
CREATE INDEX book_groups_parent ON book_groups(parent);

ALTER TABLE books ADD COLUMN group_id TEXT REFERENCES book_groups(id) ON DELETE SET NULL;
CREATE INDEX books_group ON books(group_id);
