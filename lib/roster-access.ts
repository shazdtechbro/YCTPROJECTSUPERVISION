/** Role claims alone are not sufficient: the public signup currently offers staff roles. */
export function canManageDepartmentRoster(
  actor: { role: string; uid: string; department: string } | null,
  grants: string | undefined,
): boolean {
  if (!actor || actor.role !== "hod" || !actor.department) return false;
  return Boolean(grants?.split(",").map(uid => uid.trim()).includes(actor.uid));
}

export type PrunableRole = "student" | "supervisor";
export function isRemovableProfile(
  actor: { uid: string; department: string },
  target: { uid: string; department: unknown; role: unknown },
): target is { uid: string; department: string; role: PrunableRole } {
  return target.uid !== actor.uid && target.department === actor.department &&
    (target.role === "student" || target.role === "supervisor");
}

export function mustReassignBeforeRemoval(role: PrunableRole, statuses: unknown[]) {
  return role === "supervisor" && statuses.some(status => status !== "archived");
}
