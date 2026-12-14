-- IT manager: signs in only for their own attendance, chats and profile; no manager, HR, accountant or
-- sales access (user, 2026-12-14). Additive only.
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'IT';
