import { useEffect, useState, type ReactNode } from "react";
import { previewInvitation, type InvitationPreview } from "../../api/invitations";
import PublicShell from "../account/PublicShell";
import { EnvironmentTile } from "./EnvironmentMark";

/** An invitation link, seen with or without an account: `children` holds what can be done with it. Also in the public bundle. */
export default function InvitationView({ token, children }: { token: string; children: (preview: InvitationPreview) => ReactNode }) {
  const [preview, setPreview] = useState<InvitationPreview | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    previewInvitation(token).then((data) => { if (!cancelled) setPreview(data); })
      .catch((cause) => { if (!cancelled) setError(cause instanceof Error ? cause.message : "Unable to open this invitation."); });
    return () => { cancelled = true; };
  }, [token]);

  return (
    <PublicShell>
        {error ? <>
          <h1 className="text-lg font-semibold">This link does not work</h1>
          <p role="alert" className="mt-2 text-xs leading-relaxed text-gray-400">{error} Ask the person who invited you for a new one.</p>
          <a href="/" className="mt-5 inline-block text-xs font-semibold text-white underline underline-offset-4">Go to the home page</a>
        </> : preview ? <>
          <EnvironmentTile environment={preview.environment} />
          <h1 className="mt-4 text-lg font-semibold">Join {preview.environment.name}</h1>
          <p className="mt-1 text-xs leading-relaxed text-gray-400">
            {preview.invitedBy ? `${preview.invitedBy} invited you` : "You are invited"} as {preview.role === "admin" ? "an administrator" : preview.group ? `a member, in the group ${preview.group}` : "a member"}.
          </p>
          {preview.environment.description ? <p className="mt-3 text-xs leading-relaxed text-gray-200">{preview.environment.description}</p> : null}
          <div className="mt-5">{children(preview)}</div>
        </> : <p role="status" className="text-xs text-gray-400">Opening the invitation…</p>}
    </PublicShell>
  );
}
