import { createIdentityDatabase } from "@dpmedia/auth";
import { isAppRole } from "@dpmedia/auth/roles";
import { invitation, user } from "@dpmedia/auth/schema";
import { and, eq, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import type { Bindings } from "../bindings";
export async function hashInvitationToken(token: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}
export async function sendInvitation(
  env: Bindings,
  input: {
    app: "arts" | "music";
    email: string;
    role: string;
    invitedBy: string;
    artistId?: number;
    localProfileId?: number;
  },
) {
  if (!isAppRole(input.app, input.role))
    throw new HTTPException(400, { message: "Invalid application role" });
  const id = crypto.randomUUID(),
    token = `${crypto.randomUUID()}${crypto.randomUUID()}`;
  const db = createIdentityDatabase(env.AUTH_DB);
  const values = {
    ...input,
    id,
    email: input.email.toLowerCase(),
    tokenHash: await hashInvitationToken(token),
    expiresAt: new Date(Date.now() + 7 * 86400000),
  };
  const title = input.app === "arts" ? "Dead Party Arts" : "Dead Party Media";
  const origin = input.app === "arts" ? env.ARTS_APP_URL : env.WEB_APP_URL;
  const url = `${origin.replace(/\/$/, "")}/invitation/${token}`;
  // Keep the previous invitation usable if delivery fails. After delivery, one
  // atomic batch replaces pending invitations for this email in this app only.
  await env.EMAIL.send({
    from: env.MAIL_FROM,
    to: input.email,
    subject: `Your invitation to ${title}`,
    text: `You have been invited to ${title} as ${input.role}. Accept your invitation: ${url}\n\nAlready have an account, including one from the old site? Choose Sign in, then "Continue with Email Code". We will email you a code, so you do not need a password.\n\nThis invitation expires in seven days.`,
  });
  await db.batch([
    db
      .delete(invitation)
      .where(
        and(
          eq(invitation.app, input.app),
          eq(invitation.email, values.email),
          isNull(invitation.acceptedAt),
        ),
      ),
    db.insert(invitation).values(values),
  ]);
  return { id, url };
}

/**
 * Public invitation lookup for the invitation page (the token is the secret). Says which email
 * the invite is for and whether that email already has an account: people migrated from Clerk
 * do, often with no password, so the page leads them to sign in with an email code.
 */
export async function lookupInvitation(env: Bindings, app: "arts" | "music", token: string) {
  const db = createIdentityDatabase(env.AUTH_DB);
  const [record] = await db
    .select()
    .from(invitation)
    .where(
      and(
        eq(invitation.app, app),
        eq(invitation.tokenHash, await hashInvitationToken(token)),
        isNull(invitation.acceptedAt),
      ),
    )
    .limit(1);
  if (!record) {
    return null;
  }
  const [account] = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(sql`lower(${user.email})`, record.email.toLowerCase()))
    .limit(1);
  return {
    email: record.email,
    expired: record.expiresAt <= new Date(),
    hasAccount: Boolean(account),
    role: record.role,
    valid: true as const,
  };
}
