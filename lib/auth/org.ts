import "server-only";
import { auth, clerkClient } from "@clerk/nextjs/server";

export interface ActiveOrganizationContext {
  userId: string;
  orgId: string | null;
  orgRole: string | null;
  orgName: string | null;
}

/**
 * Reads the authenticated user and active organization from the Clerk session token
 * during server rendering, and resolves the organization's display name for the shell.
 */
export async function requireActiveOrganization(): Promise<ActiveOrganizationContext> {
  const { userId, orgId, orgRole } = await auth.protect();

  if (!orgId) {
    return {
      userId,
      orgId: null,
      orgRole: orgRole ?? null,
      orgName: null,
    };
  }

  let orgName: string | null = null;
  try {
    const clerk = await clerkClient();
    const org = await clerk.organizations.getOrganization({
      organizationId: orgId,
    });
    orgName = org.name;
  } catch {
    orgName = null;
  }

  return {
    userId,
    orgId,
    orgRole: orgRole ?? null,
    orgName,
  };
}
