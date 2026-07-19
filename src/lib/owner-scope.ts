import { getCurrentUser, type SessionUser } from "@/lib/auth-session";

// Thrown by the helpers below; route handlers catch this and map it to the
// given HTTP status. Centralizes the "who is allowed to act as which
// tenant" rule so it can't drift between routes.
export class TenantScopeError extends Error {
  status: 401 | 403;

  constructor(status: 401 | 403, message: string) {
    super(message);
    this.name = "TenantScopeError";
    this.status = status;
  }
}

/**
 * For routes that take a tenantId from the request body/query (the
 * existing Admin-era pattern). An Owner session can never be trusted to
 * supply its own tenantId -- that value must come from the session, not the
 * request, or an Owner could edit the request to act on another tenant's
 * data. Admin sessions keep today's behavior (client-supplied tenantId,
 * unrestricted).
 */
export async function resolveAuthorizedTenantId(
  requestedTenantId: number | null,
): Promise<{ tenantId: number; user: SessionUser }> {
  const user = await getCurrentUser();

  if (!user) {
    throw new TenantScopeError(401, "Unauthorized");
  }

  if (user.role === "owner") {
    if (user.tenantId === null) {
      throw new TenantScopeError(
        403,
        "Owner account has no tenant",
      );
    }

    if (
      requestedTenantId !== null &&
      requestedTenantId !== user.tenantId
    ) {
      throw new TenantScopeError(403, "Tenant mismatch");
    }

    return { tenantId: user.tenantId, user };
  }

  if (requestedTenantId === null) {
    throw new TenantScopeError(
      403,
      "tenantId is required",
    );
  }

  return { tenantId: requestedTenantId, user };
}

/**
 * For routes that look up a resource by id first (task, workflow, ...) and
 * only then know which tenant it belongs to. Confirms the current session
 * is allowed to see that tenant's data -- Owners are confined to their own
 * tenantId, Admins are unrestricted.
 */
export async function assertTenantAccessible(
  resourceTenantId: number,
): Promise<SessionUser> {
  const user = await getCurrentUser();

  if (!user) {
    throw new TenantScopeError(401, "Unauthorized");
  }

  if (
    user.role === "owner" &&
    user.tenantId !== resourceTenantId
  ) {
    throw new TenantScopeError(403, "Forbidden");
  }

  return user;
}
