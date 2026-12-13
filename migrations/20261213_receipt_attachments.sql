CREATE TABLE IF NOT EXISTS receipt_image (
  Id TEXT PRIMARY KEY,
  MimeType TEXT NOT NULL,
  FileName TEXT,
  ImageData BLOB NOT NULL,
  CreatedAt TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS expense_receipt (
  ExpenseId INTEGER PRIMARY KEY,
  ReceiptImageId TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_expense_receipt_image
ON expense_receipt(ReceiptImageId);
