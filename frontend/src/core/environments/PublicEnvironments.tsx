import { useEffect, useState } from "react";
import { joinPublicEnvironment, listPublicEnvironments, type Environment, type PublicEnvironment } from "../../api/environments";
import Button from "../../ui/Button";
import { useToaster } from "../../ui/toaster-context";
import EnvironmentMark from "./EnvironmentMark";

/** Public environments the user can join. Renders nothing when there are none. */
export default function PublicEnvironments({ onJoined, className = "" }: { onJoined: (environment: Environment) => void; className?: string }) {
  const toaster = useToaster();
  const [items, setItems] = useState<PublicEnvironment[]>([]);
  const [joining, setJoining] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    listPublicEnvironments().then((list) => { if (!cancelled) setItems(list); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  const join = async (item: PublicEnvironment) => {
    setJoining(item.id);
    try {
      const environment = await joinPublicEnvironment(item.id);
      setItems((current) => current.filter((other) => other.id !== item.id));
      onJoined(environment);
    } catch (cause) {
      toaster.error(`Unable to join ${item.name}`, { description: cause instanceof Error ? cause.message : undefined });
    } finally {
      setJoining(null);
    }
  };

  if (!items.length) return null;
  return (
    <section aria-label="Public environments" className={className}>
      <h3 className="mb-2 text-xs font-medium text-gray-200">Public environments</h3>
      <ul className="divide-y divide-white/5 rounded-lg border border-white/10">
        {items.map((item) => (
          <li key={item.id} className="flex items-center gap-3 px-3 py-2 text-xs">
            <EnvironmentMark environment={item} size="md" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-white">{item.name}</span>
              <span className="block truncate text-gray-400">{item.description || `${item.memberCount} member${item.memberCount === 1 ? "" : "s"}`}</span>
            </span>
            <Button size="sm" variant="secondary" loading={joining === item.id} disabled={joining !== null} onClick={() => void join(item)}>Join</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
