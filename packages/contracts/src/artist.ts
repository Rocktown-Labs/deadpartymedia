import { z } from "zod";

function normalizeE164Phone(input: unknown): string | undefined {
  const raw = String(input ?? "").trim();
  if (!raw) {
    return undefined;
  }

  if (raw.startsWith("+")) {
    const candidate = `+${raw.slice(1).replaceAll(/[^0-9]/g, "")}`;
    return candidate === "+" ? undefined : candidate;
  }

  const digits = raw.replaceAll(/[^0-9]/g, "");
  if (!digits) {
    return undefined;
  }

  if (digits.length === 10) {
    return `+1${digits}`;
  }
  if (digits.length === 11 && digits.startsWith("1")) {
    return `+${digits}`;
  }
  return `+${digits}`;
}

const urlSchema = z
  .union([z.string().url("Must be a valid URL"), z.literal("")])
  .optional()
  .transform((val) => (val === "" ? undefined : val));

/**
 * Instagram accepts a full URL or a bare handle ("copern_band", "@copern_band"); handles from
 * migrated profiles are stored as their profile URL so the public link works.
 */
const instagramSchema = z
  .string()
  .optional()
  .transform((val, ctx) => {
    const raw = (val ?? "").trim();
    if (!raw) {
      return undefined;
    }
    if (/^https?:\/\//i.test(raw)) {
      if (!z.string().url().safeParse(raw).success) {
        ctx.addIssue({ code: "custom", message: "Must be a valid URL or Instagram handle" });
        return z.NEVER;
      }
      return raw;
    }
    const handle = raw.replace(/^@/, "");
    if (!/^[A-Za-z0-9._]{1,30}$/.test(handle)) {
      ctx.addIssue({ code: "custom", message: "Must be a valid URL or Instagram handle" });
      return z.NEVER;
    }
    return `https://instagram.com/${handle}`;
  });

const phoneNumberSchema = z
  .union([z.string(), z.number(), z.null()])
  .transform((val) => normalizeE164Phone(val))
  .refine((val) => val === undefined || /^\+[1-9]\d{1,14}$/.test(val), {
    message: "Phone number must be in E.164 format (e.g. +15551234567)",
  });

export const artistSchema = z.object({
  bio: z.string().min(1, "Bio is required").max(2000, "Bio is too long"),
  email: z.string().email("Must be a valid email address").optional().or(z.literal("")),
  genre: z.enum(["COUNTRY", "EDM", "HARDCORE & ROCK", "HIP-HOP & R&B", "OTHER"], {
    message: "Please select a valid genre",
  }),
  image: urlSchema,
  instagram: instagramSchema,
  location: z.string().min(1, "Location is required").max(255, "Location is too long"),
  name: z.string().min(1, "Artist name is required").max(255, "Name is too long"),
  phoneNumber: phoneNumberSchema.optional(),
  slug: z.string().min(1, "Slug is required").max(255, "Slug is too long").optional(),
  spotifyArtistId: z.string().max(255).optional().or(z.literal("")),
  spotifyUrl: urlSchema,
  tiktok: urlSchema,
  twitter: urlSchema,
  website: urlSchema,
});

export type ArtistFormData = z.infer<typeof artistSchema>;

// Legacy schema for backwards compatibility
export const artistUpdateSchema = artistSchema;
export type ArtistUpdateInput = ArtistFormData;
