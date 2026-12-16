import { roleOrDefault } from "@/lib/auth/role";
import type { Artist } from "@/lib/api/artists";
import type { Roles } from "@/types/globals";

function mapRoleToDashboardRoute(role: Roles): string {
  switch (role) {
    case "super_admin":
    case "writer": {
      return "/admin";
    }
    case "artist": {
      return "/artist-dashboard";
    }
    case "venue": {
      return "/events";
    }
    case "fan":
    default: {
      return "/dashboard";
    }
  }
}

/**
 * Get the dashboard route based on user role.
 * Works with Clerk's publicMetadata.role format.
 */
export function getDashboardRoute(role?: string | null): string {
  return mapRoleToDashboardRoute(roleOrDefault(role, "fan"));
}

/**
 * Safe boundary when input comes from untyped metadata.
 */
export function getDashboardRouteFromMetadata(roleInput: unknown): string {
  return mapRoleToDashboardRoute(roleOrDefault(roleInput, "fan"));
}

const PROFILE_FIELDS = ["bio", "image", "location", "spotify_url", "instagram", "website"] as const;

/** Share (0-100) of the public profile fields an artist has filled in. */
export function profileCompleteness(
  artist: Pick<Artist, (typeof PROFILE_FIELDS)[number]> | null | undefined,
) {
  if (!artist) {
    return 0;
  }
  const filled = PROFILE_FIELDS.filter((field) => {
    const value = artist[field];
    return typeof value === "string" && value.trim().length > 0;
  }).length;
  return Math.round((filled / PROFILE_FIELDS.length) * 100);
}
