-- Why a reviewer rejected a revision or removed a game, shown only to its owner.
ALTER TABLE submissions ADD COLUMN review_note TEXT CHECK (review_note IS NULL OR length(review_note) <= 500);
