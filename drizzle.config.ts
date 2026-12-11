/**
 * The default Drizzle Kit config is the v2 schema's (docs/m2-plan.md), so a
 * bare `npx drizzle-kit ...` can never apply the old v1 schema to a v2
 * database. Don't use `drizzle-kit push`: the schema changes only through
 * the reviewed SQL migrations in ./drizzle (see drizzle/README.md).
 */
export { default } from "./drizzle.v2.config";
