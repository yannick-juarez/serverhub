import { useParams } from "react-router-dom";
import { publicLinkClass } from "../core/account/PublicShell";
import InvitationView from "../core/environments/InvitationView";
import useDocumentTitle from "../hooks/useDocumentTitle";

const primary = "inline-flex min-h-8 w-full items-center justify-center rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-black hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:ring-offset-2 focus-visible:ring-offset-black";

/** An invitation opened without a session: create an account, or sign in. Both come back here to join. */
export default function PublicInvite() {
  useDocumentTitle("INVITATION - INTERFACE");
  const { token = "" } = useParams<{ token: string }>();
  const login = `/login?next=${encodeURIComponent(`/invite/${token}`)}`;
  return (
    <InvitationView token={token}>
      {(preview) => preview.canSignUp ? <>
        <a href={`/signup?invitation=${encodeURIComponent(token)}`} className={primary}>Create an account</a>
        <p className="mt-4 text-xs text-gray-400">Already have an account? <a href={login} className={publicLinkClass}>Sign in to join</a></p>
      </> : <a href={login} className={primary}>Sign in to join</a>}
    </InvitationView>
  );
}
