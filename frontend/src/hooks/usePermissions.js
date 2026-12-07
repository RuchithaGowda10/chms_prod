/** hooks/usePermissions.js */

import { useContext, useCallback } from "react";
import { PermissionContext } from "../context/PermissionContext";

// The hospital's licence: staff logins (the admin included), branches and, with IPD, beds
const LIMIT_FIELD = { users: "max_users", branches: "max_branches", beds: "max_beds" };

export function usePermissions() {
  const ctx = useContext(PermissionContext);
  if (!ctx) throw new Error("usePermissions must be used inside <PermissionProvider>");

  const atCapacity = useCallback((resource) => {
    const limitField = LIMIT_FIELD[resource];
    const limit = ctx.permissions?.[limitField];
    const used = ctx.permissions?.usage?.[resource];
    if (!limitField || limit == null || used == null) return false;
    if (limit <= 0) return false; // 0: no limit (the platform admin)
    return used >= limit;
  }, [ctx.permissions]);

  const remaining = useCallback((resource) => {
    const limitField = LIMIT_FIELD[resource];
    const limit = ctx.permissions?.[limitField];
    const used = ctx.permissions?.usage?.[resource];
    if (!limitField || limit == null || used == null) return null;
    if (limit <= 0) return null; // unlimited — nothing meaningful to show
    return Math.max(0, limit - used);
  }, [ctx.permissions]);

  const ipdEnabled = !!ctx.permissions?.ipd_enabled;   // "IPD inclusive": off = OPD only

  return { ...ctx, atCapacity, remaining, ipdEnabled };
}

export default usePermissions;
