import { createContext, useContext } from "react";
import { type Api } from "@/lib/sync/api";

export const SessionContext = createContext<{ api: Api; email: string } | null>(null);

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error("No session");
  return session;
}
