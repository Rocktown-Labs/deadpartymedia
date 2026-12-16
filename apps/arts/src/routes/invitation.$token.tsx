import { AuthForm } from "#/components/auth";
import { artsSessionKey, useArtsSession } from "#/lib/auth-client";
import { createArtsClient, readResponse } from "@dpmedia/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";

/** The API answers `{ error }`; Hono's client keeps that body in `detail.data`. */
function getErrorMessage(error: unknown, fallback: string) {
  const data = (error as { detail?: { data?: { error?: unknown } } } | null)?.detail?.data;
  if (typeof data?.error === "string" && data.error) {
    return data.error;
  }
  return error instanceof Error && error.message ? error.message : fallback;
}
export const Route = createFileRoute("/invitation/$token")({ component: AcceptInvitation });
function AcceptInvitation() {
  const { token } = Route.useParams();
  const router = useRouter();
  const { session } = useArtsSession();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"sign-in" | "sign-up">("sign-up");
  const {
    data: invite,
    error: inviteError,
    isPending: inviteChecking,
    refetch: recheckInvite,
  } = useQuery({
    queryKey: ["arts", "invitation", token],
    queryFn: () =>
      readResponse(createArtsClient("/api/arts").invitations[":token"].$get({ param: { token } })),
    retry: false,
  });
  // A 4xx (unknown or malformed token) means the link is dead; anything else (a network blip
  // or 5xx) can be retried.
  const inviteStatus = (inviteError as { statusCode?: number } | null)?.statusCode;
  const inviteMissing = inviteStatus !== undefined && inviteStatus >= 400 && inviteStatus < 500;
  // People migrated from the old site already have an account (and often no password):
  // lead them to sign in with an email code instead of a sign-up that would fail.
  useEffect(() => {
    if (invite?.valid && invite.hasAccount) {
      setMode("sign-in");
    }
  }, [invite]);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  return (
    <main className="mx-auto max-w-md px-6 pt-40 pb-20">
      <h1 className="font-black text-3xl">You’re invited</h1>
      {session ? (
        <>
          <p className="mt-4 text-gray-400">Accept this invitation for {session.email}.</p>
          <button
            type="button"
            disabled={pending}
            className="mt-6 h-12 w-full rounded-lg bg-[#7CFC00] font-bold text-black disabled:opacity-60"
            onClick={async () => {
              setPending(true);
              try {
                await readResponse(
                  createArtsClient("/api/arts").invitations.accept.$post({ json: { token } }),
                );
                await queryClient.invalidateQueries({ queryKey: artsSessionKey });
                await router.invalidate();
                setMessage("Invitation accepted. Your account now has access.");
              } catch (error) {
                setMessage(getErrorMessage(error, "Could not accept invitation"));
              } finally {
                setPending(false);
              }
            }}
          >
            Accept invitation
          </button>
        </>
      ) : inviteChecking ? (
        <p className="mt-4 text-gray-400">Checking your invitation…</p>
      ) : inviteMissing || (invite?.valid && invite.expired) ? (
        <p className="mt-4 text-gray-400">
          This invitation link is no longer valid. Ask a Dead Party admin to resend it.
        </p>
      ) : (
        <>
          {invite?.valid ? (
            <>
              <p className="mt-4 text-gray-400">
                {invite.hasAccount ? (
                  <>
                    <span className="text-white">{invite.email}</span> already has a Dead Party
                    account. Sign in, then choose{" "}
                    <span className="text-white">Continue with Email Code</span>. We&rsquo;ll email
                    you a code, so you don&rsquo;t need a password.
                  </>
                ) : (
                  <>
                    Create your account with <span className="text-white">{invite.email}</span> to
                    accept this invitation.
                  </>
                )}
              </p>
              <AuthForm mode={mode} />
              <button
                type="button"
                className="mt-5 text-sm text-gray-400"
                onClick={() => setMode(mode === "sign-up" ? "sign-in" : "sign-up")}
              >
                {mode === "sign-up" ? "Already have an account? Sign in" : "Create an account"}
              </button>
            </>
          ) : (
            <p className="mt-4 text-gray-400">
              We couldn&rsquo;t check this invitation.{" "}
              <button
                type="button"
                className="text-white underline"
                onClick={() => recheckInvite()}
              >
                Try again
              </button>
            </p>
          )}
        </>
      )}
      {message ? (
        <p role="status" className="mt-4 text-sm text-gray-300">
          {message}
        </p>
      ) : null}
    </main>
  );
}
