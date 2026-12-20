-- Add per-package payment QR image URL to ticket_packages.
alter table ticket_packages
  add column if not exists payment_qr_url text;
