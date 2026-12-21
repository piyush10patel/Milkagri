CREATE TYPE "AgentRole" AS ENUM ('delivery', 'collection', 'pickup');

ALTER TABLE "users"
ADD COLUMN "agent_roles" "AgentRole"[] NOT NULL DEFAULT ARRAY[]::"AgentRole"[];

-- Give existing field agents the roles their current assignments imply, so
-- nobody's pages change on deploy. Mirrors the old assignment-derived rules.
UPDATE "users" u
SET "agent_roles" = ARRAY_REMOVE(ARRAY[
  CASE WHEN EXISTS (
    SELECT 1 FROM "route_agents" ra
    JOIN "routes" r ON r."id" = ra."route_id"
    WHERE ra."user_id" = u."id" AND r."is_active" AND r."route_type" = 'delivery'
  ) THEN 'delivery'::"AgentRole" END,
  CASE WHEN EXISTS (
    SELECT 1 FROM "route_agents" ra
    JOIN "routes" r ON r."id" = ra."route_id"
    WHERE ra."user_id" = u."id" AND r."is_active" AND (
      r."route_type" = 'collection'
      OR EXISTS (SELECT 1 FROM "milk_collection_route_stops" s WHERE s."route_id" = r."id")
    )
  ) THEN 'collection'::"AgentRole" END,
  CASE WHEN EXISTS (
    SELECT 1 FROM "customer_agent_assignments" caa WHERE caa."agent_id" = u."id"
  ) THEN 'pickup'::"AgentRole" END
], NULL)
WHERE u."role" = 'delivery_agent';
