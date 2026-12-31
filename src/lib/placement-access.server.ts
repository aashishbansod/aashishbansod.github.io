import "server-only";
import connectDB from "@/lib/db";

/** Missing, stale or unreadable settings keep Placement locked. */
export async function isPlacementModuleEnabled(): Promise<boolean> {
  try {
    const mongoose = await connectDB();
    const settings = await mongoose.connection
      .collection("admin_settings")
      .findOne({ key: "admin" }, { projection: { placementModuleEnabled: 1 } });
    return settings?.placementModuleEnabled === true;
  } catch {
    return false;
  }
}
