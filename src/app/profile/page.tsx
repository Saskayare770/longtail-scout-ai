import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ProfileClient } from "@/app/profile/profile-client";
import { getCurrentUser } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "Profile",
  robots: { index: false },
};

export default async function ProfilePage() {
  if (!(await getCurrentUser())) redirect("/login?next=/profile");
  return <ProfileClient />;
}
