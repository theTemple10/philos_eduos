/**
 * Schools, as the platform super-admin sees them (M2 step 2b, #15).
 * Creating and suspending schools is the platform console (step 3).
 */
import { sql } from "drizzle-orm";
import { rows, type Db } from "./common.ts";

export type SchoolSummary = {
  id: string;
  name: string;
  slug: string;
  curriculum: string;
  status: string;
  createdAt: string;
  members: number;
  students: number;
};

export async function listSchools(db: Db): Promise<SchoolSummary[]> {
  return rows<SchoolSummary>(
    db,
    sql`select s.id, s.name, s.slug, s.curriculum, s.status, s.created_at as "createdAt",
               (select count(*)::int from memberships m where m.school_id = s.id and m.status = 'active') as members,
               (select count(*)::int from students st where st.school_id = s.id and st.status = 'active') as students
          from schools s
         order by s.name`,
  );
}
