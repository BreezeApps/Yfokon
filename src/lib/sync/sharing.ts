/** Same shapes as server/src/sharing.rs. */
export type Role = "read" | "edit";

/** Who may open a link: anyone, or only people with an account on the server. */
export type Access = "public" | "account";

export type Member = {
  email: string;
  role: Role;
  /** They have never logged in: the board waits for them. */
  pending: boolean;
};

export type ShareLink = { url: string; access: Access; role: Role };

/** A shared board of the account. Only its owner sees the members and the link. */
export type Share = {
  board_uid: string;
  role: Role | "owner";
  /** The address of the owner, when it is someone else. */
  owner: string | null;
  members: Member[];
  link: ShareLink | null;
};

/** What a link gives access to. */
export type SharedBoard = {
  board_uid: string;
  name: string;
  access: Access;
  role: Role;
  logged_in: boolean;
  joined: boolean;
};

export type SharingActions = {
  list(): Promise<Share[]>;
  /** @param role - `null` removes the person. */
  setMember(boardUid: string, email: string, role: Role | null): Promise<Share>;
  setLink(boardUid: string, access: Access, role: Role): Promise<Share>;
  removeLink(boardUid: string): Promise<Share>;
};
