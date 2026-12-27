CREATE TABLE "pdf_first_pages" (
    "asset_id" UUID PRIMARY KEY REFERENCES "pdf_assets"("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "webp" BYTEA NOT NULL CHECK (octet_length("webp") BETWEEN 1 AND 32768)
);

-- Only the document reader can return the page, after its course and material checks.
ALTER TABLE "pdf_first_pages" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "pdf_first_pages" FROM anon, authenticated;
