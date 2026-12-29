import { useState } from "react";
import Cookies from "js-cookie";
import { useNavigate, useParams } from "react-router-dom";
import { acceptInvitation } from "../../api/invitations";
import useDocumentTitle from "../../hooks/useDocumentTitle";
import Button from "../../ui/Button";
import { useEnvironments } from "./context";
import InvitationView from "./InvitationView";

/** An invitation opened by someone signed in. */
export default function InvitePage() {
  useDocumentTitle("INVITATION - SERVERHUB");
  const { token = "" } = useParams<{ token: string }>();
  const { activateEnvironment } = useEnvironments();
  const navigate = useNavigate();
  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState("");

  const accept = async () => {
    setAccepting(true);
    setError("");
    try {
      activateEnvironment(await acceptInvitation(token));
      navigate("/", { replace: true });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to join.");
      setAccepting(false);
    }
  };

  return (
    <InvitationView token={token}>
      {() => <div className="space-y-3">
        <p className="text-xs text-gray-400">You are signed in as <strong className="font-semibold text-white">{Cookies.get("user")}</strong>.</p>
        {error ? <p role="alert" className="text-xs text-red-300">{error}</p> : null}
        <div className="flex gap-2">
          <Button loading={accepting} onClick={() => void accept()}>Join environment</Button>
          <Button variant="secondary" disabled={accepting} onClick={() => navigate("/", { replace: true })}>Not now</Button>
        </div>
      </div>}
    </InvitationView>
  );
}
