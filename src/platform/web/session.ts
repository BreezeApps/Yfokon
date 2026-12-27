import { createContext, useContext } from "react";
import { type Api } from "@/lib/sync/api";
import { type Role } from "@/lib/sync/sharing";

export type Session =
  | { api: Api; email: string; guestRole: null }
  /** A visitor, who came with a public link. */
  | { api: Api; email: null; guestRole: Role };

export const SessionContext = createContext<Session | null>(null);

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error("No session");
  return session;
}
