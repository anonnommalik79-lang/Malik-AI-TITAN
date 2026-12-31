import { notFound, redirect } from "next/navigation"
import { BusinessDashboardClient } from "@/components/sovereign/business/BusinessDashboardClient"
import { getOptionalWorkOSAuth } from "@/lib/auth/server"
import { isVerifiedOwner } from "@/lib/auth/admin-policy"

export const dynamic = "force-dynamic"

export default async function BusinessDashboardPage() {
  const { user } = await getOptionalWorkOSAuth()
  if (!user) redirect("/sign-in?returnTo=/business/dashboard")
  // A signed-in non-owner cannot gain access by repeating the same login.
  if (!isVerifiedOwner(user)) notFound()

  return <BusinessDashboardClient ownerEmail={user?.email || ""} />
}
