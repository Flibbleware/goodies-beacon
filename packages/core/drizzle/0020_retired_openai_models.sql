-- OpenAI shut down the gpt-5 family and o3 on 2026-12-11. A saved setting naming one fails every
-- call, and writeSettings stores the whole document, so moving the code default reaches nobody who
-- has ever saved Settings. Each is moved to the replacement OpenAI names for it: same provider, so
-- the key already configured keeps working.
UPDATE "settings" SET "data" = jsonb_set("data", '{ai,roles,interviewer}', to_jsonb(m.successor))
FROM (VALUES
  ('openai:gpt-5', 'openai:gpt-6.2-sol'),
  ('openai:gpt-5-2025-08-07', 'openai:gpt-6.2-sol'),
  ('openai:gpt-5-pro', 'openai:gpt-6.2-sol'),
  ('openai:o3', 'openai:gpt-6.2-sol'),
  ('openai:gpt-5-mini', 'openai:gpt-6.1-terra'),
  ('openai:gpt-5-mini-2025-08-07', 'openai:gpt-6.1-terra'),
  ('openai:gpt-5-nano', 'openai:gpt-6-luna'),
  ('openai:gpt-5-nano-2025-08-07', 'openai:gpt-6-luna')
) AS m(retired, successor)
WHERE "settings"."data" #>> '{ai,roles,interviewer}' = m.retired;--> statement-breakpoint
UPDATE "settings" SET "data" = jsonb_set("data", '{ai,roles,prefilter}', to_jsonb(m.successor))
FROM (VALUES
  ('openai:gpt-5', 'openai:gpt-6.2-sol'),
  ('openai:gpt-5-2025-08-07', 'openai:gpt-6.2-sol'),
  ('openai:gpt-5-pro', 'openai:gpt-6.2-sol'),
  ('openai:o3', 'openai:gpt-6.2-sol'),
  ('openai:gpt-5-mini', 'openai:gpt-6.1-terra'),
  ('openai:gpt-5-mini-2025-08-07', 'openai:gpt-6.1-terra'),
  ('openai:gpt-5-nano', 'openai:gpt-6-luna'),
  ('openai:gpt-5-nano-2025-08-07', 'openai:gpt-6-luna')
) AS m(retired, successor)
WHERE "settings"."data" #>> '{ai,roles,prefilter}' = m.retired;--> statement-breakpoint
UPDATE "settings" SET "data" = jsonb_set("data", '{ai,roles,reviewer}', to_jsonb(m.successor))
FROM (VALUES
  ('openai:gpt-5', 'openai:gpt-6.2-sol'),
  ('openai:gpt-5-2025-08-07', 'openai:gpt-6.2-sol'),
  ('openai:gpt-5-pro', 'openai:gpt-6.2-sol'),
  ('openai:o3', 'openai:gpt-6.2-sol'),
  ('openai:gpt-5-mini', 'openai:gpt-6.1-terra'),
  ('openai:gpt-5-mini-2025-08-07', 'openai:gpt-6.1-terra'),
  ('openai:gpt-5-nano', 'openai:gpt-6-luna'),
  ('openai:gpt-5-nano-2025-08-07', 'openai:gpt-6-luna')
) AS m(retired, successor)
WHERE "settings"."data" #>> '{ai,roles,reviewer}' = m.retired;
