import { createAdminClient } from "@/lib/supabase/admin";
import { MATERIALS_BUCKET } from "@/lib/materials/files";
import type { MaterialStorage } from "@/lib/school/materials";

/** The private `materials` bucket, as the school data layer uses it (#4). */
export function materialStorage(): MaterialStorage {
  const bucket = () => createAdminClient().storage.from(MATERIALS_BUCKET);
  return {
    async exists(path) {
      const { data } = await bucket().exists(path);
      return Boolean(data);
    },
    async remove(path) {
      const { error } = await bucket().remove([path]);
      if (error) throw error;
    },
  };
}
